import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { cuerpo, entrar, entrarConRoles, guardar, hay, NO_ESTA, PRIMER_ASUNTO, texto, todoDe, type Cuerpo, type Entrada } from './eosEquipos';
import { fijoDe } from './eosFijo';
import { cerrarGrabacion, olvidar, puedeGrabar, verGrabaciones } from './eosRepaso';
import { aMano, comoReparto, manejaPorRol, ponerRoles, repartirEnSala, repartosDeAntes, sortearOtra, sortearProxima, type FilaRol } from './eosRoles';
import { clave, vinculosDe } from './eosVinculos';
import { ASISTENCIA, ASUNTOS, atrasoMin, CIERRE, darRol, diaAr, diaSemana, finAlSeguir, finDeParte, instanteAr, NOMBRE_ROL, PARTES, QUE_HACE, ROLES, seEspera, total, type Rol } from '../eosReglas';

// La reunión semanal de un equipo de EOS (docs/EOS.md): el reloj lo lleva el servidor y todas las pantallas muestran lo mismo.
//
// Cada parte tiene una hora de fin guardada (`paso_fin`); las pantallas solo cuentan para atrás. Cuando llega, la pantalla de quien
// conduce pide pasar a la siguiente diciendo en cuál está: si otra ya la pasó, no se salta ninguna. Asuntos se queda con el tiempo
// que sobra o falta, para que el cierre termine a la hora prevista (src/eosReglas.ts).
//
// La nota se pone desde un link de esa reunión, con el usuario del Hub: nadie ve la de otro, ni por la pantalla ni por el conector,
// hasta que cargaron todos los que estuvieron. Desde ahí no se cambia más.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosReunionApi = new Hono<App>();

export interface Reunion {
  id: number; equipo_id: number; fecha: string; prevista: string | null; inicio: string; fin: string; minutos: string; modo: string; auto: number; sonido: number;
  paso: number; paso_desde: string; paso_fin: string; pausada_at: string | null; asunto_id: number | null; asunto_desde: string | null; terminada_at: string | null;
  cascada: string | null; nota_clave: string; notas_at: string | null; resumen: string | null; iniciada_por: number | null;
}
interface Nota { user_id: number; nota: number; motivo: string | null }
const MIN = 60_000;
const iso = (t: number) => new Date(t).toISOString();
const relojDe = (r: Reunion) => ({ ...r, minutos: JSON.parse(r.minutos) as number[] });

// Se ven cuando cargaron todos los que estuvieron, y recién al cierre: antes, con la asistencia a medio tomar, el primero que la
// pusiera quedaría a la vista. Va en la misma tanda que lo que lo puede completar (una nota, la asistencia, pasar al cierre).
const REVELAR = `UPDATE eos_reuniones SET notas_at = ?1 WHERE id = ?2 AND notas_at IS NULL AND (paso = ${CIERRE} OR terminada_at IS NOT NULL)
  AND EXISTS (SELECT 1 FROM eos_asistencia a WHERE a.reunion_id = ?2 AND a.estado IN ('presente', 'tarde'))
  AND NOT EXISTS (SELECT 1 FROM eos_asistencia a WHERE a.reunion_id = ?2 AND a.estado IN ('presente', 'tarde') AND NOT EXISTS (SELECT 1 FROM eos_notas n WHERE n.reunion_id = ?2 AND n.user_id = a.user_id))`;
const revelar = (db: D1Database, id: number) => db.prepare(REVELAR).bind(now(), id);

function notasDe(asistencia: Array<{ user_id: number; estado: string }>, notas: Nota[], vistas: boolean) {
  const esperan = asistencia.filter((a) => seEspera(a.estado)).map((a) => a.user_id), cuentan = notas.filter((n) => esperan.includes(n.user_id));
  return { esperan, cargaron: cuentan.map((n) => n.user_id), vistas,
    promedio: vistas && cuentan.length ? Math.round((10 * cuentan.reduce((a, n) => a + n.nota, 0)) / cuentan.length) / 10 : null,
    lista: vistas ? cuentan.map(({ user_id, nota, motivo }) => ({ user_id, nota, motivo })) : [] };
}
export async function verReunion(db: D1Database, r: Reunion, conduce: boolean) {
  const [asi, not, rol] = await db.batch([
    db.prepare('SELECT user_id, estado FROM eos_asistencia WHERE reunion_id = ?').bind(r.id),
    db.prepare('SELECT user_id, nota, motivo FROM eos_notas WHERE reunion_id = ?').bind(r.id),
    db.prepare('SELECT rol, user_id FROM eos_roles WHERE reunion_id = ?').bind(r.id),
  ]);
  const asistencia = asi.results as Array<{ user_id: number; estado: string }>;
  return { ...relojDe(r), auto: !!r.auto, sonido: !!r.sonido, resumen: r.resumen ? JSON.parse(r.resumen) : null, atraso: atrasoMin(r), parte: PARTES[r.paso], conduce, roles: comoReparto(rol.results as unknown as FilaRol[]),
    asistencia: Object.fromEntries(asistencia.map((a) => [a.user_id, a.estado])), notas: notasDe(asistencia, not.results as unknown as Nota[], !!r.notas_at) };
}
// Quien lidera el equipo, quien la empezó y a quienes les tocó dirigir, ser policía o tomar nota en esa reunión.
const conduceEsta = async (db: D1Database, e: Entrada, r: Reunion, ctx: Ctx) => e.manda || r.iniciada_por === ctx.user.id
  || manejaPorRol((await db.prepare('SELECT rol, user_id FROM eos_roles WHERE reunion_id = ?').bind(r.id).all<FilaRol>()).results, ctx.user.id);

eosReunionApi.get('/eos/equipos/:id', async (c) => {
  const ctx = c.get('ctx'), e = await entrarConRoles(c.env, ctx, Number(c.req.param('id'))), [todo, fijo] = await Promise.all([todoDe(c.env, ctx, e), c.req.query('fijo') === '0' ? undefined : fijoDe(c.env, ctx, e)]), r = todo.ultima_reunion as unknown as Reunion | null;
  const suya = r && { ...(await verReunion(c.env.DB, r, await conduceEsta(c.env.DB, e, r, ctx))), grabacion: (await verGrabaciones(c.env.DB, ctx, [r.id])).get(r.id) ?? null };
  return c.json({ ...todo, fijo, puede_grabar: puedeGrabar(c.env), ultima_reunion: undefined, reunion: suya && !suya.terminada_at ? suya : null, anterior: suya && suya.terminada_at ? suya : null });
});

// Las últimas reuniones: atraso, quiénes vinieron, cómo terminó y la nota.
eosReunionApi.get('/eos/equipos/:id/reuniones', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const filas = (await db.prepare('SELECT * FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NOT NULL ORDER BY inicio DESC LIMIT 26').bind(e.equipo.id).all<Reunion>()).results, ids = JSON.stringify(filas.map((f) => f.id));
  const [asi, not, asu, rol] = await db.batch([
    db.prepare('SELECT reunion_id, user_id, estado FROM eos_asistencia WHERE reunion_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare('SELECT reunion_id, user_id, nota, motivo FROM eos_notas WHERE reunion_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare('SELECT id, reunion_id, titulo, solucion FROM eos_asuntos WHERE resuelto_at IS NOT NULL AND reunion_id IN (SELECT value FROM json_each(?)) ORDER BY resuelto_at').bind(ids),
    db.prepare('SELECT reunion_id, rol, user_id FROM eos_roles WHERE reunion_id IN (SELECT value FROM json_each(?))').bind(ids),
  ]);
  const de = <T,>(l: unknown[], id: number) => (l as Array<{ reunion_id: number }>).filter((x) => x.reunion_id === id) as unknown as T[], grabadas = await verGrabaciones(db, ctx, filas.map((f) => f.id)), vin = await vinculosDe(db, ctx.user, (asu.results as Array<{ id: number }>).map((a) => ['asunto', a.id] as const));
  return c.json({ reuniones: filas.map((r) => {
    const a = de<{ user_id: number; estado: string }>(asi.results, r.id);
    return { id: r.id, fecha: r.fecha, prevista: r.prevista, inicio: r.inicio, terminada_at: r.terminada_at, atraso: atrasoMin(r), modo: r.modo, asistencia: Object.fromEntries(a.map((x) => [x.user_id, x.estado])), roles: comoReparto(de<FilaRol>(rol.results, r.id)),
      resumen: r.resumen ? JSON.parse(r.resumen) : null, cascada: r.cascada, resueltos: de<{ id: number; titulo: string; solucion: string | null }>(asu.results, r.id).map(({ id, titulo, solucion }) => ({ id, titulo, solucion, vinculos: vin.get(clave('asunto', id)) ?? [] })),
      grabacion: grabadas.get(r.id) ?? null, nota_clave: r.nota_clave, notas_at: r.notas_at, notas: notasDe(a, de<Nota>(not.results, r.id), !!r.notas_at) };
  }) });
});

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
// `estaban`: quien ya figura en la reunión se puede corregir aunque después haya salido del equipo.
function asistenciaDe(e: Entrada, v: unknown, estaban: number[] = []): Array<{ user_id: number; estado: string }> {
  const m = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return Object.entries(m).map(([k, estado]) => {
    if (!(ASISTENCIA as readonly string[]).includes(String(estado))) throw new HttpError(400, `Asistencia: ${ASISTENCIA.join(', ')}.`);
    const user_id = Number(k);
    if (!e.miembros.includes(user_id) && !estaban.includes(user_id)) throw new HttpError(400, 'Quien asiste tiene que participar del equipo.');
    return { user_id, estado: String(estado) };
  });
}
const PONER = 'INSERT INTO eos_asistencia (reunion_id, user_id, estado) VALUES (?, ?, ?) ON CONFLICT(reunion_id, user_id) DO UPDATE SET estado = excluded.estado';

// Empezar: la puede empezar cualquiera que participe, y desde ahí la conduce. `inicio` es a qué hora empezó (o empieza) de verdad:
// contra la prevista queda registrado el atraso. `fin`: «igual», a la hora de siempre; «corre», dura lo mismo y termina más tarde.
eosReunionApi.post('/eos/equipos/:id/reunion', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id'))), ahora = Date.now(), hoy = diaAr(ahora), eq = e.equipo;
  const abierta = await abiertaDe(db, eq.id);
  if (abierta && abierta.fecha === hoy) throw new HttpError(409, 'La reunión ya empezó.', { reunion_id: abierta.id });
  if (abierta) await terminar(c.env, ctx, abierta, {}, abierta.fin);   // quedó abierta de otro día: se cierra a la hora en que terminaba
  const prevista = diaSemana(hoy) === eq.dia ? instanteAr(hoy, eq.hora) : null;
  if (d.inicio && !HORA.test(String(d.inicio))) throw new HttpError(400, 'Hora de inicio: HH:MM.');
  const inicio = d.inicio ? instanteAr(hoy, String(d.inicio)) : ahora, dura = total(eq.minutos) * MIN;
  if (inicio < ahora - 3 * 60 * MIN || inicio > ahora + 3 * 60 * MIN) throw new HttpError(400, 'La hora de inicio tiene que ser de hoy, cerca de ahora.');
  const fin = prevista != null && d.fin !== 'corre' && prevista + dura > ahora ? prevista + dura : inicio + dura;
  const desde = Math.max(ahora, inicio), paso_fin = finDeParte({ fin: iso(fin), minutos: eq.minutos }, 0, desde);
  const vinieron = new Map(e.miembros.map((m) => [m, 'presente']));
  for (const a of asistenciaDe(e, d.asistencia)) vinieron.set(a.user_id, a.estado);
  // Los roles que se habían sorteado; los de quien faltó, entre los que vinieron.
  const tocaban = (await db.prepare('SELECT rol, user_id, a_mano FROM eos_roles WHERE equipo_id = ? AND reunion_id IS NULL').bind(eq.id).all<FilaRol>()).results;
  const { roles, manos } = await repartirEnSala(db, eq.id, null, tocaban, [...vinieron].filter(([, s]) => seEspera(s)).map(([u]) => u));
  const clave = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
  const id = await db.prepare(`INSERT INTO eos_reuniones (equipo_id, fecha, prevista, inicio, fin, minutos, modo, auto, sonido, paso, paso_desde, paso_fin, nota_clave, iniciada_por, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`)
    .bind(eq.id, hoy, prevista == null ? null : iso(prevista), iso(inicio), iso(fin), JSON.stringify(eq.minutos), d.modo === 'distancia' ? 'distancia' : 'aca', d.auto === false ? 0 : 1, d.sonido === false ? 0 : 1, iso(desde), iso(paso_fin), clave, ctx.user.id, now()).first<number>('id');
  if (!id) throw new HttpError(409, 'La reunión ya empezó.');
  const atraso = atrasoMin({ prevista: prevista == null ? null : iso(prevista), inicio: iso(inicio) });
  await guardar(db, ctx, eq.id, [...[...vinieron].map(([u, estado]) => db.prepare(PONER).bind(id, u, estado)), ...ponerRoles(db, eq.id, null, {}), ...ponerRoles(db, eq.id, id, roles, manos)], { que: 'empezar', cosa: 'reunion', cosa_id: id, detalle: atraso ? `${atraso} min tarde` : null });
  return c.json({ ok: true, id, nota_clave: clave, atraso, roles });
});

export async function laReunion(env: Env, ctx: Ctx, id: string, pide = true) {
  const r = await env.DB.prepare('SELECT * FROM eos_reuniones WHERE id = ?').bind(Number(id)).first<Reunion>();
  if (!r) throw new HttpError(404, 'No existe esa reunión.');
  const e = await entrar(env, ctx, r.equipo_id), conduce = await conduceEsta(env.DB, e, r, ctx);
  if (pide && !conduce) throw new HttpError(403, 'La maneja quien conduce la reunión.');
  return { r, e, conduce };
}
eosReunionApi.get('/eos/reuniones/:id', async (c) => {
  const ctx = c.get('ctx'), { r, conduce } = await laReunion(c.env, ctx, c.req.param('id'), false);
  return c.json({ ...await verReunion(c.env.DB, r, conduce), grabacion: (await verGrabaciones(c.env.DB, ctx, [r.id])).get(r.id) ?? null, ahora: now() });
});

// Manejarla: un pedido hace una sola cosa. `paso` va con `de`, la parte en la que estaba quien lo pide.
eosReunionApi.patch('/eos/reuniones/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { r } = await laReunion(c.env, ctx, c.req.param('id')), ahora = Date.now(), st: D1PreparedStatement[] = [];
  if (r.terminada_at) throw new HttpError(409, 'La reunión ya terminó.');
  const v = relojDe(r);
  let set: Cuerpo = {}, que = 'cambiar', detalle: string | null = null;
  if (hay(d, 'paso')) {
    const n = Number(d.paso), de = hay(d, 'de') ? Number(d.de) : r.paso;
    if (!Number.isInteger(n) || n < 0 || n > CIERRE) throw new HttpError(400, `Parte: de 0 a ${CIERRE}.`);
    // Pasar sola: solo a la siguiente, con el tiempo cumplido y sin pausa. Si no corresponde, no es un error: otra pantalla ya la pasó.
    const sola = d.sola === true;
    if (de !== r.paso || (sola && (!r.auto || r.pausada_at || n !== r.paso + 1 || ahora < Date.parse(r.paso_fin) - 1500))) return c.json({ ok: true, paso: r.paso, igual: true });
    const res = await db.prepare('UPDATE eos_reuniones SET paso = ?, paso_desde = ?, paso_fin = ?, pausada_at = NULL WHERE id = ? AND paso = ? AND terminada_at IS NULL')
      .bind(n, iso(ahora), iso(finDeParte(v, n, ahora)), r.id, r.paso).run();
    if (!res.meta.changes) return c.json({ ok: true, igual: true });
    if (n === CIERRE) st.push(revelar(db, r.id), cerrarGrabacion(db, r.id));
    // Asuntos arranca por el más votado.
    if (n === ASUNTOS && !r.asunto_id) st.push(db.prepare(`UPDATE eos_reuniones SET asunto_id = ${PRIMER_ASUNTO}, asunto_desde = ?2 WHERE id = ?3`).bind(r.equipo_id, iso(ahora), r.id));
    que = 'pasar'; detalle = PARTES[n];
  } else if (hay(d, 'pausa')) {
    if (!!d.pausa === !!r.pausada_at) return c.json({ ok: true, igual: true });
    set = d.pausa ? { pausada_at: iso(ahora) } : { pausada_at: null, paso_fin: iso(finAlSeguir(v, ahora)) };
    que = d.pausa ? 'pausar' : 'seguir';
  } else if (hay(d, 'mas')) {
    const m = Number(d.mas);
    if (!Number.isInteger(m) || m < 1 || m > 30) throw new HttpError(400, 'Sumar tiempo: de 1 a 30 minutos.');
    // En Asuntos y en el cierre no hay de dónde sacarlo: la reunión termina más tarde.
    set = { paso_fin: iso(Math.max(Date.parse(r.paso_fin), r.pausada_at ? Date.parse(r.pausada_at) : ahora) + m * MIN), ...(r.paso >= ASUNTOS ? { fin: iso(Date.parse(r.fin) + m * MIN) } : {}) };
    que = 'sumar tiempo'; detalle = `${m} min a ${PARTES[r.paso]}`;
  } else if (hay(d, 'asunto_id')) {
    const a = d.asunto_id ? Number(d.asunto_id) : null;
    if (a && !(await db.prepare('SELECT 1 FROM eos_asuntos WHERE id = ? AND equipo_id = ? AND archivado_at IS NULL AND resuelto_at IS NULL').bind(a, r.equipo_id).first())) throw new HttpError(400, 'Ese asunto no está pendiente.');
    set = { asunto_id: a, asunto_desde: a ? iso(ahora) : null }; que = 'tratar';
  } else if (hay(d, 'inicio')) {
    if (!HORA.test(String(d.inicio))) throw new HttpError(400, 'Hora de inicio: HH:MM.');
    const t = instanteAr(r.fecha, String(d.inicio));
    if (t > ahora) throw new HttpError(400, 'La reunión ya empezó: la hora de inicio no puede ser más tarde que ahora.');
    set = { inicio: iso(t) }; que = 'hora de inicio'; detalle = String(d.inicio);
  } else if (hay(d, 'auto')) { set = { auto: d.auto ? 1 : 0 }; que = d.auto ? 'avanzar sola' : 'avanzar a mano';
  } else if (hay(d, 'sonido')) { set = { sonido: d.sonido ? 1 : 0 }; que = d.sonido ? 'con sonido' : 'sin sonido';
  } else if (hay(d, 'modo')) { set = { modo: d.modo === 'distancia' ? 'distancia' : 'aca' };
  } else throw new HttpError(400, 'Decí qué hacer: paso, pausa, mas, asunto_id, inicio, auto, sonido o modo.');
  const k = Object.keys(set);
  if (k.length) st.unshift(db.prepare(`UPDATE eos_reuniones SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ? AND terminada_at IS NULL`).bind(...k.map((x) => set[x]), r.id));
  await guardar(db, ctx, r.equipo_id, st, { que, cosa: 'reunion', cosa_id: r.id, detalle });
  return c.json({ ok: true });
});

// La asistencia también se corrige después de terminar: quien se fue antes deja de trabar las notas.
eosReunionApi.put('/eos/reuniones/:id/asistencia', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { r, e } = await laReunion(c.env, ctx, c.req.param('id'));
  if (r.notas_at) throw new HttpError(409, 'Ya se vieron las notas: la asistencia de esta reunión quedó cerrada.');
  const habia = (await db.prepare('SELECT user_id, estado FROM eos_asistencia WHERE reunion_id = ?').bind(r.id).all<{ user_id: number; estado: string }>()).results;
  const quienes = asistenciaDe(e, d.asistencia ?? { [String(d.user_id)]: d.estado }, habia.map((x) => x.user_id));
  if (!quienes.length) throw new HttpError(400, 'Decí de quién.');
  // Si se fue alguien con un rol, lo toma otro de los que están. En el cierre ya no hace falta.
  const van = new Map([...habia, ...quienes].map((x) => [x.user_id, x.estado]));
  const s = r.terminada_at || r.paso === CIERRE ? null : await repartirEnSala(db, r.equipo_id, r.id, e.roles, [...van].filter(([, x]) => seEspera(x)).map(([u]) => u));
  await guardar(db, ctx, r.equipo_id, [...quienes.map((q) => db.prepare(PONER).bind(r.id, q.user_id, q.estado)), ...(s?.pasan.length ? ponerRoles(db, r.equipo_id, r.id, s.roles, s.manos) : []), revelar(db, r.id)], { que: 'asistencia', cosa: 'reunion', cosa_id: r.id, detalle: JSON.stringify(quienes) });
  return c.json({ ok: true, pasan: (s?.pasan ?? []).map((rol) => ({ rol, user_id: s!.roles[rol] })) });
});

async function terminar(env: Env, ctx: Ctx, r: Reunion, d: Cuerpo, cuando = now()) {
  const db = env.DB, e = await entrar(env, ctx, r.equipo_id), hoy = r.fecha;
  const cascada = typeof d.cascada === 'string' && d.cascada.trim() ? texto(d.cascada, 'lo que baja a los equipos', 1000) : null;
  const cerca = (await db.prepare('SELECT id FROM eos_equipos WHERE activo = 1 AND (padre_id = ? OR id = ?)').bind(r.equipo_id, e.equipo.padre_id ?? 0).all<{ id: number }>()).results.map((x) => x.id);
  const van = cascada ? [...new Set((Array.isArray(d.equipos) ? d.equipos : []).map(Number))] : [];
  if (van.some((x) => !cerca.includes(x))) throw new HttpError(400, 'La cascada baja o sube a los equipos que están pegados a este.');
  // Cómo terminó, para el historial y el informe del trimestre.
  const t = await todoDe(env, ctx, e), con = t.numeros.filter((n) => n.valores[0] != null && n.meta != null);
  const vencian = (t.todos as Array<{ vence: string; hecho_at: string | null; reunion_id: number | null }>).filter((x) => (x.vence <= hoy || x.hecho_at) && x.reunion_id !== r.id);   // los hechos antes de tiempo también cuentan
  const resumen = { numeros: [con.filter((n) => (n.regla === 'max' ? n.valores[0]! <= n.meta! : n.valores[0]! >= n.meta!)).length, con.length], todos: [vencian.filter((x) => x.hecho_at).length, vencian.length],
    resueltos: (t.asuntos as unknown as Array<{ reunion_id: number | null; resuelto_at: string | null }>).filter((a) => a.resuelto_at && a.reunion_id === r.id).length };
  await guardar(db, ctx, r.equipo_id, [
    db.prepare('UPDATE eos_reuniones SET terminada_at = ?, pausada_at = NULL, cascada = ?, resumen = ? WHERE id = ? AND terminada_at IS NULL').bind(cuando, cascada, JSON.stringify(resumen), r.id),
    // Lo hecho y lo contado se guarda con esta reunión; los votos empiezan de cero la próxima.
    db.prepare('UPDATE eos_todos SET archivado_at = ? WHERE equipo_id = ? AND archivado_at IS NULL AND hecho_at IS NOT NULL').bind(cuando, r.equipo_id),
    db.prepare('UPDATE eos_asuntos SET archivado_at = ? WHERE equipo_id = ? AND archivado_at IS NULL AND resuelto_at IS NOT NULL').bind(cuando, r.equipo_id),
    db.prepare('UPDATE eos_titulares SET archivado_at = ?, reunion_id = ? WHERE equipo_id = ? AND archivado_at IS NULL').bind(cuando, r.id, r.equipo_id),
    db.prepare('DELETE FROM eos_votos WHERE asunto_id IN (SELECT id FROM eos_asuntos WHERE equipo_id = ? AND archivado_at IS NULL)').bind(r.equipo_id),
    db.prepare('UPDATE eos_asuntos SET votos_sala = 0 WHERE equipo_id = ? AND votos_sala != 0').bind(r.equipo_id),
    ...van.flatMap((x) => [db.prepare("INSERT INTO eos_titulares (equipo_id, tipo, texto, de_id, de_equipo, created_at) VALUES (?, 'cascada', ?, ?, ?, ?)").bind(x, cascada, ctx.user.id, r.equipo_id, now()),
      db.prepare('UPDATE eos_equipos SET version = version + 1 WHERE id = ?').bind(x)]),
    revelar(db, r.id), cerrarGrabacion(db, r.id), ...await sortearProxima(db, r.equipo_id, e.miembros),
  ], { que: 'terminar', cosa: 'reunion', cosa_id: r.id });
}
eosReunionApi.post('/eos/reuniones/:id/terminar', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { r } = await laReunion(c.env, ctx, c.req.param('id'));
  if (r.terminada_at) throw new HttpError(409, 'La reunión ya terminó.');
  await terminar(c.env, ctx, r, d);
  return c.json({ ok: true });
});
// Empezada por error: se saca del todo. Lo que se cargó mientras tanto (asuntos, to-dos) queda.
eosReunionApi.delete('/eos/reuniones/:id', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB, { r } = await laReunion(c.env, ctx, c.req.param('id'));
  if (r.terminada_at) throw new HttpError(409, 'Esa reunión ya terminó: queda en el historial.');
  await olvidar(c.env, r.id);
  await guardar(db, ctx, r.equipo_id, [
    db.prepare('UPDATE eos_todos SET reunion_id = NULL WHERE reunion_id = ?').bind(r.id), db.prepare('UPDATE eos_asuntos SET reunion_id = NULL WHERE reunion_id = ?').bind(r.id),
    db.prepare('DELETE FROM eos_asistencia WHERE reunion_id = ?').bind(r.id), db.prepare('DELETE FROM eos_notas WHERE reunion_id = ?').bind(r.id), db.prepare('DELETE FROM eos_reuniones WHERE id = ? AND terminada_at IS NULL').bind(r.id),
    // Los roles vuelven a ser los de la próxima.
    ...ponerRoles(db, r.equipo_id, null, {}), db.prepare('UPDATE eos_roles SET reunion_id = NULL WHERE reunion_id = ?').bind(r.id),
  ], { que: 'cancelar', cosa: 'reunion', cosa_id: r.id });
  return c.json({ ok: true });
});

// ---------- Los cuatro roles ----------

const abiertaDe = (db: D1Database, equipoId: number) => db.prepare('SELECT * FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NULL').bind(equipoId).first<Reunion>();
// Quién tiene cada rol, y quién hizo qué hasta ahora.
eosReunionApi.get('/eos/equipos/:id/roles', async (c) => {
  const db = c.env.DB, e = await entrarConRoles(c.env, c.get('ctx'), Number(c.req.param('id'))), abierta = await abiertaDe(db, e.equipo.id), antes = await repartosDeAntes(db, e.equipo.id, abierta?.id ?? null);
  return c.json({ de: abierta ? 'la reunión en curso' : 'la próxima reunión', roles: e.roles.map((f) => ({ ...f, a_mano: !!f.a_mano, nombre: NOMBRE_ROL[f.rol], que_hace: QUE_HACE[f.rol] })),
    veces: Object.fromEntries(e.miembros.map((id) => [id, Object.fromEntries(ROLES.map((r) => [r, antes.filter((a) => a.roles[r] === id).length]))])), ultimas: antes.slice(0, 8) });
});
// Cambiar uno a mano (`user_id`) o sortearlo de nuevo (`sortear`). Los de la próxima, quien lidera; los de hoy, quien conduce.
eosReunionApi.put('/eos/equipos/:id/roles', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrarConRoles(c.env, ctx, Number(c.req.param('id'))), r = await abiertaDe(db, e.equipo.id), rol = String(d.rol) as Rol;
  if (!(r ? await conduceEsta(db, e, r, ctx) : e.manda)) throw new HttpError(403, r ? 'Los roles los cambia quien conduce la reunión.' : 'Los roles de la próxima reunión los cambia quien lidera el equipo.');
  if (!ROLES.includes(rol)) throw new HttpError(400, `Rol: ${ROLES.join(', ')}.`);
  const gente = r ? (await db.prepare('SELECT user_id, estado FROM eos_asistencia WHERE reunion_id = ?').bind(r.id).all<{ user_id: number; estado: string }>()).results.filter((a) => seEspera(a.estado)).map((a) => a.user_id) : e.miembros;
  const eran = comoReparto(e.roles), a = Number(d.user_id);
  if (!d.sortear && !gente.includes(a)) throw new HttpError(400, r ? 'Esa persona no está en la reunión.' : 'Esa persona no participa del equipo.');
  const van = d.sortear ? await sortearOtra(db, e.equipo.id, r?.id ?? null, eran, rol, gente) : darRol(eran, rol, a, gente);
  if (!van) throw new HttpError(409, 'No hay nadie más para sortear.');
  const pasan = ROLES.filter((x) => van[x] !== eran[x]);
  await guardar(db, ctx, e.equipo.id, ponerRoles(db, e.equipo.id, r?.id ?? null, van, [...aMano(e.roles).filter((x) => !pasan.includes(x)), ...(d.sortear ? [] : [rol])]),
    { que: d.sortear ? 'sortear' : 'cambiar', cosa: 'rol', cosa_id: van[rol]!, detalle: pasan.map((x) => `${NOMBRE_ROL[x]}: ${van[x]}`).join(', ') || null });
  return c.json({ ok: true, roles: van, pasan: pasan.map((x) => ({ rol: x, user_id: van[x] })) });
});

// ---------- La nota, desde el link ----------

async function porClave(env: Env, ctx: Ctx, clave: string) {
  const r = await env.DB.prepare('SELECT * FROM eos_reuniones WHERE nota_clave = ?').bind(clave).first<Reunion>();
  const e = r && await entrar(env, ctx, r.equipo_id).catch(() => null);
  if (!r || !e) throw new HttpError(404, r ? 'Este link es de una reunión en la que no participás.' : NO_ESTA.replace('ese equipo de EOS', 'esa reunión'));
  const estado = (await env.DB.prepare('SELECT estado FROM eos_asistencia WHERE reunion_id = ? AND user_id = ?').bind(r.id, ctx.user.id).first<string>('estado')) ?? 'ausente';
  return { r, e, estado };
}
eosReunionApi.get('/eos/nota/:clave', async (c) => {
  const ctx = c.get('ctx'), { r, e, estado } = await porClave(c.env, ctx, c.req.param('clave')), v = await verReunion(c.env.DB, r, false);
  const mia = await c.env.DB.prepare('SELECT nota, motivo FROM eos_notas WHERE reunion_id = ? AND user_id = ?').bind(r.id, ctx.user.id).first<{ nota: number; motivo: string | null }>();
  return c.json({ equipo: e.equipo.nombre, equipo_id: e.equipo.id, fecha: r.fecha, asistencia: estado, puede: seEspera(estado) && !r.notas_at, mia, notas: v.notas });
});
eosReunionApi.post('/eos/nota/:clave', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { r, estado } = await porClave(c.env, ctx, c.req.param('clave')), n = Number(d.nota);
  if (r.notas_at) throw new HttpError(409, 'Ya cargaron todos y se vieron las notas: no se cambian más.');
  if (!seEspera(estado)) throw new HttpError(403, 'La nota la ponen quienes estuvieron. Si estuviste, pedile a quien condujo la reunión que corrija tu asistencia.');
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new HttpError(400, 'La nota va del 1 al 10, sin decimales.');
  const motivo = typeof d.motivo === 'string' ? d.motivo.trim() : '';
  if (n < 10 && motivo.length < 3) throw new HttpError(400, 'Contá por qué no fue un 10.');
  if (motivo.length > 500) throw new HttpError(400, 'El motivo, hasta 500 letras.');
  // En el historial queda que la cargó, no cuánto puso: se ve antes de que carguen todos.
  await guardar(db, ctx, r.equipo_id, [
    db.prepare(`INSERT INTO eos_notas (reunion_id, user_id, nota, motivo, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM eos_reuniones WHERE id = ?1 AND notas_at IS NULL)
      ON CONFLICT(reunion_id, user_id) DO UPDATE SET nota = excluded.nota, motivo = excluded.motivo, at = excluded.at`).bind(r.id, ctx.user.id, n, n < 10 ? motivo : null, now()),
    revelar(db, r.id)], { que: 'nota', cosa: 'reunion', cosa_id: r.id });
  const v = await verReunion(db, (await db.prepare('SELECT * FROM eos_reuniones WHERE id = ?').bind(r.id).first<Reunion>())!, false);
  return c.json({ ok: true, notas: v.notas });
});
