import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { createActivity, updateActivity } from './activities';
import { agendarUno, horariosUno } from './eosAgendar';
import { guardar } from './eosCambios';
import { cuerpo, entrar, entrarConRoles, misEquipos, todoDe } from './eosEquipos';
import { areaDe } from './eosFijo';
import { cuantoMeFalta, proximas, semanaLista } from './eosFalta';
import { claveTarea, soltar, venceTarea, type Cosa } from './eosTareas';
import { textoDeTarea } from './eosVinculos';
import { enMeta, loQueFalta, numerosDeInicio, ROLES, type Area } from '../eosReglas';

// EOS, lo de cada uno (docs/EOS.md): la pestaña EOS del Inicio, «A mis recordatorios» y «Agendar» un uno a uno.
//
// Cada uno ve solo lo suyo, de los equipos en los que participa (`entrar`). De los demás, nada más que cómo viene cada equipo en
// total: cuántos números en meta, cuántas rocas en camino y la última nota, que son los mismos que ve en la pantalla de ese equipo.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosMioApi = new Hono<App>();

eosMioApi.get('/eos/mio', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, yo = ctx.user.id, ahora = Date.now(), ids = await misEquipos(c.env, ctx);
  if (!ids.length) return c.json({ hoy: null, equipos: [] });
  const [todos, extra] = await Promise.all([
    Promise.all(ids.map(async (id) => { const e = await entrarConRoles(c.env, ctx, id); return { e, t: await todoDe(c.env, ctx, e, ahora) }; })),
    db.batch([
      // La nota de la última reunión, si ya cargaron todos.
      db.prepare(`SELECT r.equipo_id, ROUND(AVG(n.nota), 1) AS nota FROM eos_reuniones r JOIN eos_asistencia a ON a.reunion_id = r.id AND a.estado IN ('presente', 'tarde') JOIN eos_notas n ON n.reunion_id = r.id AND n.user_id = a.user_id
        WHERE r.notas_at IS NOT NULL AND r.id IN (SELECT MAX(id) FROM eos_reuniones WHERE terminada_at IS NOT NULL AND equipo_id IN (SELECT value FROM json_each(?)) GROUP BY equipo_id) GROUP BY r.equipo_id`).bind(JSON.stringify(ids)),
      // La pregunta de la semana, si ya la contestó desde la última reunión.
      db.prepare(`SELECT DISTINCT a.equipo_id FROM eos_asuntos a WHERE a.de_id = ?1 AND a.origen = 'pregunta' AND a.equipo_id IN (SELECT value FROM json_each(?2))
        AND a.created_at > COALESCE((SELECT MAX(r.terminada_at) FROM eos_reuniones r WHERE r.equipo_id = a.equipo_id), '')`).bind(yo, JSON.stringify(ids)),
      // Sus funciones en Responsables: de ahí sale qué números ve primero. Y los que eligió, si eligió.
      db.prepare('SELECT equipo_id, nombre, area FROM eos_funciones WHERE user_id = ?1 AND archivado_at IS NULL AND equipo_id IN (SELECT value FROM json_each(?2)) ORDER BY id').bind(yo, JSON.stringify(ids)),
      db.prepare('SELECT equipo_id, inicio FROM eos_miembros WHERE user_id = ?1 AND inicio IS NOT NULL AND equipo_id IN (SELECT value FROM json_each(?2))').bind(yo, JSON.stringify(ids)),
    ]),
  ]);
  const hoy = todos[0].t.hoy, prox = await proximas(db, hoy, ids);
  const notas = extra[0].results as Array<{ equipo_id: number; nota: number }>, contesto = (extra[1].results as Array<{ equipo_id: number }>).map((x) => x.equipo_id);
  const funciones = extra[2].results as Array<{ equipo_id: number; nombre: string; area: Area | null }>, eligio = extra[3].results as Array<{ equipo_id: number; inicio: string }>;
  const dichas = funciones.flatMap((f) => (f.area ? [f.area] : [])), areas = dichas.length ? dichas : [areaDe(ctx.user)];
  return c.json({ hoy, equipos: todos.map(({ e, t }) => {
    const p = prox.find((x) => x.id === e.equipo.id)!, abiertas = t.rocas.filter((r) => r.estado === 'abierta'), con = t.numeros.filter((n) => n.valores[0] != null && n.meta != null);
    const f = loQueFalta({ numeros: semanaLista(hoy, p.fecha) ? t.numeros : [], todos: t.todos, rocas: t.rocas }, yo, p.fecha);
    const suyos = eligio.find((x) => x.equipo_id === e.equipo.id), ve = numerosDeInicio(t.numeros, yo, areas, suyos ? JSON.parse(suyos.inicio) as number[] : null).map((n) => n.id);
    return {
      id: e.equipo.id, lider_id: e.equipo.lider_id, es_direccion: e.equipo.padre_id == null, funciones: funciones.filter((x) => x.equipo_id === e.equipo.id).map((x) => x.nombre),
      // `ve`: los números que muestra su Inicio, en orden. `eligio`: los eligió a mano. `tablero`: entre cuáles puede elegir.
      ve, eligio: !!suyos, tablero: t.numeros.map((n) => ({ id: n.id, nombre: n.nombre })), nombre: e.equipo.nombre, hora: e.equipo.hora, meet_url: e.equipo.meet_url, proxima: p.fecha, reunion_id: p.reunion_id, manda: e.manda, miembros: e.miembros,
      roles: ROLES.filter((r) => e.roles.some((x) => x.rol === r && x.user_id === yo)), pregunta: e.equipo.pregunta, contestada: contesto.includes(e.equipo.id), semana: t.semanas[0],
      falta: { numeros: f.numeros.map((n) => n.id), todos: f.todos.map((x) => x.id), hitos: f.hitos.map((h) => h.id) },
      todos: t.todos.filter((x) => x.duenio_id === yo), numeros: t.numeros.filter((n) => n.duenio_id === yo || ve.includes(n.id)).map((n) => ({ ...n, valores: n.valores.slice(0, 5) })),
      rocas: abiertas.filter((r) => r.duenio_id === yo).map((r) => ({ ...r, unidad: t.numeros.find((n) => n.id === r.numero_id)?.unidad })), uno: t.uno.filter((u) => u.a_id === yo || u.b_id === yo),
      resumen: { numeros: [con.filter((n) => enMeta(n.valores[0], n.meta, n.regla)).length, con.length], rocas: [abiertas.filter((r) => r.va === 'camino').length, abiertas.length], nota: notas.find((n) => n.equipo_id === e.equipo.id)?.nota ?? null },
    };
  }) });
});

// El numerito de la pestaña del Inicio.
eosMioApi.get('/eos/mio/falta', async (c) => c.json({ cuantos: await cuantoMeFalta(c.env.DB, c.get('ctx').user.id, await misEquipos(c.env, c.get('ctx'))) }));

// ---------- «A mis recordatorios» ----------
// Pasa un to-do o un hito propio a sus Tareas del Hub (eosTareas.ts), o lo saca. Nadie se lo puede poner a otro.
interface Suyo { id: number; equipo_id: number; equipo: string; titulo: string; duenio_id: number | null; vence: string; hecho_at: string | null; tarea_id: number | null }
const LEER: Record<Cosa, string> = {
  todo: 'SELECT t.id, t.equipo_id, e.nombre AS equipo, t.titulo, t.duenio_id, t.vence, t.hecho_at, t.tarea_id FROM eos_todos t JOIN eos_equipos e ON e.id = t.equipo_id WHERE t.id = ? AND t.archivado_at IS NULL',
  hito: "SELECT h.id, r.equipo_id, e.nombre AS equipo, h.titulo, r.duenio_id, h.vence, h.hecho_at, h.tarea_id FROM eos_hitos h JOIN eos_rocas r ON r.id = h.roca_id AND r.estado = 'abierta' JOIN eos_equipos e ON e.id = r.equipo_id WHERE h.id = ?",
};
async function recordar(env: Env, ctx: Ctx, cosa: Cosa, id: number, si: boolean) {
  const db = env.DB, f = Number.isInteger(id) ? await db.prepare(LEER[cosa]).bind(id).first<Suyo>() : null;
  if (!f) throw new HttpError(404, cosa === 'todo' ? 'No existe ese to-do.' : 'No existe ese hito, o su roca ya se cerró.');
  await entrar(env, ctx, f.equipo_id);
  if (f.duenio_id !== ctx.user.id) throw new HttpError(403, 'A tus recordatorios pasa solo lo que está a tu cargo.');
  const cambio = { que: si ? 'recordar' : 'no recordar', cosa, cosa_id: id, detalle: f.titulo };
  if (!si) { if (f.tarea_id) await guardar(db, ctx, f.equipo_id, soltar(db, cosa, 'id = ?', id), cambio); return { ok: true, tarea_id: null }; }
  if (f.hecho_at) throw new HttpError(400, 'Ya está hecho.');
  const due_at = venceTarea(f.vence), clave = claveTarea(cosa, id, ctx.user.id), body = await textoDeTarea(env, { cosa, ...f });
  let t = await createActivity(db, ctx, { type: 'task', task_type: 'todo', owner_id: ctx.user.id, subject: f.titulo, due_at, external_id: clave, body });
  // Ya la había tenido: vuelve como está hoy en EOS.
  if (t.archived || t.status === 'COMPLETED' || t.owner_id !== ctx.user.id) t = await updateActivity(db, ctx, t.id, { archived: false, status: 'NOT_STARTED', owner_id: ctx.user.id, subject: f.titulo, due_at, body });
  await guardar(db, ctx, f.equipo_id, [db.prepare(`UPDATE ${cosa === 'todo' ? 'eos_todos' : 'eos_hitos'} SET tarea_id = ? WHERE id = ?`).bind(t.id, id)], cambio);
  return { ok: true, tarea_id: t.id };
}
eosMioApi.post('/eos/todos/:id/recordar', async (c) => c.json(await recordar(c.env, c.get('ctx'), 'todo', Number(c.req.param('id')), (await cuerpo(c)).recordar !== false)));
eosMioApi.post('/eos/hitos/:id/recordar', async (c) => c.json(await recordar(c.env, c.get('ctx'), 'hito', Number(c.req.param('id')), (await cuerpo(c)).recordar !== false)));

// ---------- «Agendar» un uno a uno (eosAgendar.ts) ----------
eosMioApi.get('/eos/uno/:id/horarios', async (c) => c.json(await horariosUno(c.env, c.get('ctx'), c.req.param('id'), Number(c.req.query('minutos') ?? 30))));
eosMioApi.post('/eos/uno/:id/agendar', async (c) => c.json(await agendarUno(c.env, c.get('ctx'), c.req.param('id'), await cuerpo(c))));
