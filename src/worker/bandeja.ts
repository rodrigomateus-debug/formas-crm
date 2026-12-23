import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { canWrite } from './auth';
import { getActivity, tareasDeBandeja, updateActivity } from './activities';
import { pendientesDeRespuesta } from './darwin';
import { assertActividadVisible } from './alcance';
import { feriados, habilesEntre, hoyBA, esHabil, sumarHabiles } from './ncPlazos';
import { destinatariosDeBandeja } from './bandejaMail';
import { borradorMail, mandarDesdeSuCasilla, mandarMail, paraDeTarea, type Tarea } from './bandejaMail';
import { conClaude, SIN_CLAUDE, textoAMano, anotarPasada, avisosDe, cargarAvisos, cerrarAviso, decididosDe, delegados, delegarAviso, delegarRegistro, deshacerDelegado, elegirAviso, enManosDe, esAviso, pasadaDe, posponerAviso, QUE_LO_HAGA, tareaDelAviso, responderDelAviso } from './bandejaAvisos';
import { negociosFrenados, plata, veoPlata } from './bandejaPlata';
import { llamarApi } from './mcpPuente';
import { borradorWhatsApp, conversacionPendiente, fueraDeVentana, mandarWhatsAppPendiente, resumenesDarwin } from './bandejaWhatsapp';
import { activarHub, borradorRespuesta, estadoHub, pasadaHub } from './prioridadesHub';

// Prioridades: lo que le toca a cada uno, para la app /prioridades y el conector (docs/PRIORIDADES.md). No guarda nada:
// arma los ítems desde las tareas y Darwin, y los botones usan updateActivity como Tareas.
// Semáforo (regla fija): rojo = vencida, vence hoy o cliente esperando; amarillo = vence en 1 a 3 días hábiles; verde = después.

type App = { Bindings: Env; Variables: { ctx: Ctx } };

export type Semaforo = 'rojo' | 'amarillo' | 'verde';
export type AccionClave = 'whatsapp' | 'mail' | 'hecho' | 'posponer' | 'abrir' | 'descartar' | 'elegir' | 'seguimiento' | 'cierre' | 'claude';
// `hace` dice quién hace la opción elegida de un aviso, para el ícono del botón (pedido de Ro del 21/12/2026): «claude» la
// hace su Claude en la próxima pasada, «hub» la hace el Hub al tocar (mover un negocio), «nada» es dejarlo como está.
// `confirmar`: lo que no se deshace (facturar, emitir): la app lo pregunta una vez antes de pasárselo a su Claude.
export interface Accion { clave: AccionClave; etiqueta: string; link?: string; opcion?: number; hace?: 'claude' | 'hub' | 'nada'; confirmar?: string }
export interface ItemBandeja {
  clave: string;
  tipo: 'tarea' | 'whatsapp' | 'aviso' | 'negocio';
  pestana?: 'decisiones' | 'tareas';   // lo que espera que elija / lo que hay que hacer
  origen?: string;          // avisos: Calendar, Mail, Suscripción, Oportunidad
  deduccion?: string;       // avisos: lo que Claude sacó en limpio
  semaforo: Semaforo;
  titulo: string;
  detalle: string;
  vence_at: string | null;
  link: string | null;
  registro: { id: number; type: string; name: string } | null;
  para?: { nombre: string; email: string };   // con la acción «mail»: a quién le escribe Claude
  acciones: Accion[];
  recomendada: AccionClave;
  recomendacion: string;
}

const SEMAFORO_ORDEN: Record<Semaforo, number> = { rojo: 0, amarillo: 1, verde: 2 };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaCorta = (dia: string) => { const d = new Date(`${dia}T12:00:00Z`); return `${DIAS[d.getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`; };
const horaBA = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(11, 16);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export async function armarBandeja(db: D1Database, ctx: Ctx) {
  const user = ctx.user;
  const fer = await feriados(db);
  const hoy = hoyBA();
  const items: Array<ItemBandeja & { orden: number }> = [];

  // Tareas suyas o en las que colabora, abiertas, vencidas o de los próximos 7 días (500 es el tope de listTasks).
  const tareas = await tareasDeBandeja(db, ctx, hoy);
  const delegadas = await delegados(db, ctx);
  for (const t of tareas) {
    if (!t.due_at || delegadas.has(`tarea:${t.id}`)) continue;
    const dia = hoyBA(new Date(t.due_at));
    let semaforo: Semaforo; let detalle: string;
    if (dia < hoy) {
      const atraso = Math.max(1, habilesEntre(dia, hoy, fer));
      semaforo = 'rojo'; detalle = `Vencida hace ${plural(atraso, 'día hábil', 'días hábiles')}`;
    } else if (dia === hoy) {
      const hora = horaBA(t.due_at);
      // 9:00 es la hora que pone «Posponer» y 00:00 la de las tareas sin hora: no se muestran.
      semaforo = 'rojo'; detalle = hora === '09:00' || hora === '00:00' ? 'Vence hoy' : `Vence hoy a las ${hora}`;
    } else {
      const faltan = habilesEntre(hoy, dia, fer);
      semaforo = faltan <= 3 ? 'amarillo' : 'verde';
      detalle = `Vence el ${fechaCorta(dia)}`;
    }
    const reg = (t.links ?? [])[0] ?? null;
    items.push({
      clave: `tarea:${t.id}`, tipo: 'tarea', semaforo,
      titulo: t.subject || 'Tarea sin título',
      detalle: reg ? `${detalle} · ${reg.name}` : detalle,
      vence_at: t.due_at, link: `/tasks?tarea=${t.id}`, registro: reg,
      // Lo recomendado es que la haga su Claude (pedido de Ro del 21/12/2026); si es escribirle a un cliente, más abajo pasa a
      // «Escribirle» (Claude escribe y lo mirás antes de que salga).
      acciones: [{ clave: 'claude', etiqueta: QUE_LO_HAGA }, { clave: 'hecho', etiqueta: 'Ya la hice' }, { clave: 'posponer', etiqueta: 'Posponer' }, { clave: 'abrir', etiqueta: 'Abrir', link: `/tasks?tarea=${t.id}` }],
      recomendada: 'claude',
      recomendacion: semaforo === 'rojo' ? 'Vence hoy o ya venció: tu Claude la hace en su próxima pasada' : 'Tu Claude la hace en su próxima pasada',
      orden: Date.parse(t.due_at) - (t.priority === 'high' ? 86_400_000 : 0),
    });
  }

  // WhatsApp de Darwin asignados a la persona o de sus contactos, sin contestar hace más de una hora. Mientras WhatsApp deja
  // escribir libre (24 horas desde el último mensaje del cliente), Claude deja la respuesta escrita y sale por Darwin.
  const wa = await pendientesDeRespuesta(db, user, 1, user.id);
  const temas = await resumenesDarwin(db, wa.pendientes.map((p) => String(p.conversation_id))).catch(() => null);
  for (const p of wa.pendientes as Array<Record<string, any>>) {
    if (delegadas.has(`whatsapp:${p.conversation_id}`)) continue;
    const huella = String(p.ultima_respuesta_cliente);
    const horas = Math.round((Date.now() - Date.parse(huella)) / 3600_000);
    const espera = horas >= 48 ? plural(Math.floor(horas / 24), 'día', 'días') : plural(horas, 'hora', 'horas');
    const quien = p.contacto || p.titulo || 'Un cliente';
    const fuera = fueraDeVentana({ ultima_respuesta_cliente: huella });
    const tema = temas?.get(String(p.conversation_id));
    const abrir: Accion = { clave: 'abrir', etiqueta: 'Abrir en Darwin', link: p.link || undefined };
    // Pasadas las 24 horas, WhatsApp solo deja mandar una plantilla: igual lo resuelve su Claude (la plantilla de Darwin o un
    // mail, para aprobar), en vez de mandar a la persona a Darwin (pedido de Ro del 21/12/2026).
    const delegar: Accion = { clave: 'claude', etiqueta: QUE_LO_HAGA };
    items.push({
      clave: `whatsapp:${p.conversation_id}`, tipo: 'whatsapp', semaforo: horas >= 4 ? 'rojo' : 'amarillo',
      titulo: `${quien} espera respuesta`,
      detalle: `Escribió hace ${espera} por WhatsApp`,
      deduccion: tema ?? undefined,
      vence_at: huella, link: p.link || null,
      registro: p.contact_id ? { id: p.contact_id, type: 'contact', name: p.contacto ?? quien } : null,
      acciones: fuera ? [delegar, ...(p.link ? [abrir] : [])] : [{ clave: 'whatsapp', etiqueta: `Contestarle a ${String(quien).split(' ')[0]}` }, ...(p.link ? [abrir] : [])],
      recomendada: fuera ? 'claude' : 'whatsapp',
      recomendacion: fuera ? `Pasaron más de 24 horas: Claude lee la charla y te deja para aprobar la plantilla de Darwin o un mail a ${String(quien).split(' ')[0]}`
        : `Claude le contesta a ${String(quien).split(' ')[0]}; lo mirás y sale por WhatsApp`,
      orden: Date.parse(huella),
    });
  }

  items.push(...await avisosDe(db, ctx));
  items.push(...(await negociosFrenados(db, ctx)).filter((n) => !delegadas.has(n.clave)));

  items.sort((a, b) => SEMAFORO_ORDEN[a.semaforo] - SEMAFORO_ORDEN[b.semaforo] || a.orden - b.orden);
  // Las primeras tareas que son escribirle a un cliente con mail: lo recomendado es que Claude le escriba (bandejaMail.ts).
  const porId = new Map(tareas.map((t) => [`tarea:${t.id}`, t]));
  const primeras = items.filter((it) => it.tipo === 'tarea').slice(0, 25);
  const correos = await destinatariosDeBandeja(db, ctx, primeras.map((it) => porId.get(it.clave)!)).catch(() => null);
  for (const it of primeras) {
    const p = correos?.get(porId.get(it.clave)!.id);
    if (!p) continue;
    it.para = { nombre: p.nombre, email: p.email };
    // Escribirle ya es Claude haciéndolo (lo mirás antes de que salga): no hace falta además «Que lo haga Claude».
    it.acciones = [{ clave: 'mail', etiqueta: 'Escribirle' }, ...it.acciones.filter((x) => x.clave !== 'claude')];
    it.recomendada = 'mail';
    it.recomendacion = `Claude le escribe a ${p.nombre}; lo mirás y sale desde tu mail`;
  }
  const cuenta = { rojo: 0, amarillo: 0, verde: 0 } as Record<Semaforo, number>;
  for (const it of items) {
    cuenta[it.semaforo]++;
    // Decisiones: lo que tiene opciones para elegir (avisos con opciones, negocios frenados); el resto, Tareas.
    it.pestana ??= it.acciones.some((a) => a.clave === 'elegir') ? 'decisiones' : 'tareas';
  }
  // Cuando la mira su Claude (por el conector), queda anotada la pasada: la app dice a qué hora vuelve.
  if (ctx.source === 'mcp') await anotarPasada(db, ctx);
  const pasada = await pasadaDe(db, ctx);
  const claude = conClaude(pasada);
  if (!claude) for (const it of items) sinClaude(it);
  return { items: items.map(({ orden: _, ...it }) => it), semaforo: cuenta, hoy, decididos: await decididosDe(db, ctx),
    en_manos: await enManosDe(db, ctx), pasada,
    // Lo que la app muestra según el perfil y si su Claude pasa (pedido de Ro del 22/12/2026).
    puede: { plata: veoPlata(ctx.user), claude } };
}

// Sin su Claude pasando, sale todo lo que quedaría para la próxima pasada («Que lo haga Claude», las opciones que hace su
// Claude) y la recomendada pasa a ser la siguiente que sirve. Lo que escribe el Hub en el momento (mail, WhatsApp) queda.
const ORDEN_SIN_CLAUDE: AccionClave[] = ['mail', 'whatsapp', 'seguimiento', 'cierre', 'hecho', 'abrir'];
function sinClaude(it: ItemBandeja) {
  it.acciones = it.acciones.filter((a) => a.clave !== 'claude' && !(a.clave === 'elegir' && a.hace === 'claude'));
  if (it.acciones.some((a) => a.clave === it.recomendada && it.recomendada !== 'elegir')) return;
  // Un aviso (los carga su Claude, así que es raro sin él) se queda sin opciones que hacer: lo que queda es abrir o «Ya está».
  const sig = ORDEN_SIN_CLAUDE.find((k) => it.acciones.some((a) => a.clave === k));
  it.recomendada = sig ?? 'abrir';
  it.recomendacion = it.tipo === 'whatsapp' ? 'Pasaron más de 24 horas: WhatsApp solo deja mandar una plantilla desde Darwin' : '';
}

// Posponer: «manana» (el próximo día hábil), «lunes» (el próximo lunes hábil) o una fecha YYYY-MM-DD futura. A las 9 de
// Buenos Aires de ese día.
export async function fechaPosponer(db: D1Database, hasta: unknown) {
  const fer = await feriados(db);
  const hoy = hoyBA();
  let dia: string;
  if (hasta == null || hasta === 'manana') dia = sumarHabiles(hoy, 1, fer);
  else if (hasta === 'lunes') {
    let d = Date.parse(`${hoy}T12:00:00Z`);
    do d += 86_400_000; while (new Date(d).getUTCDay() !== 1);
    dia = new Date(d).toISOString().slice(0, 10);
    if (!esHabil(dia, fer)) dia = sumarHabiles(dia, 1, fer);
  } else if (typeof hasta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
    if (hasta <= hoy) throw new HttpError(400, 'Elegí una fecha a partir de mañana.');
    dia = hasta;
  } else throw new HttpError(400, 'hasta: «manana», «lunes» o una fecha YYYY-MM-DD.');
  return { dia, iso: `${dia}T12:00:00.000Z` };   // 9:00 en Buenos Aires
}

function tareaDe(clave: unknown) {
  const m = typeof clave === 'string' ? /^tarea:(\d+)$/.exec(clave) : null;
  if (!m) throw new HttpError(400, 'Solo se pueden posponer o dar por hechas las tareas y los avisos (clave «tarea:123» o «aviso:123»).');
  return m[1];
}

async function tareaPropia(db: D1Database, ctx: Ctx, id: string) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Tarea inválida.');
  await assertActividadVisible(db, ctx.user, n);
  const t = await getActivity(db, n);
  if (!t || t.type !== 'task') throw new HttpError(404, 'No existe esa tarea.');
  return t;
}

async function tareaConPara(db: D1Database, ctx: Ctx, clave: unknown) {
  const t = await tareaPropia(db, ctx, tareaDe(clave)) as unknown as Tarea;
  const para = await paraDeTarea(db, ctx, t);
  if (!para) throw new HttpError(400, 'Esta tarea no es para escribirle a un cliente, o el cliente no tiene mail.');
  return { t, para };
}

export async function posponer(db: D1Database, ctx: Ctx, clave: unknown, hasta: unknown) {
  if (esAviso(clave)) {
    const f = await fechaPosponer(db, hasta);
    await posponerAviso(db, ctx, clave, f.iso);
    return { ok: true, clave, hasta: f.dia };
  }
  canWrite(ctx);
  const id = tareaDe(clave);
  const f = await fechaPosponer(db, hasta);
  await tareaPropia(db, ctx, id);
  await updateActivity(db, ctx, Number(id), { due_at: f.iso });
  return { ok: true, clave, hasta: f.dia };
}

export async function resolver(db: D1Database, ctx: Ctx, clave: unknown, resultado?: unknown) {
  if (esAviso(clave)) {
    // Una tarea del Hub delegada a Claude: al cerrar su aviso se completa también la tarea.
    const tarea = await tareaDelAviso(db, ctx, clave);
    if (tarea) { canWrite(ctx); const id = tareaDe(tarea); await tareaPropia(db, ctx, id); await updateActivity(db, ctx, Number(id), { status: 'COMPLETED' }); }
    await cerrarAviso(db, ctx, clave, 'hecho', typeof resultado === 'string' ? resultado : null);
    return { ok: true, clave, ...(tarea ? { tarea } : {}) };
  }
  canWrite(ctx);
  const id = tareaDe(clave);
  await tareaPropia(db, ctx, id);
  await updateActivity(db, ctx, Number(id), { status: 'COMPLETED' });
  return { ok: true, clave };
}

export const bandejaApi = new Hono<App>();

bandejaApi.get('/bandeja', async (c) => c.json({ ...await armarBandeja(c.env.DB, c.get('ctx')), hub: await estadoHub(c.env, c.get('ctx')) }));

// «Activar» (prioridadesHub.ts): el Hub hace las pasadas por la persona. Solo para sí misma; al prenderlo, la primera sale ya.
bandejaApi.get('/bandeja/hub', async (c) => c.json(await estadoHub(c.env, c.get('ctx'))));
bandejaApi.post('/bandeja/hub', async (c) => {
  const body = await c.req.json<{ activo?: unknown }>().catch(() => ({} as { activo?: unknown }));
  const ctx = c.get('ctx');
  canWrite(ctx);
  const estado = await activarHub(c.env, ctx, body.activo);
  if (estado.activo) c.executionCtx.waitUntil(pasadaHub(c.env, ctx.user).catch((e) => console.error('prioridades hub', (e as Error).message)));
  return c.json(estado);
});

bandejaApi.post('/bandeja/posponer', async (c) => {
  const body = await c.req.json<{ clave?: string; hasta?: string }>().catch(() => ({} as { clave?: string; hasta?: string }));
  return c.json(await posponer(c.env.DB, c.get('ctx'), body.clave, body.hasta));
});

// Claude escribe el mail de la tarea (no manda nada).
bandejaApi.post('/bandeja/borrador', async (c) => {
  const body = await c.req.json<{ clave?: string }>().catch(() => ({} as { clave?: string }));
  if (esAviso(body.clave)) {
    const r = await responderDelAviso(c.env.DB, c.get('ctx'), body.clave);
    return c.json({ para: { nombre: r.nombre, email: r.email }, ...(await borradorRespuesta(c.env, c.get('ctx'), r)) });
  }
  const { t, para } = await tareaConPara(c.env.DB, c.get('ctx'), body.clave);
  return c.json({ para: { nombre: para.nombre, email: para.email }, ...(await borradorMail(c.env, c.get('ctx'), t, para)) });
});

bandejaApi.post('/bandeja/mandar', async (c) => {
  const body = await c.req.json<{ clave?: string; asunto?: string; texto?: string }>().catch(() => ({} as { clave?: string; asunto?: string; texto?: string }));
  canWrite(c.get('ctx'));
  if (esAviso(body.clave)) {
    // La respuesta a un mail: desde su casilla, en el mismo hilo; el aviso queda hecho.
    const ctx = c.get('ctx');
    const r = await responderDelAviso(c.env.DB, ctx, body.clave);
    await mandarDesdeSuCasilla(c.env, ctx, { email: r.email, asunto: body.asunto, texto: body.texto, links: [], origen: 'prioridades', clave: body.clave.replace(':', '-'),
      hilo: { id: r.hilo, message_id: r.message_id } });
    await cerrarAviso(c.env.DB, ctx, body.clave, 'hecho', `Le contestaste a ${r.nombre}`);
    return c.json({ ok: true, para: { nombre: r.nombre, email: r.email } });
  }
  const { t, para } = await tareaConPara(c.env.DB, c.get('ctx'), body.clave);
  return c.json(await mandarMail(c.env, c.get('ctx'), t, para, body.asunto, body.texto));
});

// Avisos que carga el Claude de cada uno (bandejaAvisos.ts): solo para sí mismo.
bandejaApi.post('/bandeja/cargar', async (c) => {
  const body = await c.req.json<{ items?: unknown }>().catch(() => ({} as { items?: unknown }));
  // Cargar avisos también es su Claude pasando.
  if (c.get('ctx').source === 'mcp') await anotarPasada(c.env.DB, c.get('ctx'));
  return c.json(await cargarAvisos(c.env.DB, c.get('ctx'), body.items));
});

// Su Claude pasa por Prioridades (o es su Claude el que llama): si no, nada queda para «la próxima pasada».
const tieneClaude = async (db: D1Database, ctx: Ctx) => ctx.source === 'mcp' || conClaude(await pasadaDe(db, ctx));

bandejaApi.post('/bandeja/elegir', async (c) => {
  const body = await c.req.json<{ clave?: string; opcion?: number }>().catch(() => ({} as { clave?: string; opcion?: number }));
  if (!esAviso(body.clave)) throw new HttpError(400, 'Solo los avisos tienen opciones (clave «aviso:123»).');
  const ctx = c.get('ctx');
  return c.json(await elegirAviso(c.env.DB, ctx, body.clave, body.opcion,
    (negocio, etapa) => llamarApi(c.env, ctx, c.executionCtx, 'PATCH', `/records/deal/${negocio}`, { body: { props: { dealstage: etapa } } }),
    await tieneClaude(c.env.DB, ctx)));
});

// «Que lo haga Claude»: un aviso o una tarea queda para que la haga el Claude de la persona en su próxima pasada (`decididos`).
// Con `texto` («Otra cosa…»), lo que la persona escribió a mano: su Claude hace eso en vez de lo que proponía la tarjeta.
bandejaApi.post('/bandeja/delegar', async (c) => {
  const body = await c.req.json<{ clave?: string; texto?: unknown }>().catch(() => ({} as { clave?: string; texto?: unknown }));
  const ctx = c.get('ctx');
  // Primero si es suyo (404/403), después si su Claude pasa (409).
  const claude = await tieneClaude(c.env.DB, ctx);
  const exigir = () => { if (!claude) throw new HttpError(409, SIN_CLAUDE); };
  const texto = textoAMano(body.texto);
  if (esAviso(body.clave)) return c.json(await delegarAviso(c.env.DB, ctx, body.clave, texto, exigir));
  canWrite(ctx);
  const wa = typeof body.clave === 'string' ? /^whatsapp:(.+)$/.exec(body.clave) : null;
  if (wa) {
    // Solo una charla que espera respuesta de la persona (la misma lista que arma la bandeja).
    const p = ((await pendientesDeRespuesta(c.env.DB, ctx.user, 1, ctx.user.id)).pendientes as Array<Record<string, any>>)
      .find((x) => String(x.conversation_id) === wa[1]);
    if (!p) throw new HttpError(404, 'Esa charla no está entre las tuyas que esperan respuesta.');
    exigir();
    return c.json(await delegarRegistro(c.env.DB, ctx, 'whatsapp', body.clave!, `Contestarle a ${p.contacto || p.titulo || 'un cliente'} por WhatsApp`, String(p.link ?? ''), texto));
  }
  const neg = typeof body.clave === 'string' ? /^negocio:(\d+)$/.exec(body.clave) : null;
  if (neg) {
    // Con los permisos de la pantalla: si no lo puede ver, no lo puede delegar.
    const deal = await llamarApi(c.env, ctx, c.executionCtx, 'GET', `/records/deal/${neg[1]}`);
    const nombre = String(deal?.record?.name ?? deal?.record?.props?.dealname ?? 'Negocio');
    exigir();
    return c.json(await delegarRegistro(c.env.DB, ctx, 'frenado', body.clave!, nombre, `/deals/${neg[1]}`, texto));
  }
  const id = tareaDe(body.clave);
  const t = await tareaPropia(c.env.DB, ctx, id);
  exigir();
  return c.json(await delegarRegistro(c.env.DB, ctx, 'tarea', `tarea:${id}`, (t as { subject?: string | null } | null)?.subject ?? 'Tarea sin título', `/tasks?tarea=${id}`, texto));
});

bandejaApi.post('/bandeja/descartar', async (c) => {
  const body = await c.req.json<{ clave?: string }>().catch(() => ({} as { clave?: string }));
  if (!esAviso(body.clave)) throw new HttpError(400, 'Solo se descartan avisos (clave «aviso:123»).');
  await cerrarAviso(c.env.DB, c.get('ctx'), body.clave, 'descartado');
  return c.json({ ok: true, clave: body.clave });
});

// Negocio frenado (bandejaPlata.ts): «seguimiento» crea una tarea para mañana vinculada al negocio; «cierre» corre la fecha
// de cierre 2 semanas. Por las rutas de la pantalla, con sus permisos y validaciones.
bandejaApi.post('/bandeja/negocio', async (c) => {
  const ctx = c.get('ctx');
  const body = await c.req.json<{ clave?: string; accion?: string }>().catch(() => ({} as { clave?: string; accion?: string }));
  const m = typeof body.clave === 'string' ? /^negocio:(\d+)$/.exec(body.clave) : null;
  if (!m) throw new HttpError(400, 'Clave de negocio inválida («negocio:123»).');
  const id = Number(m[1]);
  const deal = await llamarApi(c.env, ctx, c.executionCtx, 'GET', `/records/deal/${id}`);
  const nombre = String(deal?.record?.name ?? deal?.record?.props?.dealname ?? 'el negocio');
  if (body.accion === 'seguimiento') {
    const f = await fechaPosponer(c.env.DB, 'manana');
    await llamarApi(c.env, ctx, c.executionCtx, 'POST', '/activities', { body: {
      type: 'task', subject: `Seguimiento: ${nombre}`, due_at: f.iso, owner_id: ctx.user.id, status: 'NOT_STARTED', task_type: 'CALL', links: [id], sumar_contacto: true,
    } });
    return c.json({ ok: true, clave: body.clave, hecho: `Seguimiento para el ${f.dia.slice(8, 10)}/${f.dia.slice(5, 7)}` });
  }
  if (body.accion === 'cierre') {
    const dia = new Date(Date.now() + 14 * 86_400_000 - 3 * 3600_000).toISOString().slice(0, 10);
    await llamarApi(c.env, ctx, c.executionCtx, 'PATCH', `/records/deal/${id}`, { body: { props: { closedate: dia } } });
    return c.json({ ok: true, clave: body.clave, hecho: `Cierre movido al ${dia.slice(8, 10)}/${dia.slice(5, 7)}` });
  }
  throw new HttpError(400, 'accion: «seguimiento» o «cierre».');
});

// WhatsApp que espera respuesta (bandejaWhatsapp.ts): Claude escribe; sale por Darwin solo al tocar «Mandar».
bandejaApi.post('/bandeja/whatsapp/borrador', async (c) => {
  const body = await c.req.json<{ clave?: string }>().catch(() => ({} as { clave?: string }));
  const conv = await conversacionPendiente(c.env.DB, c.get('ctx'), body.clave);
  return c.json({ para: conv.contacto || conv.titulo || 'el cliente', ...(await borradorWhatsApp(c.env, c.get('ctx'), conv)) });
});

bandejaApi.post('/bandeja/whatsapp/mandar', async (c) => {
  const body = await c.req.json<{ clave?: string; texto?: string }>().catch(() => ({} as { clave?: string; texto?: string }));
  canWrite(c.get('ctx'));
  const conv = await conversacionPendiente(c.env.DB, c.get('ctx'), body.clave);
  return c.json(await mandarWhatsAppPendiente(c.env, c.get('ctx'), conv, body.texto));
});

bandejaApi.get('/bandeja/plata', async (c) => c.json(await plata(c.env.DB, c.get('ctx'))));

bandejaApi.post('/bandeja/resolver', async (c) => {
  const body = await c.req.json<{ clave?: string; resultado?: string }>().catch(() => ({} as { clave?: string; resultado?: string }));
  return c.json(await resolver(c.env.DB, c.get('ctx'), body.clave, body.resultado));
});

// «Deshacer» lo que se le pasó a Claude mientras todavía no lo hizo (clave «aviso:123», la que devuelve /bandeja/delegar).
bandejaApi.post('/bandeja/deshacer', async (c) => {
  const body = await c.req.json<{ clave?: string }>().catch(() => ({} as { clave?: string }));
  if (!esAviso(body.clave)) throw new HttpError(400, 'clave: la de lo delegado («aviso:123»).');
  return c.json(await deshacerDelegado(c.env.DB, c.get('ctx'), body.clave));
});
