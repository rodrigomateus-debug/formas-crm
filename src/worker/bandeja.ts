import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { canWrite } from './auth';
import { getActivity, listTasks, updateActivity } from './activities';
import { pendientesDeRespuesta } from './darwin';
import { assertActividadVisible } from './alcance';
import { feriados, habilesEntre, hoyBA, esHabil, sumarHabiles } from './ncPlazos';

// Prioridades: lo que le toca a cada uno (pedido de Rodrigo del 18/12/2026; docs/PRIORIDADES.md).
//
// Junta lo que le toca a la persona, con un semáforo y una acción recomendada en cada ítem, para la app «Prioridades»
// (aparte del Hub) y para Claude. No suma pantallas ni tablas al Hub (Rodrigo, 18/12: «ya tenemos tareas… que se resuelvan
// en todos lados»): arma los ítems al pedirlos desde lo que ya existe, y cada botón usa la función de siempre (cerrar o
// mover una tarea pasa por updateActivity con los mismos controles que PATCH /activities/:id), así queda hecho en el Hub.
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
  orden: number;
}

const SEMAFORO_ORDEN: Record<Semaforo, number> = { rojo: 0, amarillo: 1, verde: 2 };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaCorta = (dia: string) => { const d = new Date(`${dia}T12:00:00Z`); return `${DIAS[d.getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`; };
const horaBA = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(11, 16);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

// La bandeja de `user` (por ahora, solo la propia). `ctx` es el de quien pide: las tareas salen con su alcance.
export async function armarBandeja(db: D1Database, ctx: Ctx) {
  const user = ctx.user;
  const fer = await feriados(db);
  const hoy = hoyBA();
  const items: ItemBandeja[] = [];

  // 1. Tareas: las suyas y en las que colabora, abiertas, vencidas o que vencen en los próximos 7 días.
  const tareas = await listTasks(db, ctx, { owner: user.id, participa: true, status: 'open', due: 'week', limit: 150 });
  for (const t of tareas.results as Array<Record<string, any>>) {
    const clave = `tarea:${t.id}`;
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
    items.push({
      clave, tipo: 'tarea', pestana: 'tareas', semaforo,
      titulo: t.subject || 'Tarea sin título',
      detalle: reg ? `${detalle} · ${reg.name}` : detalle,
      vence_at: t.due_at, link: `/tasks?tarea=${t.id}`, registro: reg,
      acciones: [{ clave: 'hecho', etiqueta: 'Ya la hice' }, { clave: 'posponer', etiqueta: 'Posponer' }, { clave: 'abrir', etiqueta: 'Abrir', link: `/tasks?tarea=${t.id}` }],
      recomendada: 'hecho',
      recomendacion: semaforo === 'verde' ? 'Sacala antes de que se junte' : 'Hacela hoy',
      por_que: semaforo === 'rojo' ? (dia < hoy ? 'Ya venció: es lo primero.' : 'Vence hoy.')
        : semaforo === 'amarillo' ? 'Vence en pocos días: mejor sacarla ahora.' : 'Tiene tiempo, pero ya la podés ir cerrando.',
      orden: Date.parse(t.due_at) - (t.priority === 'high' ? 86_400_000 : 0),
    });
  }

  // 2. WhatsApp que esperan respuesta (Darwin): conversaciones suyas (asignadas a ella o de sus contactos) donde el cliente
  // escribió hace más de 24 horas y nadie le contestó. Se resuelve contestando en Darwin: sale sola cuando le contestan.
  const wa = await pendientesDeRespuesta(db, user, 24);
  for (const p of wa.pendientes as Array<Record<string, any>>) {
    if (p.asignada_user_id !== user.id && p.owner_id !== user.id) continue;
    const clave = `whatsapp:${p.conversation_id}`;
    const huella = String(p.ultima_respuesta_cliente);
    const horas = Math.max(24, Math.round((Date.now() - Date.parse(huella)) / 3600_000));
    const espera = horas >= 48 ? plural(Math.floor(horas / 24), 'día', 'días') : `${horas} horas`;
    const quien = p.contacto || p.titulo || 'Un cliente';
    items.push({
      clave, tipo: 'whatsapp', pestana: 'tareas', semaforo: 'rojo',
      titulo: `Contestarle a ${quien} por WhatsApp`,
      detalle: `Escribió hace ${espera} y nadie le contestó`,
      vence_at: huella, link: p.link || null,
      registro: p.contact_id ? { id: p.contact_id, type: 'contact', name: p.contacto ?? quien } : null,
      acciones: p.link ? [{ clave: 'abrir', etiqueta: 'Contestar en Darwin', link: p.link }] : [],
      recomendada: 'abrir',
      recomendacion: p.link ? 'Contestale hoy desde Darwin' : 'Contestale hoy',
      por_que: 'Un cliente esperando respuesta es lo que más rápido se enfría. Sale de acá cuando le contestan.',
      orden: Date.parse(huella),
    });
  }

  items.sort((a, b) => SEMAFORO_ORDEN[a.semaforo] - SEMAFORO_ORDEN[b.semaforo] || a.orden - b.orden);
  const cuenta = { rojo: 0, amarillo: 0, verde: 0 } as Record<Semaforo, number>;
  for (const it of items) cuenta[it.semaforo]++;
  return {
    pestanas: [{ clave: 'tareas', nombre: 'Tareas', total: items.length, rojos: cuenta.rojo }],
    items, semaforo: cuenta, hoy,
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

// Por ahora se posponen y se dan por hechas solo las tareas (lo demás se resuelve en su lugar: un WhatsApp, contestándolo).
function tareaDe(clave: unknown) {
  const m = typeof clave === 'string' ? /^tarea:(\d+)$/.exec(clave) : null;
  if (!m) throw new HttpError(400, 'Solo las tareas se posponen o se dan por hechas desde acá (clave «tarea:123»); lo demás se resuelve en su lugar.');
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

export async function posponer(db: D1Database, ctx: Ctx, clave: unknown, hasta: unknown) {
  canWrite(ctx);
  const id = tareaDe(clave);
  const f = await fechaPosponer(db, hasta);
  await tareaPropia(db, ctx, id);
  await updateActivity(db, ctx, Number(id), { due_at: f.iso });
  return { ok: true, clave, hasta: f.dia };
}

// «Ya la hice»: la tarea queda completada, como tildarla en Tareas.
export async function resolver(db: D1Database, ctx: Ctx, clave: unknown) {
  canWrite(ctx);
  const id = tareaDe(clave);
  await tareaPropia(db, ctx, id);
  await updateActivity(db, ctx, Number(id), { status: 'COMPLETED' });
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
