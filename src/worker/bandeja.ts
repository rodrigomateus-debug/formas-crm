import { Hono } from 'hono';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { canWrite } from './auth';
import { getActivity, listTasks, updateActivity } from './activities';
import { pendientesDeRespuesta } from './darwin';
import { assertActividadVisible } from './alcance';
import { feriados, habilesEntre, hoyBA, esHabil, sumarHabiles } from './ncPlazos';

// Prioridades: la bandeja de cada uno (pedido de Rodrigo del 18/12/2026; docs/PRIORIDADES.md).
//
// Junta en un solo lugar lo que le toca a la persona, con un semáforo y una acción recomendada en cada ítem. No copia nada:
// arma los ítems al abrirla desde lo que ya está en el Hub, y cada botón hace lo mismo que la pantalla de origen (cerrar o
// mover la tarea pasa por updateActivity con los mismos controles que PATCH /activities/:id). En la tabla
// bandeja_elecciones queda solo lo que la persona eligió sobre los ítems que no son tareas (posponer, «ya lo resolví»).
//
// Parte 1: la pestaña Tareas (sus tareas vencidas, de hoy y de los próximos 7 días, y los WhatsApp que esperan respuesta).
// Las Decisiones, delegar y los Números vienen en los PRs siguientes del plan.
//
// Semáforo (regla fija, nunca la IA): rojo = vencido, vence hoy o un cliente esperando; amarillo = vence en 1 a 3 días
// hábiles; verde = más adelante. Días hábiles con los feriados del cronograma (ncPlazos.ts).

type App = { Bindings: Env; Variables: { ctx: Ctx } };

export type Semaforo = 'rojo' | 'amarillo' | 'verde';
export type AccionClave = 'hecho' | 'posponer' | 'abrir';
export interface Accion { clave: AccionClave; etiqueta: string; link?: string }
export interface ItemBandeja {
  clave: string;
  tipo: 'tarea' | 'whatsapp';
  pestana: 'tareas';
  semaforo: Semaforo;
  titulo: string;
  detalle: string;
  vence_at: string | null;
  link: string | null;      // ruta del Hub (empieza con /) o dirección de afuera (Darwin)
  registro: { id: number; type: string; name: string } | null;
  acciones: Accion[];
  recomendada: AccionClave;
  recomendacion: string;    // la recomendación en palabras («Hacela hoy»)
  por_que: string;          // por qué se recomienda esa acción
  pospuesto_veces: number;
  orden: number;
}

const SEMAFORO_ORDEN: Record<Semaforo, number> = { rojo: 0, amarillo: 1, verde: 2 };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaCorta = (dia: string) => { const d = new Date(`${dia}T12:00:00Z`); return `${DIAS[d.getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`; };
const horaBA = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(11, 16);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

interface Eleccion { clave: string; hasta: string | null; resuelto: number; huella: string | null; veces: number }

async function elecciones(db: D1Database, userId: number) {
  const { results } = await db.prepare('SELECT clave, hasta, resuelto, huella, veces FROM bandeja_elecciones WHERE user_id = ?').bind(userId).all<Eleccion>();
  return new Map(results.map((r) => [r.clave, r]));
}

// Lo que la persona eligió sobre el ítem lo saca de la lista mientras siga valiendo: pospuesto hasta una fecha futura, o
// resuelto con la misma huella (si el cliente volvió a escribir, vuelve a aparecer).
function oculto(e: Eleccion | undefined, huella: string | null) {
  if (!e) return false;
  if ((e.huella ?? null) !== (huella ?? null)) return false;
  if (e.resuelto) return true;
  return !!e.hasta && e.hasta > now();
}

// La bandeja de `user` (por ahora, solo la propia). `ctx` es el de quien pide: las tareas salen con su alcance.
export async function armarBandeja(db: D1Database, ctx: Ctx) {
  const user = ctx.user;
  const [fer, elegido] = await Promise.all([feriados(db), elecciones(db, user.id)]);
  const hoy = hoyBA();
  const items: ItemBandeja[] = [];
  let ocultos = 0;

  // 1. Tareas: las suyas y en las que colabora, abiertas, vencidas o que vencen en los próximos 7 días.
  const tareas = await listTasks(db, ctx, { owner: user.id, participa: true, status: 'open', due: 'week', limit: 150 });
  for (const t of tareas.results as Array<Record<string, any>>) {
    const clave = `tarea:${t.id}`;
    const e = elegido.get(clave);
    if (!t.due_at) continue;
    const dia = hoyBA(new Date(t.due_at));
    let semaforo: Semaforo; let detalle: string;
    if (dia < hoy) {
      const atraso = Math.max(1, habilesEntre(dia, hoy, fer));
      semaforo = 'rojo'; detalle = `Vencida hace ${plural(atraso, 'día hábil', 'días hábiles')}`;
    } else if (dia === hoy) {
      semaforo = 'rojo'; detalle = horaBA(t.due_at) === '09:00' || horaBA(t.due_at) === '00:00' ? 'Vence hoy' : `Vence hoy a las ${horaBA(t.due_at)}`;
    } else {
      const faltan = habilesEntre(hoy, dia, fer);
      semaforo = faltan <= 3 ? 'amarillo' : 'verde';
      detalle = `Vence el ${fechaCorta(dia)}`;
    }
    const reg = (t.links ?? [])[0] ?? null;
    const veces = e?.veces ?? 0;
    items.push({
      clave, tipo: 'tarea', pestana: 'tareas', semaforo,
      titulo: t.subject || 'Tarea sin título',
      detalle: reg ? `${detalle} · ${reg.name}` : detalle,
      vence_at: t.due_at, link: `/tasks?tarea=${t.id}`, registro: reg,
      acciones: [{ clave: 'hecho', etiqueta: 'Ya la hice' }, { clave: 'posponer', etiqueta: 'Posponer' }, { clave: 'abrir', etiqueta: 'Abrir', link: `/tasks?tarea=${t.id}` }],
      recomendada: 'hecho',
      recomendacion: semaforo === 'verde' ? 'Sacala antes de que se junte' : 'Hacela hoy',
      por_que: veces >= 3 ? `La pospusiste ${veces} veces: conviene hacerla o cerrarla.`
        : semaforo === 'rojo' ? (dia < hoy ? 'Ya venció: es lo primero.' : 'Vence hoy.')
        : semaforo === 'amarillo' ? 'Vence en pocos días: mejor sacarla ahora.' : 'Tiene tiempo, pero ya la podés ir cerrando.',
      pospuesto_veces: veces,
      orden: Date.parse(t.due_at) - (t.priority === 'high' ? 86_400_000 : 0),
    });
  }

  // 2. WhatsApp que esperan respuesta (Darwin): conversaciones suyas (asignadas a ella o de sus contactos) donde el cliente
  // escribió hace más de 24 horas y nadie le contestó. Se resuelve contestando en Darwin.
  const wa = await pendientesDeRespuesta(db, user, 24);
  for (const p of wa.pendientes as Array<Record<string, any>>) {
    if (p.asignada_user_id !== user.id && p.owner_id !== user.id) continue;
    const clave = `whatsapp:${p.conversation_id}`;
    const huella = String(p.ultima_respuesta_cliente);
    if (oculto(elegido.get(clave), huella)) { ocultos++; continue; }
    const horas = Math.max(24, Math.round((Date.now() - Date.parse(huella)) / 3600_000));
    const espera = horas >= 48 ? plural(Math.floor(horas / 24), 'día', 'días') : `${horas} horas`;
    const quien = p.contacto || p.titulo || 'Un cliente';
    items.push({
      clave, tipo: 'whatsapp', pestana: 'tareas', semaforo: 'rojo',
      titulo: `Contestarle a ${quien} por WhatsApp`,
      detalle: `Escribió hace ${espera} y nadie le contestó`,
      vence_at: huella, link: p.link || null,
      registro: p.contact_id ? { id: p.contact_id, type: 'contact', name: p.contacto ?? quien } : null,
      acciones: [
        ...(p.link ? [{ clave: 'abrir' as const, etiqueta: 'Contestar en Darwin', link: p.link }] : []),
        { clave: 'posponer', etiqueta: 'Posponer' },
        { clave: 'hecho', etiqueta: 'Ya está resuelto' },
      ],
      recomendada: p.link ? 'abrir' : 'hecho',
      recomendacion: p.link ? 'Contestale hoy desde Darwin' : 'Contestale hoy',
      por_que: 'Un cliente esperando respuesta es lo que más rápido se enfría.',
      pospuesto_veces: elegido.get(clave)?.veces ?? 0,
      orden: Date.parse(huella),
    });
  }

  items.sort((a, b) => SEMAFORO_ORDEN[a.semaforo] - SEMAFORO_ORDEN[b.semaforo] || a.orden - b.orden);
  const cuenta = { rojo: 0, amarillo: 0, verde: 0 } as Record<Semaforo, number>;
  for (const it of items) cuenta[it.semaforo]++;
  return {
    pestanas: [{ clave: 'tareas', nombre: 'Tareas', total: items.length, rojos: cuenta.rojo }],
    items, semaforo: cuenta, pospuestos: ocultos, hoy,
  };
}

// Posponer: «manana» (el próximo día hábil), «lunes» (el próximo lunes hábil) o una fecha YYYY-MM-DD futura. A las 9 de
// Buenos Aires de ese día.
export async function fechaPosponer(db: D1Database, hasta: unknown) {
  const fer = await feriados(db);
  const hoy = hoyBA();
  let dia: string;
  if (hasta == null || hasta === '' || hasta === 'manana' || hasta === 'mañana') dia = sumarHabiles(hoy, 1, fer);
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

function partirClave(clave: unknown) {
  const m = typeof clave === 'string' ? /^(tarea|whatsapp):(.+)$/.exec(clave) : null;
  if (!m) throw new HttpError(400, 'clave: la del ítem de la bandeja (por ejemplo «tarea:123»).');
  return { tipo: m[1] as 'tarea' | 'whatsapp', id: m[2] };
}

async function anotar(db: D1Database, userId: number, clave: string, campos: { hasta?: string | null; resuelto?: 0 | 1; huella?: string | null; sumarVez?: boolean }) {
  await db.prepare(`INSERT INTO bandeja_elecciones (user_id, clave, hasta, resuelto, huella, veces, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, clave) DO UPDATE SET hasta = excluded.hasta, resuelto = excluded.resuelto, huella = excluded.huella,
        veces = bandeja_elecciones.veces + ?, updated_at = excluded.updated_at`)
    .bind(userId, clave, campos.hasta ?? null, campos.resuelto ?? 0, campos.huella ?? null, campos.sumarVez ? 1 : 0, now(), campos.sumarVez ? 1 : 0).run();
}

// El estado actual de la conversación (para la huella), y que sea de quien la marca.
async function conversacionPropia(db: D1Database, user: User, id: string) {
  const { pendientes } = await pendientesDeRespuesta(db, user, 0);
  const p = (pendientes as Array<Record<string, any>>).find((x) => String(x.conversation_id) === id && (x.asignada_user_id === user.id || x.owner_id === user.id));
  if (!p) throw new HttpError(404, 'Esa conversación ya no espera respuesta tuya.');
  return String(p.ultima_respuesta_cliente);
}

async function tareaPropia(db: D1Database, ctx: Ctx, id: string) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Tarea inválida.');
  await assertActividadVisible(db, ctx.user, n);
  const t = await getActivity(db, n);
  if (!t || t.type !== 'task') throw new HttpError(404, 'No existe esa tarea.');
  return t;
}

export async function posponer(db: D1Database, ctx: Ctx, clave: unknown, hasta: unknown) {
  canWrite(ctx);
  const { tipo, id } = partirClave(clave);
  const f = await fechaPosponer(db, hasta);
  if (tipo === 'tarea') {
    await tareaPropia(db, ctx, id);
    await updateActivity(db, ctx, Number(id), { due_at: f.iso });
    await anotar(db, ctx.user.id, `tarea:${id}`, { sumarVez: true });
  } else {
    const huella = await conversacionPropia(db, ctx.user, id);
    await anotar(db, ctx.user.id, `whatsapp:${id}`, { hasta: f.iso, huella, sumarVez: true });
  }
  return { ok: true, clave, hasta: f.dia };
}

// «Ya la hice» (tareas: se completa) y «Ya está resuelto» (lo demás: no vuelve hasta que cambie, por ejemplo si el cliente
// vuelve a escribir).
export async function resolver(db: D1Database, ctx: Ctx, clave: unknown) {
  canWrite(ctx);
  const { tipo, id } = partirClave(clave);
  if (tipo === 'tarea') {
    await tareaPropia(db, ctx, id);
    await updateActivity(db, ctx, Number(id), { status: 'COMPLETED' });
  } else {
    const huella = await conversacionPropia(db, ctx.user, id);
    await anotar(db, ctx.user.id, `whatsapp:${id}`, { resuelto: 1, huella });
  }
  return { ok: true, clave };
}

export const bandejaApi = new Hono<App>();

bandejaApi.get('/bandeja', async (c) => c.json(await armarBandeja(c.env.DB, c.get('ctx'))));

// Para el número del menú: cuántos rojos hay.
bandejaApi.get('/bandeja/cuantos', async (c) => {
  const b = await armarBandeja(c.env.DB, c.get('ctx'));
  return c.json({ rojos: b.semaforo.rojo, total: b.items.length });
});

bandejaApi.post('/bandeja/posponer', async (c) => {
  const body = await c.req.json<{ clave?: string; hasta?: string }>().catch(() => ({} as { clave?: string; hasta?: string }));
  return c.json(await posponer(c.env.DB, c.get('ctx'), body.clave, body.hasta));
});

bandejaApi.post('/bandeja/resolver', async (c) => {
  const body = await c.req.json<{ clave?: string }>().catch(() => ({} as { clave?: string }));
  return c.json(await resolver(c.env.DB, c.get('ctx'), body.clave));
});
