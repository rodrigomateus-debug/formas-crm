import type { Ctx } from './env';
import { HttpError } from './env';
import { feriados, habilesEntre, hoyBA } from './ncPlazos';
import type { Accion, ItemBandeja, Semaforo } from './bandeja';

// Prioridades: avisos que carga el Claude de cada uno desde sus conectores (Calendar, mails que no son de clientes,
// suscripciones, oportunidades) con `bandeja_cargar` (docs/PRIORIDADES.md). Privados: solo los ve y los toca su dueño,
// también para los administradores. Vencen a los 14 días. Con `opciones`, la persona elige con un toque y su Claude lo
// ejecuta en la próxima pasada (`decididos` en /bandeja).

export const ORIGENES: Record<string, string> = { calendar: 'Calendar', mail: 'Mail', suscripcion: 'Suscripción', oportunidad: 'Oportunidad', negocio: 'Negocio', otro: 'Aviso' };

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
const ahora = () => new Date().toISOString();

export async function cargarAvisos(db: D1Database, ctx: Ctx, items: unknown) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'items: una lista de avisos.');
  if (items.length > MAX_POR_CARGA) throw new HttpError(400, `Hasta ${MAX_POR_CARGA} avisos por vez.`);
  const ts = ahora();
  const expira = new Date(Date.now() + DIAS_VIGENCIA * 86_400_000).toISOString();
  let nuevos = 0, actualizados = 0;
  for (const raw of items as Array<Record<string, unknown>>) {
    const origen = texto(raw.origen, 20);
    if (!ORIGENES[origen]) throw new HttpError(400, `origen: ${Object.keys(ORIGENES).join(', ')}.`);
    const clave = texto(raw.clave, 200);
    const titulo = texto(raw.titulo, 160);
    if (!clave || !titulo) throw new HttpError(400, 'Cada aviso necesita clave y titulo.');
    const link = texto(raw.link, 1000);
    if (link && !/^https:\/\//.test(link)) throw new HttpError(400, 'link: una dirección https.');
    const opciones = Array.isArray(raw.opciones) ? raw.opciones.map(opcionDe).filter((o): o is Opcion => !!o) : [];
    if (opciones.length > 3) throw new HttpError(400, 'opciones: hasta 3.');
    const vence = texto(raw.vence_at, 30);
    if (vence && Number.isNaN(Date.parse(vence))) throw new HttpError(400, 'vence_at: fecha ISO.');
    const r = await db.prepare(`INSERT INTO bandeja_avisos (user_id, origen, clave, titulo, detalle, link, recomendacion, vence_at, created_at, updated_at, expira_at,
          deduccion, opciones)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12)
        ON CONFLICT (user_id, origen, clave) DO UPDATE SET titulo = ?4, detalle = ?5, link = ?6, recomendacion = ?7, vence_at = ?8, updated_at = ?9,
          expira_at = MAX(expira_at, ?10), deduccion = ?11, opciones = ?12
        RETURNING created_at = updated_at AS nuevo`)
      .bind(ctx.user.id, origen, clave, titulo, texto(raw.detalle, 400) || null, link || null, texto(raw.recomendacion, 160) || null,
        vence ? new Date(vence).toISOString() : null, ts, expira, texto(raw.deduccion, 300) || null, opciones.length ? JSON.stringify(opciones) : null)
      .first<{ nuevo: number }>();
    if (r?.nuevo) nuevos++; else actualizados++;
  }
  return { ok: true, nuevos, actualizados };
}

interface Fila {
  id: number; origen: string; titulo: string; detalle: string | null; link: string | null; recomendacion: string | null; vence_at: string | null;
  deduccion: string | null; opciones: string | null;
}

// Los abiertos de la persona, sin los pospuestos para más adelante ni los vencidos.
export async function avisosDe(db: D1Database, ctx: Ctx): Promise<Array<ItemBandeja & { orden: number }>> {
  const ts = ahora();
  const { results } = await db.prepare(`SELECT id, origen, titulo, detalle, link, recomendacion, vence_at, deduccion, opciones FROM bandeja_avisos
      WHERE user_id = ? AND estado = 'abierto' AND expira_at > ? AND (pospuesto_hasta IS NULL OR pospuesto_hasta <= ?)
      ORDER BY COALESCE(vence_at, created_at) LIMIT 100`).bind(ctx.user.id, ts, ts).all<Fila>();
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
    const acciones: Accion[] = opciones.map((o, i) => ({ clave: 'elegir', etiqueta: o.texto, opcion: i }));
    if (a.link) acciones.push({ clave: 'abrir', etiqueta: 'Abrir', link: a.link });
    if (!opciones.length) acciones.push({ clave: 'hecho', etiqueta: 'Listo' });
    acciones.push({ clave: 'posponer', etiqueta: 'Posponer' }, { clave: 'descartar', etiqueta: 'No me interesa' });
    return {
      clave: `aviso:${a.id}`, tipo: 'aviso', pestana: opciones.length ? 'decisiones' : 'tareas', origen: ORIGENES[a.origen] ?? 'Aviso', semaforo,
      titulo: a.titulo, detalle: a.detalle ?? '', vence_at: a.vence_at, link: a.link, registro: null,
      deduccion: a.deduccion ?? undefined,
      acciones, recomendada: opciones.length ? 'elegir' : a.link ? 'abrir' : 'hecho', recomendacion: a.recomendacion ?? '',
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

export async function cerrarAviso(db: D1Database, ctx: Ctx, clave: string, estado: 'hecho' | 'descartado') {
  await cambiar(db, ctx, avisoDe(clave)!, 'estado = ?', estado);
}

// Elegir una de las opciones. La que mueve un negocio se hace en el momento (`mover`, con los permisos de la pantalla) y el
// aviso queda hecho; las demás quedan «decididas» hasta que el Claude de la persona las hace (bandeja_resolver).
export async function elegirAviso(db: D1Database, ctx: Ctx, clave: string, opcion: unknown, mover?: (negocio: number, etapa: string) => Promise<unknown>) {
  const id = avisoDe(clave)!;
  const a = await db.prepare('SELECT opciones FROM bandeja_avisos WHERE id = ? AND user_id = ?').bind(id, ctx.user.id).first<{ opciones: string | null }>();
  if (!a) throw new HttpError(404, 'No existe ese aviso.');
  const opciones = leerOpciones(a.opciones);
  const i = Number(opcion);
  if (!Number.isInteger(i) || !opciones[i]) throw new HttpError(400, 'opcion: el número de una de las opciones del aviso.');
  const o = opciones[i];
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
