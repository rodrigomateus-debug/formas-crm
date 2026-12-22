import type { Ctx } from './env';
import { HttpError } from './env';
import { feriados, habilesEntre, hoyBA } from './ncPlazos';
import type { Accion, ItemBandeja, Semaforo } from './bandeja';

// Prioridades: avisos que carga el Claude de cada uno desde sus conectores (Calendar, mails que no son de clientes,
// suscripciones, oportunidades) con `bandeja_cargar` (docs/PRIORIDADES.md). Privados: solo los ve y los toca su dueño,
// también para los administradores. Vencen a los 14 días. Con `opciones`, la persona elige con un toque y su Claude lo
// ejecuta en la próxima pasada (`decididos` en /bandeja).

export const ORIGENES: Record<string, string> = { calendar: 'Calendar', mail: 'Mail', suscripcion: 'Suscripción', oportunidad: 'Oportunidad', negocio: 'Negocio', otro: 'Aviso', tarea: 'Tarea', frenado: 'Negocio frenado', whatsapp: 'WhatsApp' };
// «tarea», «frenado» y «whatsapp» no se cargan: son una tarea, un negocio frenado o un WhatsApp del Hub que la persona le
// delegó a su Claude (delegar).
export const DELEGADOS_DEL_HUB = ['tarea', 'frenado', 'whatsapp'];
const CARGABLES = Object.keys(ORIGENES).filter((k) => !DELEGADOS_DEL_HUB.includes(k));
export const QUE_LO_HAGA = 'Que lo haga Claude';
// Lo que se resolvió o descartó en este plazo no se vuelve a cargar, aunque llegue con otra clave (pedido de Ro del 21/12/2026:
// «esto lo resolví ayer y sigue apareciendo; este tipo de cosas no pueden pasar»).
const DIAS_MEMORIA = 30;
// Pagar algo nunca se delega, aunque su Claude no lo marque como sensible: su Claude no paga ni usa tarjetas.
const PAGO = /^(pagar|abonar|transferir|renovar la tarjeta|cambiar la tarjeta)\b/i;
// Lo sensible que no es un pago (facturar, emitir, firmar) sí se delega, con una confirmación: «que facturar no se pueda
// deshacer no es motivo para mandarte a hacerlo a mano» (Ro, 21/12/2026).
export const CONFIRMAR = 'No se deshace. ¿Se lo pasás a Claude?';
// Las opciones que son dejar todo como está («Ignorarlo», «Dejarlo así», «No hacer nada»): no las hace nadie.
const NO_HACER = /^(ignorar|dejar(lo|la)? (as[ií]|como est[aá])|no hacer nada|nada)/i;

// Una opción es un texto («Aceptar la reunión»: la hace el Claude de la persona en su próxima pasada) o una que el Hub hace
// en el momento al tocarla: pasar un negocio a otra etapa ({ texto, negocio, etapa }), por la ruta de la pantalla.
export interface Opcion { texto: string; negocio?: number; etapa?: string }
const opcionDe = (o: unknown): Opcion | null => {
  if (typeof o === 'string') return o.trim() ? { texto: o.trim().slice(0, 60) } : null;
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  const t = texto(x.texto, 60);
  if (!t) return null;
  const negocio = Number(x.negocio), etapa = texto(x.etapa, 80);
  if (x.negocio != null || x.etapa != null) {
    if (!Number.isInteger(negocio) || negocio <= 0 || !etapa) throw new HttpError(400, 'Una opción que mueve un negocio necesita `negocio` (id) y `etapa` (id de la etapa).');
    return { texto: t, negocio, etapa };
  }
  return { texto: t };
};
export const leerOpciones = (json: string | null): Opcion[] => (json ? (JSON.parse(json) as unknown[]).map((o) => (typeof o === 'string' ? { texto: o } : o as Opcion)) : []);
const MAX_POR_CARGA = 30;
const DIAS_VIGENCIA = 14;

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export interface Responder { email: string; nombre: string; hilo: string; message_id: string; asunto: string }
function responderDe(v: unknown): Responder | null {
  if (v == null) return null;
  const x = v as Record<string, unknown>;
  const email = texto(x.email, 200).toLowerCase(), hilo = texto(x.hilo, 100), mid = texto(x.message_id, 300);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[\w-]+$/.test(hilo) || !/^<[^<>\s]+>$/.test(mid)) {
    throw new HttpError(400, 'responder: { email, nombre, hilo (id del hilo de Gmail), message_id («<…>»), asunto }.');
  }
  return { email, nombre: texto(x.nombre, 120) || email, hilo, message_id: mid, asunto: texto(x.asunto, 200) };
}
const ahora = () => new Date().toISOString();

export async function cargarAvisos(db: D1Database, ctx: Ctx, items: unknown) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'items: una lista de avisos.');
  if (items.length > MAX_POR_CARGA) throw new HttpError(400, `Hasta ${MAX_POR_CARGA} avisos por vez.`);
  const ts = ahora();
  const expira = new Date(Date.now() + DIAS_VIGENCIA * 86_400_000).toISOString();
  let nuevos = 0, actualizados = 0;
  const yaResueltos: string[] = [];
  const desde = new Date(Date.now() - DIAS_MEMORIA * 86_400_000).toISOString();
  for (const raw of items as Array<Record<string, unknown>>) {
    const origen = texto(raw.origen, 20);
    if (!CARGABLES.includes(origen)) throw new HttpError(400, `origen: ${CARGABLES.join(', ')}.`);
    const clave = texto(raw.clave, 200);
    const titulo = texto(raw.titulo, 160);
    if (!clave || !titulo) throw new HttpError(400, 'Cada aviso necesita clave y titulo.');
    const link = texto(raw.link, 1000);
    if (link && !/^https:\/\//.test(link)) throw new HttpError(400, 'link: una dirección https.');
    const opciones = Array.isArray(raw.opciones) ? raw.opciones.map(opcionDe).filter((o): o is Opcion => !!o) : [];
    if (opciones.length > 3) throw new HttpError(400, 'opciones: hasta 3.');
    const boton = texto(raw.boton, 40);
    const vence = texto(raw.vence_at, 30);
    // Un mail que espera respuesta (lo carga la pasada del Hub, prioridadesHub.ts): «Contestarle» le escribe en el mismo hilo.
    const responder = responderDe(raw.responder);
    if (vence && Number.isNaN(Date.parse(vence))) throw new HttpError(400, 'vence_at: fecha ISO.');
    // Ya resuelto, descartado o delegado: la misma clave, el mismo mail o evento (link) o el mismo título en los últimos 30 días.
    const cerrado = await db.prepare(`SELECT id FROM bandeja_avisos WHERE user_id = ? AND estado != 'abierto' AND updated_at > ?
        AND ((origen = ? AND clave = ?) OR (? != '' AND link = ?) OR lower(trim(titulo)) = lower(trim(?))) LIMIT 1`)
      .bind(ctx.user.id, desde, origen, clave, link, link, titulo).first<{ id: number }>();
    // `reabrir`: lo que su Claude no pudo hacer, o algo que cambió de verdad (un mail nuevo que lo reabre), vuelve a la bandeja.
    const reabrir = raw.reabrir === true;
    if (cerrado && !reabrir) { yaResueltos.push(clave); continue; }
    const r = await db.prepare(`INSERT INTO bandeja_avisos (user_id, origen, clave, titulo, detalle, link, recomendacion, vence_at, created_at, updated_at, expira_at,
          deduccion, opciones, sensible, boton, responder)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12, ?13, ?15, ?16)
        ON CONFLICT (user_id, origen, clave) DO UPDATE SET titulo = ?4, detalle = ?5, link = ?6, recomendacion = ?7, vence_at = ?8, updated_at = ?9,
          expira_at = MAX(expira_at, ?10), deduccion = ?11, opciones = ?12, sensible = ?13, boton = ?15, responder = ?16,
          estado = CASE WHEN ?14 THEN 'abierto' ELSE estado END, eleccion = CASE WHEN ?14 THEN NULL ELSE eleccion END
        RETURNING created_at = updated_at AS nuevo`)
      .bind(ctx.user.id, origen, clave, titulo, texto(raw.detalle, 400) || null, link || null, texto(raw.recomendacion, 160) || null,
        vence ? new Date(vence).toISOString() : null, ts, expira, texto(raw.deduccion, 300) || null, opciones.length ? JSON.stringify(opciones) : null,
        raw.sensible === true || PAGO.test(titulo) ? 1 : 0, reabrir ? 1 : 0, boton || null, responder ? JSON.stringify(responder) : null)
      .first<{ nuevo: number }>();
    if (r?.nuevo) nuevos++; else actualizados++;
  }
  return { ok: true, nuevos, actualizados, ya_resueltos: yaResueltos };
}

interface Fila {
  id: number; origen: string; titulo: string; detalle: string | null; link: string | null; recomendacion: string | null; vence_at: string | null; boton: string | null;
  deduccion: string | null; opciones: string | null; sensible: number; responder: string | null;
}

// Los abiertos de la persona, sin los pospuestos para más adelante ni los vencidos.
export async function avisosDe(db: D1Database, ctx: Ctx): Promise<Array<ItemBandeja & { orden: number }>> {
  const ts = ahora();
  // Una reunión que ya pasó hace más de 12 horas no se muestra más: ya no hay nada que preparar.
  const pasada = new Date(Date.now() - 12 * 3600_000).toISOString();
  const { results } = await db.prepare(`SELECT id, origen, titulo, detalle, link, recomendacion, vence_at, deduccion, opciones, sensible, boton, responder FROM bandeja_avisos
      WHERE user_id = ? AND estado = 'abierto' AND expira_at > ? AND (pospuesto_hasta IS NULL OR pospuesto_hasta <= ?)
        AND NOT (origen = 'calendar' AND vence_at IS NOT NULL AND vence_at < ?)
      ORDER BY COALESCE(vence_at, created_at) LIMIT 100`).bind(ctx.user.id, ts, ts, pasada).all<Fila>();
  if (!results.length) return [];
  const fer = await feriados(db);
  const hoy = hoyBA();
  return results.map((a) => {
    // Semáforo por la fecha, como las tareas (regla fija): sin fecha, «Esta semana».
    let semaforo: Semaforo = 'amarillo';
    if (a.vence_at) {
      const dia = hoyBA(new Date(a.vence_at));
      semaforo = dia <= hoy ? 'rojo' : habilesEntre(hoy, dia, fer) <= 3 ? 'amarillo' : 'verde';
    }
    const opciones = leerOpciones(a.opciones);
    // Lo sensible que no es un pago se hace igual, con una confirmación (facturar, emitir). Un pago nunca: su Claude no paga.
    const pago = PAGO.test(a.titulo);
    const confirmar = a.sensible && !pago ? { confirmar: CONFIRMAR } : {};
    const acciones: Accion[] = opciones.map((o, i) => {
      const hace = o.negocio ? 'hub' as const : NO_HACER.test(o.texto) ? 'nada' as const : 'claude' as const;
      return { clave: 'elegir', etiqueta: o.texto, opcion: i, hace, ...(hace === 'claude' ? confirmar : {}) };
    });
    // Sin opciones, lo recomendado es delegárselo a su Claude (pedido de Ro del 21/12/2026: «que las tareas se las delegue a
    // Claude»), con el botón que dice qué hace («Facturar»). Solo un pago queda con el link para hacerlo.
    const delegable = !opciones.length && !pago;
    // Un mail que espera respuesta: Claude la deja escrita y sale desde su casilla, en el mismo hilo, cuando la aprueba.
    const resp = a.responder ? JSON.parse(a.responder) as Responder : null;
    if (resp && !opciones.length) acciones.push({ clave: 'mail', etiqueta: 'Contestarle' });
    if (delegable) acciones.push({ clave: 'claude', etiqueta: a.boton || QUE_LO_HAGA, ...confirmar });
    if (a.link) acciones.push({ clave: 'abrir', etiqueta: pago && !opciones.length ? 'Ir a pagar' : 'Abrir', link: a.link });
    if (!opciones.length) acciones.push({ clave: 'hecho', etiqueta: 'Ya está' });
    acciones.push({ clave: 'posponer', etiqueta: 'Posponer' }, { clave: 'descartar', etiqueta: 'No me interesa' });
    return {
      clave: `aviso:${a.id}`, tipo: 'aviso', pestana: opciones.length ? 'decisiones' : 'tareas', origen: ORIGENES[a.origen] ?? 'Aviso', semaforo,
      titulo: a.titulo, detalle: a.detalle ?? '', vence_at: a.vence_at, link: a.link, registro: null,
      deduccion: a.deduccion ?? undefined,
      ...(resp && !opciones.length ? { para: { nombre: resp.nombre, email: resp.email } } : {}),
      acciones, recomendada: opciones.length ? 'elegir' : resp ? 'mail' : delegable ? 'claude' : a.link ? 'abrir' : 'hecho',
      recomendacion: resp && !opciones.length ? `Claude le contesta a ${resp.nombre.split(' ')[0]}; lo mirás y sale desde tu mail, en el mismo hilo` : a.recomendacion ?? '',
      orden: Date.parse(a.vence_at ?? '') || Date.now(),
    };
  });
}

function avisoDe(clave: string) {
  const m = /^aviso:(\d+)$/.exec(clave);
  return m ? Number(m[1]) : null;
}

async function cambiar(db: D1Database, ctx: Ctx, id: number, set: string, ...binds: unknown[]) {
  const r = await db.prepare(`UPDATE bandeja_avisos SET ${set}, updated_at = ? WHERE id = ? AND user_id = ?`).bind(...binds, ahora(), id, ctx.user.id).run();
  // Uno ajeno contesta igual que uno que no existe: no se sabe si hay avisos de otros.
  if (!r.meta.changes) throw new HttpError(404, 'No existe ese aviso.');
}

export const esAviso = (clave: unknown): clave is string => typeof clave === 'string' && avisoDe(clave) != null;

export async function posponerAviso(db: D1Database, ctx: Ctx, clave: string, iso: string) {
  await cambiar(db, ctx, avisoDe(clave)!, 'pospuesto_hasta = ?', iso);
}

export async function cerrarAviso(db: D1Database, ctx: Ctx, clave: string, estado: 'hecho' | 'descartado', resultado?: string | null) {
  if (resultado) await cambiar(db, ctx, avisoDe(clave)!, 'estado = ?, resultado = ?', estado, resultado.trim().slice(0, 240));
  else await cambiar(db, ctx, avisoDe(clave)!, 'estado = ?', estado);
}

// «Deshacer» de lo que se le pasó a Claude (pedido de Ro del 21/12/2026): mientras su Claude no lo hizo, vuelve a como
// estaba. Un aviso vuelve a abierto; una tarea o un negocio frenado delegados vuelven a aparecer (se borra la anotación).
export async function deshacerDelegado(db: D1Database, ctx: Ctx, clave: string) {
  const id = avisoDe(clave)!;
  const a = await db.prepare('SELECT origen, estado FROM bandeja_avisos WHERE id = ? AND user_id = ?').bind(id, ctx.user.id).first<{ origen: string; estado: string }>();
  if (!a) throw new HttpError(404, 'No existe ese aviso.');
  if (a.estado === 'hecho') throw new HttpError(409, 'Tu Claude ya lo hizo: no se puede deshacer desde acá.');
  if (a.estado !== 'decidido') throw new HttpError(409, 'No estaba en manos de Claude.');
  if (DELEGADOS_DEL_HUB.includes(a.origen)) await db.prepare('DELETE FROM bandeja_avisos WHERE id = ? AND user_id = ?').bind(id, ctx.user.id).run();
  else await cambiar(db, ctx, id, "estado = 'abierto', eleccion = NULL, decidido_at = NULL");
  return { ok: true, clave };
}

// «En manos de Claude»: lo que la persona le pasó y todavía no hizo (7 días), y lo que terminó hoy, con qué hizo.
export async function enManosDe(db: D1Database, ctx: Ctx) {
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const hoy = `${hoyBA()}T03:00:00.000Z`;
  const { results } = await db.prepare(`SELECT id, origen, titulo, link, estado, eleccion, resultado, decidido_at, updated_at FROM bandeja_avisos
      WHERE user_id = ?1 AND decidido_at IS NOT NULL AND ((estado = 'decidido' AND decidido_at > ?2) OR (estado = 'hecho' AND updated_at >= ?3))
      ORDER BY estado = 'hecho', decidido_at DESC LIMIT 30`).bind(ctx.user.id, desde, hoy)
    .all<{ id: number; origen: string; titulo: string; link: string | null; estado: string; eleccion: string | null; resultado: string | null; decidido_at: string; updated_at: string }>();
  return results.map((a) => ({
    clave: `aviso:${a.id}`, titulo: a.titulo, link: a.link, estado: a.estado === 'hecho' ? 'listo' as const : 'en_curso' as const,
    ...(a.eleccion && a.eleccion !== QUE_LO_HAGA ? { eleccion: a.eleccion } : {}),
    ...(a.resultado ? { resultado: a.resultado } : {}),
    delegado_at: a.decidido_at, ...(a.estado === 'hecho' ? { hecho_at: a.updated_at } : {}),
  }));
}

// Cuándo pasa el Claude de la persona: se anota cada vez que mira la bandeja desde el conector. La próxima pasada se da
// solo si pasó hace menos de una hora y es en horario (lun a vie, hasta las 20 de Buenos Aires); si no, «en su próxima pasada».
const CLAVE_PASADA = (id: number) => `bandeja_pasada:${id}`;
export async function anotarPasada(db: D1Database, ctx: Ctx) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(CLAVE_PASADA(ctx.user.id), ahora()).run();
}
// Tiene su Claude pasando por Prioridades: alguna pasada en los últimos 7 días (sábado y domingo no corre). Sin eso, «Que lo
// haga Claude» y lo que queda para la próxima pasada no se ofrecen: quedaría en manos de nadie (pedido de Ro del 22/12/2026).
export const DIAS_CLAUDE_ACTIVO = 7;
export const conClaude = (p: { ultima: string | null }) => !!p.ultima && Date.now() - Date.parse(p.ultima) < DIAS_CLAUDE_ACTIVO * 86_400_000;
export const SIN_CLAUDE = 'Tu Claude no está pasando por Prioridades: conectá el Hub a tu Claude y prendé su tarea programada (docs/PRIORIDADES.md).';

export async function pasadaDe(db: D1Database, ctx: Ctx): Promise<{ ultima: string | null; proxima: string | null }> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE_PASADA(ctx.user.id)).first<{ value: string }>();
  const ultima = r?.value ?? null;
  if (!ultima) return { ultima: null, proxima: null };
  const t = Date.parse(ultima);
  if (!(Date.now() - t < 60 * 60_000)) return { ultima, proxima: null };
  const p = new Date(t + 60 * 60_000);
  const ba = new Date(p.getTime() - 3 * 3600_000);
  const habil = ba.getUTCDay() >= 1 && ba.getUTCDay() <= 5 && ba.getUTCHours() < 20 && ba.getUTCHours() >= 7;
  return { ultima, proxima: habil ? p.toISOString() : null };
}

// «Que lo haga Claude» en un aviso: queda decidido y su Claude lo hace (y lo cierra) en la próxima pasada.
// «Otra cosa…»: lo que la persona escribe a mano en vez de las opciones. Llega a su Claude en `decididos` como `eleccion`.
export function textoAMano(texto: unknown): string | null {
  if (texto == null) return null;
  const t = String(texto).replace(/\s+/g, ' ').trim();
  if (t.length < 3) throw new HttpError(400, 'texto: escribí qué querés que haga Claude (al menos 3 letras).');
  if (t.length > 500) throw new HttpError(400, 'texto: hasta 500 caracteres.');
  return t;
}

export async function delegarAviso(db: D1Database, ctx: Ctx, clave: string, texto: string | null = null, exigir: () => void = () => {}) {
  const id = avisoDe(clave)!;
  const a = await db.prepare("SELECT titulo, opciones FROM bandeja_avisos WHERE id = ? AND user_id = ? AND estado = 'abierto'").bind(id, ctx.user.id)
    .first<{ titulo: string; opciones: string | null }>();
  if (!a) throw new HttpError(404, 'No existe ese aviso.');
  exigir();
  // Un pago no lo hace su Claude. Con un texto escrito a mano sí se pasa: lo pidió la persona con sus palabras (por ejemplo,
  // que le pregunte a alguien), y su Claude igual nunca paga ni pone contraseñas.
  if (!texto && PAGO.test(a.titulo)) throw new HttpError(400, 'Un pago lo hacés vos: Claude no paga. Podés escribir otra cosa para que haga.');
  if (!texto && a.opciones) throw new HttpError(400, 'Este aviso tiene opciones: elegí una o escribí otra.');
  await cambiar(db, ctx, id, "estado = 'decidido', eleccion = ?, decidido_at = ?", texto ?? QUE_LO_HAGA, ahora());
  return { ok: true, clave, aviso: clave, ...(texto ? { eleccion: texto } : {}) };
}

// «Que lo haga Claude» en una tarea o un negocio frenado del Hub: queda anotado como aviso de origen «tarea» o «frenado»
// (decidido), con la clave «tarea:<id>» o «negocio:<id>». Mientras tanto no aparece en Prioridades; su Claude lo hace (en un
// negocio: le escribe al contacto, con el borrador para aprobar, o lo mueve, según lo que vea) y lo cierra con bandeja_resolver.
// En una tarea, eso la completa también.
export async function delegarRegistro(db: D1Database, ctx: Ctx, origen: 'tarea' | 'frenado' | 'whatsapp', clave: string, titulo: string, link: string, texto: string | null = null) {
  const ts = ahora();
  await db.prepare(`INSERT INTO bandeja_avisos (user_id, origen, clave, titulo, link, estado, eleccion, decidido_at, created_at, updated_at, expira_at)
      VALUES (?1, ?2, ?3, ?4, ?5, 'decidido', ?6, ?7, ?7, ?7, ?8)
      ON CONFLICT (user_id, origen, clave) DO UPDATE SET titulo = ?4, estado = 'decidido', eleccion = ?6, decidido_at = ?7, updated_at = ?7, expira_at = ?8`)
    .bind(ctx.user.id, origen, clave, (titulo || 'Sin título').slice(0, 160), link, texto ?? QUE_LO_HAGA, ts,
      new Date(Date.now() + DIAS_VIGENCIA * 86_400_000).toISOString()).run();
  const r = await db.prepare('SELECT id FROM bandeja_avisos WHERE user_id = ? AND origen = ? AND clave = ?').bind(ctx.user.id, origen, clave).first<{ id: number }>();
  return { ok: true, clave, aviso: `aviso:${r!.id}`, ...(texto ? { eleccion: texto } : {}) };
}

// Lo del Hub (tareas y negocios frenados) que la persona delegó y su Claude todavía no hizo: no se muestra en la bandeja.
export async function delegados(db: D1Database, ctx: Ctx): Promise<Set<string>> {
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // Un negocio frenado que su Claude ya atendió tampoco vuelve en esa semana, aunque siga sin actividad en el Hub (el mail
  // pudo salir desde la casilla).
  const { results } = await db.prepare(`SELECT clave FROM bandeja_avisos WHERE user_id = ?2 AND origen IN ('tarea', 'frenado', 'whatsapp')
      AND ((estado = 'decidido' AND decidido_at > ?1) OR (origen = 'frenado' AND estado = 'hecho' AND updated_at > ?1))`)
    .bind(desde, ctx.user.id).all<{ clave: string }>();
  return new Set(results.map((r) => r.clave));
}

// El aviso de una tarea delegada: al cerrarlo se completa también la tarea. Devuelve la clave «tarea:<id>» o null.
export async function tareaDelAviso(db: D1Database, ctx: Ctx, clave: string): Promise<string | null> {
  const r = await db.prepare("SELECT clave FROM bandeja_avisos WHERE id = ? AND user_id = ? AND origen = 'tarea'").bind(avisoDe(clave), ctx.user.id).first<{ clave: string }>();
  return r?.clave ?? null;
}

// Elegir una de las opciones. La que mueve un negocio se hace en el momento (`mover`, con los permisos de la pantalla) y el
// aviso queda hecho; las demás quedan «decididas» hasta que el Claude de la persona las hace (bandeja_resolver).
export async function elegirAviso(db: D1Database, ctx: Ctx, clave: string, opcion: unknown, mover?: (negocio: number, etapa: string) => Promise<unknown>, claude = true) {
  const id = avisoDe(clave)!;
  const a = await db.prepare('SELECT opciones FROM bandeja_avisos WHERE id = ? AND user_id = ?').bind(id, ctx.user.id).first<{ opciones: string | null }>();
  if (!a) throw new HttpError(404, 'No existe ese aviso.');
  const opciones = leerOpciones(a.opciones);
  const i = Number(opcion);
  if (!Number.isInteger(i) || !opciones[i]) throw new HttpError(400, 'opcion: el número de una de las opciones del aviso.');
  const o = opciones[i];
  // Lo que hace su Claude en la próxima pasada, solo si pasa.
  if (!claude && !o.negocio && !NO_HACER.test(o.texto)) throw new HttpError(409, SIN_CLAUDE);
  if (o.negocio && o.etapa && mover) {
    await mover(o.negocio, o.etapa);
    await cambiar(db, ctx, id, "estado = 'hecho', eleccion = ?, decidido_at = ?", o.texto, ahora());
    return { ok: true, clave, eleccion: o.texto, hecho: true };
  }
  await cambiar(db, ctx, id, "estado = 'decidido', eleccion = ?, decidido_at = ?", o.texto, ahora());
  return { ok: true, clave, eleccion: o.texto, hecho: false };
}

// Lo decidido en los últimos 7 días que el Claude de la persona todavía tiene que hacer.
export async function decididosDe(db: D1Database, ctx: Ctx) {
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { results } = await db.prepare(`SELECT id, origen, clave, titulo, detalle, link, eleccion, decidido_at FROM bandeja_avisos
      WHERE user_id = ? AND estado = 'decidido' AND decidido_at > ? ORDER BY decidido_at`).bind(ctx.user.id, desde).all<Record<string, unknown>>();
  return results.map(({ id, clave, ...d }) => ({ clave: `aviso:${id}`, clave_origen: clave, ...d }));
}

// «Contestarle» de un aviso: a quién y en qué hilo (solo los suyos y abiertos).
export async function responderDelAviso(db: D1Database, ctx: Ctx, clave: string): Promise<Responder> {
  const a = await db.prepare("SELECT responder FROM bandeja_avisos WHERE id = ? AND user_id = ? AND estado = 'abierto'").bind(avisoDe(clave), ctx.user.id).first<{ responder: string | null }>();
  if (!a) throw new HttpError(404, 'No existe ese aviso.');
  if (!a.responder) throw new HttpError(400, 'Este aviso no es un mail para contestar.');
  return JSON.parse(a.responder) as Responder;
}
