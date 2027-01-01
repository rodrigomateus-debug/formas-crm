import { Hono } from 'hono';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { esSuperadmin } from './auth';
import { esDeposito } from './alcance';
import { ABIERTA, guardar, PUEDE, type Cambio } from './eosCambios';
import { completarAutomaticos, conUnidad, FUENTES } from './eosNumeros';
import { completarProxima, manejaPorRol, ROLES_DE_AHORA, type FilaRol } from './eosRoles';
import { espejar, moverVence, soltar, TAREA_VIVA } from './eosTareas';
import { clave, copiar, leerNuevos, poner, vinculosDe } from './eosVinculos';
import { UNIDADES } from './records';
import type { CosaEos } from '../eosLinks';
import { DIAS_TODO, diaAr, estadoRoca, lunesDe, MAX_NUMEROS, MINUTOS, SEMANAS, semanasCerradas, sumarDias, total } from '../eosReglas';

// EOS dentro del Hub (pedido de Dirección, 31/12/2026; docs/EOS.md): cada equipo con su tablero, sus rocas, sus asuntos y su reunión semanal.
//
// Quién lo ve: SOLO quien participa de ese equipo (eos_miembros). Los demás no, ni los administradores, ni con el link, ni desde el
// conector, ni con «Ver como» (quien mira tiene que participar también). Está todo en `entrar`: ninguna ruta lee nada de un equipo
// sin pasar por ahí. Las rocas de la empresa son del equipo de Dirección (el que no depende de ninguno) y las ve solo quien está en él.
//
// Quién cambia qué:
//   - Crear, cerrar, cambiar el líder y de quién depende un equipo: los superadmins (también si no participan, y en ese caso ven
//     solo cómo está armado). Lo demás del armado (nombre, gente, día, minutos), también su líder.
//   - Números y rocas de la empresa: el líder. Cada uno carga sus números y maneja sus rocas.
//   - Asuntos, to-dos, uno a uno y titulares: cualquiera que participe.
//   - Los números que carga el Hub solo muestran resultados de la empresa: los elige un administrador o alguien de Dirección.
// Depósito y «Solo mira» no participan.

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const eosEquiposApi = new Hono<App>();
export { guardar };

export interface Equipo {
  id: number; nombre: string; lider_id: number; padre_id: number | null; dia: number; hora: string; minutos: number[];
  meet_url: string | null; pregunta: string | null; activo: number; version: number;
}
type FilaEquipo = Omit<Equipo, 'minutos'> & { minutos: string };
// `roles`: los de la reunión abierta o, si no hay, los de la próxima.
export interface Entrada { equipo: Equipo; miembros: number[]; manda: boolean; conduce: boolean; roles: FilaRol[] }

export const puedeParticipar = (u: User) => !!u.active && !u.deleted_at && u.role !== 'viewer' && !esDeposito(u);
export const NO_ESTA = 'No existe ese equipo de EOS o no participás.';
const CAMPOS = 'id, nombre, lider_id, padre_id, dia, hora, minutos, meet_url, pregunta, activo, version';
const leerEquipo = (f: FilaEquipo): Equipo => ({ ...f, minutos: JSON.parse(f.minutos) });

// La única puerta. `manda`: su líder o un superadmin que participa. `conduce`: además, a quienes les tocó dirigir,
// ser policía o tomar nota en la reunión abierta o en la próxima.
export async function entrar(env: Env, ctx: Ctx, equipoId: number): Promise<Entrada> {
  const fila = Number.isInteger(equipoId) ? await env.DB.prepare(`SELECT ${CAMPOS} FROM eos_equipos WHERE id = ? AND activo = 1`).bind(equipoId).first<FilaEquipo>() : null;
  if (!fila) throw new HttpError(404, NO_ESTA);
  const [mi, ro] = await env.DB.batch([env.DB.prepare(`SELECT m.user_id FROM eos_miembros m JOIN users u ON u.id = m.user_id AND ${PUEDE} WHERE m.equipo_id = ? ORDER BY u.name`).bind(equipoId), env.DB.prepare(ROLES_DE_AHORA).bind(equipoId)]);
  const miembros = (mi.results as Array<{ user_id: number }>).map((m) => m.user_id), roles = ro.results as unknown as FilaRol[];
  const esta = (u: User) => puedeParticipar(u) && miembros.includes(u.id);
  if (!esta(ctx.user) || (ctx.realUser && !esta(ctx.realUser))) throw new HttpError(404, NO_ESTA);
  const equipo = leerEquipo(fila), yo = ctx.user.id;
  const manda = equipo.lider_id === yo || esSuperadmin(env, ctx.user);
  return { equipo, miembros, roles, manda, conduce: manda || manejaPorRol(roles, yo) };
}
// Lo mismo, con los roles de la próxima reunión ya sorteados. Con «Ver como» no se guarda nada.
export async function entrarConRoles(env: Env, ctx: Ctx, equipoId: number): Promise<Entrada> {
  const e = await entrar(env, ctx, equipoId);
  if (ctx.realUser || await env.DB.prepare('SELECT 1 FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NULL').bind(equipoId).first()) return e;
  const roles = await completarProxima(env.DB, equipoId, e.miembros, e.roles);
  return { ...e, roles, conduce: e.manda || manejaPorRol(roles, ctx.user.id) };
}
// En cuántos equipos participa, para el menú (/meta). Con «Ver como», los que tiene en común con quien mira.
export const EN_CUANTOS_SQL = `(SELECT COUNT(*) FROM eos_miembros m JOIN eos_equipos e ON e.id = m.equipo_id AND e.activo = 1 WHERE m.user_id = ?1
  AND EXISTS (SELECT 1 FROM eos_miembros o WHERE o.equipo_id = m.equipo_id AND o.user_id = ?2))`;
// Los equipos en los que participa. Con «Ver como», los que tiene en común con quien mira.
export async function misEquipos(env: Env, ctx: Ctx) {
  if (!puedeParticipar(ctx.user)) return [];
  return (await env.DB.prepare(`SELECT e.id FROM eos_equipos e JOIN eos_miembros m ON m.equipo_id = e.id AND m.user_id = ?1
    WHERE e.activo = 1 AND EXISTS (SELECT 1 FROM eos_miembros o WHERE o.equipo_id = e.id AND o.user_id = ?2) ORDER BY e.padre_id IS NOT NULL, e.nombre`)
    .bind(ctx.user.id, (ctx.realUser ?? ctx.user).id).all<{ id: number }>()).results.map((e) => e.id);
}
export const eosEnMenu = (env: Env, ctx: Ctx, cuantos: number, logo: number | null) => ({
  participa: puedeParticipar(ctx.user) && cuantos > 0, configura: esSuperadmin(env, ctx.user), logo,
});

// ---------- Guardar ----------

export const texto = (v: unknown, nombre: string, max = 300) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw new HttpError(400, `Falta ${nombre}.`);
  if (t.length > max) throw new HttpError(400, `${nombre[0].toUpperCase()}${nombre.slice(1)}: hasta ${max} letras.`);
  return t;
};
export const opcional = (v: unknown, nombre: string, max = 2000) => (v == null || (typeof v === 'string' && !v.trim()) ? null : texto(v, nombre, max));
export const fecha = (v: unknown, nombre: string) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T12:00:00Z`)) || new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) !== v) throw new HttpError(400, `${nombre}: una fecha AAAA-MM-DD.`);
  return v;
};
export const numero = (v: unknown, nombre: string) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${nombre}: un número.`);
  return n;
};
export const deEllos = (e: Entrada, v: unknown, nombre: string) => {
  if (v == null || v === '') return null;
  if (!e.miembros.includes(Number(v))) throw new HttpError(400, `${nombre} tiene que participar del equipo.`);
  return Number(v);
};
const soloManda = (e: Entrada, que: string) => { if (!e.manda) throw new HttpError(403, `${que} lo hace quien lidera el equipo.`); };
export type Cuerpo = Record<string, unknown>;
export const cuerpo = async (c: { req: { json(): Promise<unknown> } }) => (await c.req.json().catch(() => ({})) ?? {}) as Cuerpo;
export const hay = (d: Cuerpo, k: string) => Object.prototype.hasOwnProperty.call(d, k);

// Lo que se vincula al crear algo (eosVinculos.ts).
const nuevosDe = (c: { env: Env; get(k: 'ctx'): Ctx; req: { url: string } }, d: Cuerpo) => leerNuevos(c.env, c.get('ctx'), d.vinculos, new URL(c.req.url).origin);

// Una fila de un equipo en el que participa. `tabla` sale siempre de este archivo, nunca del pedido.
export async function filaDe<T extends { equipo_id: number }>(env: Env, ctx: Ctx, tabla: string, id: string, que: string): Promise<{ fila: T; e: Entrada }> {
  const fila = await env.DB.prepare(`SELECT * FROM ${tabla} WHERE id = ?`).bind(Number(id)).first<T>();
  if (!fila) throw new HttpError(404, `No existe ${que}.`);
  return { fila, e: await entrar(env, ctx, fila.equipo_id) };
}
export async function cambiarFila(env: Env, ctx: Ctx, tabla: string, id: number, equipoId: number, set: Cuerpo, cambio: Omit<Cambio, 'cosa_id'>, antes: D1PreparedStatement[] = [], despues: D1PreparedStatement[] = []) {
  const k = Object.keys(set);
  if (!k.length && !antes.length) throw new HttpError(400, 'No hay nada para cambiar.');
  await guardar(env.DB, ctx, equipoId, [...antes, ...(k.length ? [env.DB.prepare(`UPDATE ${tabla} SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).bind(...k.map((x) => set[x]), id)] : []), ...despues], { ...cambio, cosa_id: id });
  return { ok: true, id };
}

// ---------- Los equipos ----------

eosEquiposApi.get('/eos', async (c) => {
  const ctx = c.get('ctx');
  const { results } = await c.env.DB.prepare(`SELECT e.id, e.nombre, e.lider_id, e.dia, e.hora, (SELECT r.id FROM eos_reuniones r WHERE r.equipo_id = e.id AND r.terminada_at IS NULL) AS reunion_id
    FROM eos_equipos e JOIN eos_miembros m ON m.equipo_id = e.id AND m.user_id = ?1
    WHERE e.activo = 1 AND EXISTS (SELECT 1 FROM eos_miembros o WHERE o.equipo_id = e.id AND o.user_id = ?2) ORDER BY e.padre_id IS NOT NULL, e.nombre`)
    .bind(ctx.user.id, (ctx.realUser ?? ctx.user).id).all();
  return c.json({ equipos: puedeParticipar(ctx.user) ? results : [], configura: esSuperadmin(c.env, ctx.user) });
});

// Cómo están armados todos, para Configuración: nombres, gente y horario. Nada de lo que se carga adentro.
eosEquiposApi.get('/eos/config', async (c) => {
  const ctx = c.get('ctx');
  if (!esSuperadmin(c.env, ctx.user)) throw new HttpError(403, 'Los equipos de EOS los arma quien dirige la empresa.');
  const [eq, mi, logo] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT ${CAMPOS} FROM eos_equipos ORDER BY activo DESC, padre_id IS NOT NULL, nombre`),
    c.env.DB.prepare('SELECT m.equipo_id, m.user_id FROM eos_miembros m JOIN users u ON u.id = m.user_id ORDER BY u.name'),
    c.env.DB.prepare("SELECT json_extract(value, '$.v') AS v FROM settings WHERE key = 'eos_logo'"),
  ]);
  const de = (id: number) => (mi.results as Array<{ equipo_id: number; user_id: number }>).filter((m) => m.equipo_id === id).map((m) => m.user_id);
  return c.json({ equipos: (eq.results as FilaEquipo[]).map((e) => ({ ...leerEquipo(e), miembros: de(e.id) })), logo: (logo.results[0] as { v: number } | undefined)?.v ?? null });
});

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
async function gente(env: Env, v: unknown): Promise<number[]> {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(Number))];
  if (!ids.length || ids.some((x) => !Number.isInteger(x))) throw new HttpError(400, 'Elegí quiénes participan.');
  const us = (await env.DB.prepare('SELECT * FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<User>()).results;
  const no = ids.filter((id) => { const u = us.find((x) => x.id === id); return !u || !puedeParticipar(u); });
  if (no.length) throw new HttpError(400, `No puede participar de EOS: ${no.map((id) => us.find((x) => x.id === id)?.name ?? `el usuario ${id}`).join(', ')} (inactivo, «Solo mira» o Depósito).`);
  return ids;
}
// Lo que vale para crear y para cambiar.
function datosEquipo(d: Cuerpo) {
  const set: Cuerpo = {};
  if (hay(d, 'nombre')) set.nombre = texto(d.nombre, 'el nombre', 60);
  if (hay(d, 'dia')) { if (!(Number(d.dia) >= 1 && Number(d.dia) <= 7) || !Number.isInteger(Number(d.dia))) throw new HttpError(400, 'Día: de 1 (lunes) a 7 (domingo).'); set.dia = Number(d.dia); }
  if (hay(d, 'hora')) { if (!HORA.test(String(d.hora))) throw new HttpError(400, 'Hora: HH:MM, por ejemplo 09:30.'); set.hora = d.hora; }
  if (hay(d, 'minutos')) {
    const m = Array.isArray(d.minutos) ? d.minutos.map(Number) : [];
    if (m.length !== MINUTOS.length || m.some((x) => !Number.isInteger(x) || x < 1 || x > 180) || total(m) > 240) throw new HttpError(400, `Minutos: ${MINUTOS.length} partes de 1 minuto o más, hasta 4 horas en total.`);
    set.minutos = JSON.stringify(m);
  }
  if (hay(d, 'meet_url')) {
    const u = opcional(d.meet_url, 'el link del Meet', 300);
    if (u && !/^https:\/\/[^\s"'<>]+$/.test(u)) throw new HttpError(400, 'Link del Meet: tiene que empezar con https://');
    set.meet_url = u;
  }
  // La pregunta de la semana, que cada uno contesta desde su Inicio si quiere (eosMio.ts). Vacía: no hay.
  if (hay(d, 'pregunta')) set.pregunta = opcional(d.pregunta, 'la pregunta de la semana', 120);
  return set;
}
async function padre(env: Env, v: unknown, yo?: number) {
  if (v == null || v === '') return null;
  // Sin vueltas: el de arriba no puede depender, ni de lejos, de este.
  let p = Number(v);
  for (let i = 0; i < 20; i++) {
    if (p === yo) throw new HttpError(400, 'Un equipo no puede depender de sí mismo ni de uno que depende de él.');
    const f = await env.DB.prepare('SELECT padre_id FROM eos_equipos WHERE id = ? AND activo = 1').bind(p).first<{ padre_id: number | null }>();
    if (!f) throw new HttpError(400, 'No existe el equipo del que depende.');
    if (f.padre_id == null) return Number(v);
    p = f.padre_id;
  }
  throw new HttpError(400, 'Hay demasiados equipos uno arriba del otro.');
}

eosEquiposApi.post('/eos/equipos', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, at = now();
  if (!esSuperadmin(c.env, ctx.user)) throw new HttpError(403, 'Los equipos de EOS los arma quien dirige la empresa.');
  const lider = Number(d.lider_id);
  if (!lider) throw new HttpError(400, 'Elegí quién lidera el equipo.');
  const ids = await gente(c.env, [...(Array.isArray(d.miembros) ? d.miembros : []), lider]);
  const set = { nombre: texto(d.nombre, 'el nombre', 60), ...datosEquipo(d), lider_id: lider, padre_id: await padre(c.env, d.padre_id), created_by: ctx.user.id, created_at: at, updated_at: at } as Cuerpo;
  const k = Object.keys(set);
  const id = (await db.prepare(`INSERT INTO eos_equipos (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')}) RETURNING id`).bind(...k.map((x) => set[x])).first<number>('id'))!;
  await guardar(db, ctx, id, [db.prepare('INSERT INTO eos_miembros (equipo_id, user_id, created_at) SELECT ?, value, ? FROM json_each(?)').bind(id, at, JSON.stringify(ids))], { que: 'crear', cosa: 'equipo', cosa_id: id, detalle: String(set.nombre) });
  return c.json({ ok: true, id });
});

eosEquiposApi.patch('/eos/equipos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, id = Number(c.req.param('id')), at = now();
  const jefe = esSuperadmin(c.env, ctx.user);
  if (!jefe) soloManda(await entrar(c.env, ctx, id), 'El armado del equipo');
  const fila = await db.prepare(`SELECT ${CAMPOS} FROM eos_equipos WHERE id = ?`).bind(id).first<FilaEquipo>();
  if (!fila) throw new HttpError(404, NO_ESTA);
  if (!jefe && ['lider_id', 'padre_id', 'activo'].some((k) => hay(d, k))) throw new HttpError(403, 'Cambiar el líder, de quién depende o cerrar el equipo lo hace quien dirige la empresa.');
  const estaban = (await db.prepare('SELECT user_id FROM eos_miembros WHERE equipo_id = ?').bind(id).all<{ user_id: number }>()).results.map((m) => m.user_id);
  const lider = hay(d, 'lider_id') ? Number(d.lider_id) : fila.lider_id;
  let quedan = estaban;
  if (hay(d, 'miembros') || hay(d, 'lider_id')) {
    // A quien ya estaba no se lo vuelve a controlar: si quedó inactivo, se lo puede dejar o sacar.
    const pedidos = [...new Set([...(hay(d, 'miembros') ? (Array.isArray(d.miembros) ? d.miembros : []).map(Number) : estaban), lider])], nuevos = pedidos.filter((x) => !estaban.includes(x));
    if (nuevos.length) await gente(c.env, nuevos);
    quedan = pedidos;
  }
  const set = datosEquipo(d);
  if (hay(d, 'lider_id')) set.lider_id = lider;
  if (hay(d, 'padre_id')) set.padre_id = await padre(c.env, d.padre_id, id);
  if (hay(d, 'activo')) set.activo = d.activo ? 1 : 0;
  const salen = estaban.filter((x) => !quedan.includes(x)), entran = quedan.filter((x) => !estaban.includes(x));
  const st: D1PreparedStatement[] = [];
  if (salen.length) {
    const s = JSON.stringify(salen);
    // Lo que tenían a cargo queda sin responsable, para reasignarlo; lo que ya pasó no se toca.
    st.push(...soltar(db, 'todo', 'equipo_id = ? AND archivado_at IS NULL AND hecho_at IS NULL AND duenio_id IN (SELECT value FROM json_each(?))', id, s),
      ...soltar(db, 'hito', "hecho_at IS NULL AND roca_id IN (SELECT id FROM eos_rocas WHERE equipo_id = ? AND estado = 'abierta' AND duenio_id IN (SELECT value FROM json_each(?)))", id, s),
      db.prepare('DELETE FROM eos_miembros WHERE equipo_id = ? AND user_id IN (SELECT value FROM json_each(?))').bind(id, s),
      db.prepare('UPDATE eos_numeros SET duenio_id = NULL WHERE equipo_id = ? AND archivado_at IS NULL AND duenio_id IN (SELECT value FROM json_each(?))').bind(id, s),
      db.prepare("UPDATE eos_rocas SET duenio_id = NULL WHERE equipo_id = ? AND estado = 'abierta' AND duenio_id IN (SELECT value FROM json_each(?))").bind(id, s),
      db.prepare('UPDATE eos_todos SET duenio_id = NULL WHERE equipo_id = ? AND archivado_at IS NULL AND hecho_at IS NULL AND duenio_id IN (SELECT value FROM json_each(?))').bind(id, s),
      db.prepare('UPDATE eos_procesos SET duenio_id = NULL WHERE equipo_id = ? AND archivado_at IS NULL AND duenio_id IN (SELECT value FROM json_each(?))').bind(id, s));
  }
  if (entran.length) st.push(db.prepare('INSERT OR IGNORE INTO eos_miembros (equipo_id, user_id, created_at) SELECT ?, value, ? FROM json_each(?)').bind(id, at, JSON.stringify(entran)));
  return c.json(await cambiarFila(c.env, ctx, 'eos_equipos', id, id, set, { que: 'cambiar', cosa: 'equipo', detalle: Object.keys(d).join(', ') }, st));
});

// El logo de EOS, que carga quien arma los equipos: se usa como silueta de un solo color, así que va en PNG con fondo transparente
// o en SVG. No está en el repo, que es público. Sin logo, el menú dice «EOS».
eosEquiposApi.get('/eos/logo', async (c) => {
  const v = JSON.parse(await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'eos_logo'").first<string>('value') ?? 'null') as { data: string } | null;
  const m = /^data:(image\/(?:png|svg\+xml|webp));base64,(.+)$/.exec(v?.data ?? '');
  if (!m) throw new HttpError(404, 'Falta cargar el logo de EOS.');
  return new Response(Uint8Array.from(atob(m[2]), (x) => x.charCodeAt(0)), { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=604800', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' } });
});
eosEquiposApi.put('/eos/logo', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c);
  if (!esSuperadmin(c.env, ctx.user)) throw new HttpError(403, 'El logo lo cambia quien dirige la empresa.');
  if (!d.data) { await c.env.DB.prepare("DELETE FROM settings WHERE key = 'eos_logo'").run(); return c.json({ ok: true, logo: null }); }
  if (typeof d.data !== 'string' || !/^data:image\/(png|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(d.data)) throw new HttpError(400, 'El logo va en PNG, WebP o SVG.');
  if (d.data.length > 150_000) throw new HttpError(400, 'El logo pesa mucho: hasta 100 KB.');
  const v = Date.now();
  await c.env.DB.prepare("INSERT INTO settings (key, value) VALUES ('eos_logo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ v, data: d.data })).run();
  return c.json({ ok: true, logo: v });
});

// ---------- Todo lo de un equipo ----------

// Lo que preguntan las pantallas abiertas cada pocos segundos: si la versión no cambió, no se lee nada más.
eosEquiposApi.get('/eos/equipos/:id/pulso', async (c) => {
  const ctx = c.get('ctx'), id = Number(c.req.param('id'));
  const v = puedeParticipar(ctx.user) && Number.isInteger(id) ? await c.env.DB.prepare(`SELECT e.version, (SELECT g.ultimo_at FROM eos_grabaciones g JOIN eos_reuniones r ON r.id = g.reunion_id WHERE r.equipo_id = e.id AND r.terminada_at IS NULL) AS graba_at FROM eos_equipos e JOIN eos_miembros m ON m.equipo_id = e.id AND m.user_id = ?2
    WHERE e.id = ?1 AND e.activo = 1 AND EXISTS (SELECT 1 FROM eos_miembros o WHERE o.equipo_id = e.id AND o.user_id = ?3)`).bind(id, ctx.user.id, (ctx.realUser ?? ctx.user).id).first<{ version: number; graba_at: string | null }>() : null;
  if (!v) throw new HttpError(404, NO_ESTA);
  return c.json({ ...v, ahora: now() });
});

interface Num { id: number; nombre: string; duenio_id: number | null; meta: number | null; regla: string; unidad: string; fuente: string | null; fuente_unidad: string | null; orden: number }
export interface Roca { id: number; equipo_id: number; empresa: number; titulo: string; duenio_id: number | null; desde: string; vence: string; numero_id: number | null; num_desde: number | null; num_meta: number | null; estado: string; riesgo: string | null; hecha_cuando: string | null; meta_id: number | null; sigue: string | null; viene_de: number | null; cerrada_at: string | null }
interface Titular { id: number; tipo: string; texto: string; de_id: number | null; para_id: number | null; created_at: string; de_equipo: string | null }
interface Hito { id: number; roca_id: number; titulo: string; vence: string; hecho_at: string | null; tarea_id: number | null }

export async function todoDe(env: Env, ctx: Ctx, e: Entrada, ahora = Date.now()) {
  const db = env.DB, id = e.equipo.id, hoy = diaAr(ahora), semanas = semanasCerradas(hoy);
  const numeros = (await db.prepare('SELECT id, nombre, duenio_id, meta, regla, unidad, fuente, fuente_unidad, orden FROM eos_numeros WHERE equipo_id = ? AND archivado_at IS NULL ORDER BY orden, id').bind(id).all<Num>()).results;
  const sinFijar = ctx.realUser ? [] : await completarAutomaticos(db, numeros, ahora).catch((x) => { console.error('eos: números', (x as Error).message); return []; });
  const cerradas = sumarDias(hoy, -100), semana = new Date(ahora - 7 * 86_400_000).toISOString();
  const [val, roc, hit, asu, vot, tod, uno, tit, reu, eq] = await db.batch([
    db.prepare('SELECT v.numero_id, v.semana, v.valor FROM eos_valores v JOIN eos_numeros n ON n.id = v.numero_id WHERE n.equipo_id = ? AND n.archivado_at IS NULL AND v.semana >= ? AND v.valor IS NOT NULL').bind(id, semanas[SEMANAS - 1]),
    db.prepare(`SELECT * FROM eos_rocas r WHERE equipo_id = ? AND (estado = 'abierta' OR cerrada_at >= ?) AND NOT ${RETIRADA} ORDER BY empresa DESC, vence, id`).bind(id, cerradas),
    db.prepare(`SELECT h.id, h.roca_id, h.titulo, h.vence, h.hecho_at, ${TAREA_VIVA('h')} AS tarea_id FROM eos_hitos h JOIN eos_rocas r ON r.id = h.roca_id WHERE r.equipo_id = ? AND (r.estado = 'abierta' OR r.cerrada_at >= ?) ORDER BY h.vence, h.id`).bind(id, cerradas),
    db.prepare(`SELECT id, titulo, detalle, plazo, de_id, origen, origen_id, proceso_id, votos_sala, solucion, resuelto_at, reunion_id, created_at FROM eos_asuntos
      WHERE equipo_id = ? AND archivado_at IS NULL AND (resuelto_at IS NULL OR resuelto_at >= ?) ORDER BY created_at, id`).bind(id, semana),
    db.prepare('SELECT v.asunto_id, v.user_id FROM eos_votos v JOIN eos_asuntos a ON a.id = v.asunto_id WHERE a.equipo_id = ? AND a.archivado_at IS NULL AND a.resuelto_at IS NULL').bind(id),
    db.prepare(`SELECT t.id, t.titulo, t.duenio_id, t.vence, t.hecho_at, t.asunto_id, t.reunion_id, t.created_at, ${TAREA_VIVA('t')} AS tarea_id FROM eos_todos t WHERE t.equipo_id = ? AND t.archivado_at IS NULL ORDER BY t.vence, t.id`).bind(id),
    db.prepare('SELECT id, titulo, a_id, b_id, created_at, agendado_at, agendado_url FROM eos_uno WHERE equipo_id = ? AND resuelto_at IS NULL AND archivado_at IS NULL ORDER BY created_at, id').bind(id),
    db.prepare(`SELECT t.id, t.tipo, t.texto, t.de_id, t.para_id, t.valor, t.created_at, o.nombre AS de_equipo FROM eos_titulares t LEFT JOIN eos_equipos o ON o.id = t.de_equipo
      WHERE t.equipo_id = ? AND t.archivado_at IS NULL ORDER BY t.created_at, t.id`).bind(id),
    db.prepare('SELECT * FROM eos_reuniones WHERE equipo_id = ? ORDER BY terminada_at IS NOT NULL, inicio DESC LIMIT 1').bind(id),
    db.prepare('SELECT id, nombre, padre_id FROM eos_equipos WHERE activo = 1'),
  ]);
  const valores = [...(val.results as Array<{ numero_id: number; semana: string; valor: number }>), ...sinFijar];
  const de = (nid: number, s: string) => valores.find((v) => v.numero_id === nid && v.semana === s)?.valor ?? null;
  const ultimo = (nid: number) => { const s = semanas.find((x) => de(nid, x) != null); return s ? { valor: de(nid, s)!, hasta: sumarDias(s, 6) } : null; };
  const hitos = hit.results as unknown as Hito[], votos = vot.results as Array<{ asunto_id: number; user_id: number }>;
  const equipos = eq.results as Array<{ id: number; nombre: string; padre_id: number | null }>, yo = ctx.user.id;
  const DE: Array<[CosaEos, Array<{ id: number }>]> = [['roca', roc.results as unknown as Roca[]], ['asunto', asu.results as unknown as Asunto[]], ['todo', tod.results as unknown as Todo[]], ['uno', uno.results as unknown as Uno[]], ['titular', tit.results as unknown as Titular[]]];
  const vin = await vinculosDe(db, ctx.user, DE.flatMap(([k, l]) => l.map((x) => [k, x.id] as const)));
  const con = <X extends { id: number }>(k: CosaEos, l: X[]) => l.map((x) => ({ ...x, vinculos: vin.get(clave(k, x.id)) ?? [] }));
  return {
    equipo: { ...e.equipo, activo: undefined }, miembros: e.miembros, manda: e.manda, conduce: e.conduce, roles: e.roles, ahora: new Date(ahora).toISOString(), hoy, semanas,
    puede_automaticos: puedeFuente(ctx.user),
    // A quién le puede bajar la cascada: a los equipos con los que este se toca (el de arriba y los de abajo). Solo el nombre.
    cercanos: equipos.filter((x) => x.id === e.equipo.padre_id || x.padre_id === id).map((x) => ({ id: x.id, nombre: x.nombre })),
    numeros: numeros.map((n) => ({ ...n, valores: semanas.map((s) => de(n.id, s)) })),
    rocas: con('roca', roc.results as unknown as Roca[]).map((r) => {
      const h = hitos.filter((x) => x.roca_id === r.id), v = r.numero_id ? ultimo(r.numero_id) : null;
      return { ...r, empresa: e.equipo.padre_id ? 0 : r.empresa, hitos: h, valor: v?.valor ?? null, al: v?.hasta ?? null, va: estadoRoca({ ...r, hitos: h }, hoy, v), edita: e.manda || r.duenio_id === yo };
    }),
    asuntos: con('asunto', asu.results as unknown as Array<{ id: number; votos_sala: number }>).map((a) => {
      const vs = votos.filter((v) => v.asunto_id === a.id);
      return { ...a, votos: vs.length + a.votos_sala, mi_voto: vs.some((v) => v.user_id === yo) };
    }),
    todos: con('todo', tod.results as unknown as Array<Todo & { tarea_id: number | null; created_at: string }>), uno: con('uno', uno.results as unknown as Uno[]), titulares: con('titular', tit.results as unknown as Titular[]),
    ultima_reunion: (reu.results[0] as unknown as { id: number; terminada_at: string | null } | undefined) ?? null,
  };
}

const puedeFuente = (u: User) => u.role === 'admin' || !!u.direccion;

// ---------- El tablero ----------

eosEquiposApi.get('/eos/fuentes', async (c) => {
  if (!puedeFuente(c.get('ctx').user)) throw new HttpError(403, 'Los números que carga el Hub los elige un administrador o alguien de Dirección.');
  return c.json({ fuentes: Object.entries(FUENTES).map(([clave, f]) => ({ clave, ...f, por_unidad: conUnidad(clave) })), unidades: Object.keys(UNIDADES) });
});

function datosNumero(ctx: Ctx, e: Entrada, d: Cuerpo) {
  const set: Cuerpo = {};
  if (hay(d, 'nombre')) set.nombre = texto(d.nombre, 'el nombre', 60);
  if (hay(d, 'duenio_id')) set.duenio_id = deEllos(e, d.duenio_id, 'El responsable');
  if (hay(d, 'meta')) set.meta = numero(d.meta, 'Meta');
  if (hay(d, 'regla')) { if (d.regla !== 'min' && d.regla !== 'max') throw new HttpError(400, 'Regla: «min» (la meta es el piso) o «max» (es el techo).'); set.regla = d.regla; }
  if (hay(d, 'unidad')) { if (!['n', 'pesos', 'pct'].includes(String(d.unidad))) throw new HttpError(400, 'Unidad: n, pesos o pct.'); set.unidad = d.unidad; }
  if (hay(d, 'orden')) set.orden = numero(d.orden, 'Orden') ?? 0;
  if (hay(d, 'fuente')) {
    const f = d.fuente ? String(d.fuente) : null;
    if (f && !FUENTES[f]) throw new HttpError(400, `Fuente: ${Object.keys(FUENTES).join(', ')}, o vacía para cargarlo a mano.`);
    if (f && !puedeFuente(ctx.user)) throw new HttpError(403, 'Los números que carga el Hub los elige un administrador o alguien de Dirección.');
    const u = f && conUnidad(f) && d.fuente_unidad ? String(d.fuente_unidad) : null;
    if (u && !UNIDADES[u]) throw new HttpError(400, `Unidad de negocio: ${Object.keys(UNIDADES).join(', ')}, o vacía para todas.`);
    set.fuente = f; set.fuente_unidad = u;
    if (f) { set.unidad = FUENTES[f].unidad; if (!hay(d, 'regla')) set.regla = FUENTES[f].regla; }
  }
  return set;
}
eosEquiposApi.post('/eos/equipos/:id/numeros', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB;
  const e = await entrar(c.env, ctx, Number(c.req.param('id')));
  soloManda(e, 'Elegir los números');
  if (d.fuente && !hay(d, 'nombre')) d.nombre = FUENTES[String(d.fuente)]?.nombre;
  const set = { nombre: texto(d.nombre, 'el nombre', 60), ...datosNumero(ctx, e, d) } as Cuerpo;
  const { n, o } = (await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(orden), 0) AS o FROM eos_numeros WHERE equipo_id = ? AND archivado_at IS NULL').bind(e.equipo.id).first<{ n: number; o: number }>())!;
  if (n >= MAX_NUMEROS) throw new HttpError(400, `El tablero tiene hasta ${MAX_NUMEROS} números: sacá uno para sumar otro.`);
  if (!hay(d, 'orden')) set.orden = o + 1;
  const k = Object.keys(set);
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare(`INSERT INTO eos_numeros (equipo_id, created_at, ${k.join(', ')}) VALUES (?, ?, ${k.map(() => '?').join(', ')})`).bind(e.equipo.id, now(), ...k.map((x) => set[x]))], { que: 'crear', cosa: 'numero', detalle: String(set.nombre) });
  return c.json({ ok: true, id });
});
eosEquiposApi.patch('/eos/numeros/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila, e } = await filaDe<Num & { equipo_id: number }>(c.env, ctx, 'eos_numeros', c.req.param('id'), 'ese número');
  soloManda(e, 'Cambiar los números');
  const set = datosNumero(ctx, e, d), antes: D1PreparedStatement[] = [];
  // Otra fuente es otra cuenta: lo que había deja de valer y se vuelve a calcular. Si pasa a cargarse a mano, lo que había queda.
  if (set.fuente && (set.fuente !== fila.fuente || set.fuente_unidad !== fila.fuente_unidad)) antes.push(c.env.DB.prepare('DELETE FROM eos_valores WHERE numero_id = ?').bind(fila.id));
  return c.json(await cambiarFila(c.env, ctx, 'eos_numeros', fila.id, fila.equipo_id, set, { que: 'cambiar', cosa: 'numero', detalle: fila.nombre }, antes));
});
eosEquiposApi.delete('/eos/numeros/:id', async (c) => {
  const ctx = c.get('ctx'), { fila, e } = await filaDe<Num & { equipo_id: number }>(c.env, ctx, 'eos_numeros', c.req.param('id'), 'ese número');
  soloManda(e, 'Sacar números');
  return c.json(await cambiarFila(c.env, ctx, 'eos_numeros', fila.id, fila.equipo_id, { archivado_at: now() }, { que: 'sacar', cosa: 'numero', detalle: fila.nombre }));
});
// Cargar un valor a mano: su responsable o el líder. Vacío lo borra.
eosEquiposApi.put('/eos/numeros/:id/valor', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { fila, e } = await filaDe<Num & { equipo_id: number }>(c.env, ctx, 'eos_numeros', c.req.param('id'), 'ese número');
  if (fila.fuente) throw new HttpError(400, 'Este número lo carga el Hub.');
  if (!e.manda && !e.conduce && fila.duenio_id !== ctx.user.id) throw new HttpError(403, 'Lo carga su responsable o quien lidera el equipo.');
  const semanas = semanasCerradas(diaAr(Date.now())), s = hay(d, 'semana') ? lunesDe(fecha(d.semana, 'Semana')) : semanas[0];
  if (!semanas.includes(s)) throw new HttpError(400, `Se cargan las últimas ${SEMANAS} semanas cerradas.`);
  const v = numero(d.valor, 'Valor');
  await guardar(db, ctx, fila.equipo_id, [v == null
    ? db.prepare('DELETE FROM eos_valores WHERE numero_id = ? AND semana = ?').bind(fila.id, s)
    : db.prepare('INSERT INTO eos_valores (numero_id, semana, valor, user_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(numero_id, semana) DO UPDATE SET valor = excluded.valor, user_id = excluded.user_id, at = excluded.at').bind(fila.id, s, v, ctx.user.id, now())],
  { que: 'cargar', cosa: 'numero', cosa_id: fila.id, detalle: `${s}: ${v ?? 'vacío'}` });
  return c.json({ ok: true, semana: s });
});

// ---------- Rocas ----------

const suya = async (env: Env, e: Entrada, tabla: 'eos_metas' | 'eos_procesos', v: unknown, no: string) => {
  const n = numero(v, 'Id') || null;
  if (n && !(await env.DB.prepare(`SELECT 1 FROM ${tabla} WHERE id = ? AND equipo_id = ?`).bind(n, e.equipo.id).first())) throw new HttpError(400, no);
  return n;
};
async function datosRoca(env: Env, e: Entrada, d: Cuerpo) {
  const set: Cuerpo = {};
  if (hay(d, 'titulo')) set.titulo = texto(d.titulo, 'el título', 160);
  if (hay(d, 'hecha_cuando')) set.hecha_cuando = opcional(d.hecha_cuando, 'cuándo está terminada', 500);
  if (hay(d, 'duenio_id')) set.duenio_id = deEllos(e, d.duenio_id, 'El responsable');
  if (hay(d, 'desde')) set.desde = fecha(d.desde, 'Desde');
  if (hay(d, 'vence')) set.vence = fecha(d.vence, 'Vence');
  if (hay(d, 'empresa')) {
    if (!e.manda) throw new HttpError(403, 'Las rocas de la empresa las elige quien lidera el equipo.');
    if (d.empresa && e.equipo.padre_id) throw new HttpError(400, 'Las rocas de la empresa van en el equipo de Dirección.');
    set.empresa = d.empresa ? 1 : 0;
  }
  if (hay(d, 'numero_id')) {
    const n = numero(d.numero_id, 'Número');
    if (n && !(await env.DB.prepare('SELECT 1 FROM eos_numeros WHERE id = ? AND equipo_id = ? AND archivado_at IS NULL').bind(n, e.equipo.id).first())) throw new HttpError(400, 'Ese número no está en el tablero del equipo.');
    set.numero_id = n; set.num_desde = n ? numero(d.num_desde, 'De cuánto parte') : null; set.num_meta = n ? numero(d.num_meta, 'A cuánto tiene que llegar') : null;
    if (n && (set.num_desde == null || set.num_meta == null)) throw new HttpError(400, 'Decí de cuánto parte el número y a cuánto tiene que llegar.');
  }
  // A qué meta del año responde (la Visión, eosFijo.ts).
  if (hay(d, 'meta_id')) set.meta_id = await suya(env, e, 'eos_metas', d.meta_id, 'Esa meta no es de la Visión del equipo.');
  return set;
}
const hitosDe = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 20).map((h: Cuerpo) => ({ id: h.id ? Number(h.id) : null, titulo: texto(h.titulo, 'el hito', 160), vence: fecha(h.vence, 'Fecha del hito') }));
export const esSuya = (ctx: Ctx, e: Entrada, r: Roca) => { if (!e.manda && r.duenio_id !== ctx.user.id) throw new HttpError(403, 'La cambia su responsable o quien lidera el equipo.'); };

// La que siguió en otro trimestre (eosTrimestre.ts) y después no: se cambió cómo terminó la primera. Queda guardada por si vuelven
// atrás, y no se muestra en ningún lado. `r` es la fila de eos_rocas.
export const RETIRADA = "(r.viene_de IS NOT NULL AND r.estado = 'baja' AND COALESCE((SELECT p.sigue FROM eos_rocas p WHERE p.id = r.viene_de), 'baja') = 'baja')";
export const laQueSigue = (db: D1Database, id: number) => db.prepare('SELECT * FROM eos_rocas WHERE viene_de = ? ORDER BY id DESC LIMIT 1').bind(id).first<Roca>();
// Una roca cambia de estado y ya había seguido en otra: la que siguió se retira. Si esa ya se cerró, no se toca nada.
export async function retirarLaQueSigue(db: D1Database, fila: Roca): Promise<D1PreparedStatement[]> {
  const otra = fila.sigue === 'pasa' || fila.sigue === 'achica' ? await laQueSigue(db, fila.id) : null;
  if (!otra || otra.estado === 'baja') return [];
  if (otra.estado !== 'abierta') throw new HttpError(409, 'La roca con la que siguió ya se cerró: no se puede cambiar cómo terminó esta.');
  return [...soltar(db, 'hito', 'hecho_at IS NULL AND roca_id = ?', otra.id), db.prepare("UPDATE eos_rocas SET estado = 'baja', cerrada_at = ? WHERE id = ?").bind(now(), otra.id)];
}

eosEquiposApi.post('/eos/equipos/:id/rocas', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, at = now();
  const e = await entrar(c.env, ctx, Number(c.req.param('id')));
  if (!hay(d, 'duenio_id')) d.duenio_id = ctx.user.id;
  if (!e.manda && Number(d.duenio_id) !== ctx.user.id) throw new HttpError(403, 'Podés sumar rocas tuyas; las de los demás las suma quien lidera el equipo.');
  if (!d.desde) d.desde = diaAr(Date.now());
  const set = { titulo: texto(d.titulo, 'el título', 160), vence: fecha(d.vence, 'Vence'), ...await datosRoca(c.env, e, d) } as Cuerpo, hitos = hitosDe(d.hitos);
  if (String(set.vence) < String(set.desde)) throw new HttpError(400, 'Vence antes de empezar.');
  const vinculos = await nuevosDe(c, d), k = Object.keys(set);
  const id = (await db.prepare(`INSERT INTO eos_rocas (equipo_id, created_by, created_at, ${k.join(', ')}) VALUES (?, ?, ?, ${k.map(() => '?').join(', ')}) RETURNING id`).bind(e.equipo.id, ctx.user.id, at, ...k.map((x) => set[x])).first<number>('id'))!;
  await guardar(db, ctx, e.equipo.id, hitos.map((h) => db.prepare('INSERT INTO eos_hitos (roca_id, titulo, vence) VALUES (?, ?, ?)').bind(id, h.titulo, h.vence)), { que: 'crear', cosa: 'roca', cosa_id: id, detalle: String(set.titulo) }, poner(db, ctx, e.equipo.id, 'roca', id, vinculos));
  return c.json({ ok: true, id });
});
eosEquiposApi.patch('/eos/rocas/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { fila, e } = await filaDe<Roca>(c.env, ctx, 'eos_rocas', c.req.param('id'), 'esa roca');
  esSuya(ctx, e, fila);
  const set = await datosRoca(c.env, e, d), antes: D1PreparedStatement[] = [];
  if (String(set.vence ?? fila.vence) < String(set.desde ?? fila.desde)) throw new HttpError(400, 'Vence antes de empezar.');
  // Avisar que está en riesgo lleva el motivo; vacío lo saca.
  if (hay(d, 'riesgo')) set.riesgo = opcional(d.riesgo, 'por qué está en riesgo', 500);
  if (hay(d, 'estado')) {
    if (!['abierta', 'hecha', 'no_hecha', 'baja'].includes(String(d.estado))) throw new HttpError(400, 'Estado: abierta, hecha, no_hecha o baja.');
    set.estado = d.estado; set.cerrada_at = d.estado === 'abierta' ? null : now();
    if (fila.sigue && d.estado !== fila.estado) {
      if (fila.empresa && !e.manda) throw new HttpError(403, 'Cómo sigue una roca de la empresa lo decide quien lidera el equipo.');
      antes.push(...await retirarLaQueSigue(db, fila)); set.sigue = null;
    }
  }
  // Los recordatorios de sus hitos (eosTareas.ts) son de su responsable: si cambia, o la roca se cierra, se sacan.
  if ((hay(set, 'duenio_id') && set.duenio_id !== fila.duenio_id) || (set.estado && set.estado !== 'abierta')) antes.push(...soltar(db, 'hito', 'hecho_at IS NULL AND roca_id = ?', fila.id));
  if (hay(d, 'hitos')) {
    const hitos = hitosDe(d.hitos), quedan = hitos.flatMap((h) => (h.id ? [h.id] : []));
    antes.push(...soltar(db, 'hito', 'roca_id = ? AND id NOT IN (SELECT value FROM json_each(?))', fila.id, JSON.stringify(quedan)),
      db.prepare('DELETE FROM eos_hitos WHERE roca_id = ? AND id NOT IN (SELECT value FROM json_each(?))').bind(fila.id, JSON.stringify(quedan)),
      ...hitos.flatMap((h) => (h.id ? [moverVence(db, 'hito', 'id = ? AND roca_id = ?', h.vence, h.id, fila.id), db.prepare('UPDATE eos_hitos SET titulo = ?, vence = ? WHERE id = ? AND roca_id = ?').bind(h.titulo, h.vence, h.id, fila.id)]
        : [db.prepare('INSERT INTO eos_hitos (roca_id, titulo, vence) VALUES (?, ?, ?)').bind(fila.id, h.titulo, h.vence)])), espejar(db, 'hito', 'roca_id = ?', fila.id));
  }
  return c.json(await cambiarFila(c.env, ctx, 'eos_rocas', fila.id, fila.equipo_id, set, { que: hay(d, 'estado') ? String(d.estado) : hay(d, 'riesgo') ? 'riesgo' : 'cambiar', cosa: 'roca', detalle: fila.titulo }, antes));
});
eosEquiposApi.patch('/eos/hitos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, id = Number(c.req.param('id'));
  const h = await db.prepare('SELECT roca_id, titulo FROM eos_hitos WHERE id = ?').bind(id).first<{ roca_id: number; titulo: string }>();
  if (!h) throw new HttpError(404, 'No existe ese hito.');
  const { fila, e } = await filaDe<Roca>(c.env, ctx, 'eos_rocas', String(h.roca_id), 'esa roca');
  esSuya(ctx, e, fila);
  await guardar(db, ctx, fila.equipo_id, [db.prepare('UPDATE eos_hitos SET hecho_at = ?, hecho_por = ? WHERE id = ?').bind(d.hecho ? now() : null, d.hecho ? ctx.user.id : null, id), espejar(db, 'hito', 'id = ?', id)], { que: d.hecho ? 'hecho' : 'reabrir', cosa: 'hito', cosa_id: id, detalle: h.titulo });
  return c.json({ ok: true });
});

// ---------- Asuntos, to-dos, uno a uno y titulares: los maneja cualquiera que participe ----------

interface Asunto { id: number; equipo_id: number; titulo: string; resuelto_at: string | null }
const ORIGEN: Record<string, string> = { numero: 'eos_numeros', titular: 'eos_titulares', uno: 'eos_uno', roca: 'eos_rocas' };
eosEquiposApi.post('/eos/equipos/:id/asuntos', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const titulo = texto(d.titulo, 'el asunto', 200), detalle = opcional(d.detalle, 'el detalle'), origen = d.origen ? String(d.origen) : null, suelto = origen === 'nota' || origen === 'pregunta', oid = suelto ? null : numero(d.origen_id, 'De dónde sale');
  if (origen && !suelto) {
    if (!ORIGEN[origen]) throw new HttpError(400, 'Origen: numero, roca, titular, uno, nota o pregunta.');
    if (!(await db.prepare(`SELECT 1 FROM ${ORIGEN[origen]} WHERE id = ? AND equipo_id = ?`).bind(oid, e.equipo.id).first())) throw new HttpError(400, 'Eso no es de este equipo.');
    // Un número que sigue fuera de meta no se anota dos veces.
    const ya = await db.prepare('SELECT id FROM eos_asuntos WHERE equipo_id = ? AND archivado_at IS NULL AND resuelto_at IS NULL AND origen = ? AND origen_id = ?').bind(e.equipo.id, origen, oid).first<number>('id');
    if (ya) return c.json({ ok: true, id: ya, ya: true });
  }
  // Lo que tenía vinculado el titular, el uno a uno o la roca va con el asunto.
  const vinculos = [...poner(db, ctx, e.equipo.id, 'asunto', null, await nuevosDe(c, d)), ...(origen === 'titular' || origen === 'uno' || origen === 'roca' ? [copiar(db, ctx, [origen, oid!], 'asunto')] : [])];
  const proceso = await suya(c.env, e, 'eos_procesos', d.proceso_id, 'Ese proceso no es de este equipo.');
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare('INSERT INTO eos_asuntos (equipo_id, titulo, detalle, plazo, de_id, origen, origen_id, proceso_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(e.equipo.id, titulo, detalle, d.plazo === 'trimestre' ? 'trimestre' : 'semana', ctx.user.id, origen, oid, proceso, now())], { que: 'crear', cosa: 'asunto', detalle: titulo }, vinculos);
  return c.json({ ok: true, id });
});
// El que toca tratar: de los pendientes de la semana, el más votado; con los mismos votos, el más viejo. ?1 es el equipo.
const PENDIENTES = "a.equipo_id = ?1 AND a.archivado_at IS NULL AND a.resuelto_at IS NULL AND a.plazo = 'semana'";
const MAS_VOTADO = 'ORDER BY a.votos_sala + (SELECT COUNT(*) FROM eos_votos v WHERE v.asunto_id = a.id) DESC, a.created_at, a.id LIMIT 1';
export const PRIMER_ASUNTO = `(SELECT a.id FROM eos_asuntos a WHERE ${PENDIENTES} ${MAS_VOTADO})`;
// El que se estaba tratando se resolvió, se dejó para el trimestre o se borró: en la reunión sigue el próximo.
const sigueOtro = (db: D1Database, equipoId: number, asuntoId: number) => db.prepare(`UPDATE eos_reuniones SET asunto_id = (SELECT a.id FROM eos_asuntos a WHERE ${PENDIENTES} AND a.id != ?2 ${MAS_VOTADO}), asunto_desde = ?3
  WHERE equipo_id = ?1 AND terminada_at IS NULL AND asunto_id = ?2`).bind(equipoId, asuntoId, now());
eosEquiposApi.patch('/eos/asuntos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila, e } = await filaDe<Asunto>(c.env, ctx, 'eos_asuntos', c.req.param('id'), 'ese asunto'), set: Cuerpo = {}, antes: D1PreparedStatement[] = [];
  if (hay(d, 'titulo')) set.titulo = texto(d.titulo, 'el asunto', 200);
  if (hay(d, 'detalle')) set.detalle = opcional(d.detalle, 'el detalle');
  if (hay(d, 'plazo')) { set.plazo = d.plazo === 'trimestre' ? 'trimestre' : 'semana'; if (set.plazo === 'trimestre') antes.push(sigueOtro(c.env.DB, e.equipo.id, fila.id)); }
  if (hay(d, 'solucion')) set.solucion = opcional(d.solucion, 'la solución');
  // Qué proceso de The Formas Way falló.
  if (hay(d, 'proceso_id')) set.proceso_id = await suya(c.env, e, 'eos_procesos', d.proceso_id, 'Ese proceso no es de este equipo.');
  if (hay(d, 'votos_sala')) { const n = numero(d.votos_sala, 'Votos') ?? 0; if (!Number.isInteger(n) || n < 0 || n > 50) throw new HttpError(400, 'Votos: de 0 a 50.'); set.votos_sala = n; }
  if (hay(d, 'resuelto')) {
    const abierta = await c.env.DB.prepare('SELECT id FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NULL').bind(fila.equipo_id).first<number>('id');
    set.resuelto_at = d.resuelto ? fila.resuelto_at ?? now() : null; set.reunion_id = d.resuelto ? abierta : null;
    if (d.resuelto) antes.push(sigueOtro(c.env.DB, e.equipo.id, fila.id));
  }
  return c.json(await cambiarFila(c.env, ctx, 'eos_asuntos', fila.id, fila.equipo_id, set, { que: hay(d, 'resuelto') ? (d.resuelto ? 'resolver' : 'reabrir') : 'cambiar', cosa: 'asunto', detalle: fila.titulo }, antes));
});
eosEquiposApi.put('/eos/asuntos/:id/voto', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, { fila } = await filaDe<Asunto>(c.env, ctx, 'eos_asuntos', c.req.param('id'), 'ese asunto');
  await guardar(db, ctx, fila.equipo_id, [d.voto === false ? db.prepare('DELETE FROM eos_votos WHERE asunto_id = ? AND user_id = ?').bind(fila.id, ctx.user.id)
    : db.prepare('INSERT OR IGNORE INTO eos_votos (asunto_id, user_id) VALUES (?, ?)').bind(fila.id, ctx.user.id)], { que: d.voto === false ? 'sacar voto' : 'votar', cosa: 'asunto', cosa_id: fila.id });
  return c.json({ ok: true });
});

interface Todo { id: number; equipo_id: number; titulo: string; duenio_id: number | null; vence: string; hecho_at: string | null; asunto_id: number | null; reunion_id: number | null }
export interface Uno { id: number; equipo_id: number; titulo: string; a_id: number; b_id: number; created_at: string; resuelto_at: string | null; archivado_at: string | null; agendado_at: string | null; agendado_url: string | null; agendado_por: number | null; agendado_evento: string | null }
eosEquiposApi.post('/eos/equipos/:id/todos', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const titulo = texto(d.titulo, 'el to-do', 200), quien = deEllos(e, hay(d, 'duenio_id') ? d.duenio_id : ctx.user.id, 'El responsable'), vence = d.vence ? fecha(d.vence, 'Vence') : sumarDias(diaAr(Date.now()), DIAS_TODO), asunto = numero(d.asunto_id, 'Asunto');
  if (asunto && !(await db.prepare('SELECT 1 FROM eos_asuntos WHERE id = ? AND equipo_id = ?').bind(asunto, e.equipo.id).first())) throw new HttpError(400, 'Ese asunto no es de este equipo.');
  const vinculos = [...poner(db, ctx, e.equipo.id, 'todo', null, await nuevosDe(c, d)), ...(asunto ? [copiar(db, ctx, ['asunto', asunto], 'todo')] : [])];
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare(`INSERT INTO eos_todos (equipo_id, titulo, duenio_id, vence, asunto_id, reunion_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ${ABIERTA}, ?, ?)`)
    .bind(e.equipo.id, titulo, quien, vence, asunto, e.equipo.id, ctx.user.id, now())], { que: 'crear', cosa: 'todo', detalle: titulo }, vinculos);
  return c.json({ ok: true, id, vence });
});
eosEquiposApi.patch('/eos/todos/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila, e } = await filaDe<Todo>(c.env, ctx, 'eos_todos', c.req.param('id'), 'ese to-do'), set: Cuerpo = {}, antes: D1PreparedStatement[] = [], db = c.env.DB;
  if (hay(d, 'titulo')) set.titulo = texto(d.titulo, 'el to-do', 200);
  if (hay(d, 'duenio_id')) set.duenio_id = deEllos(e, d.duenio_id, 'El responsable');
  if (hay(d, 'vence')) set.vence = fecha(d.vence, 'Vence');
  if (hay(d, 'hecho')) set.hecho_at = d.hecho ? fila.hecho_at ?? now() : null;
  // Si está en los recordatorios de su responsable (eosTareas.ts), la tarea va igual; si pasa a otra persona, se saca.
  if (hay(set, 'duenio_id') && set.duenio_id !== fila.duenio_id) antes.push(...soltar(db, 'todo', 'id = ?', fila.id));
  if (set.vence) antes.push(moverVence(db, 'todo', 'id = ?', String(set.vence), fila.id));
  return c.json(await cambiarFila(c.env, ctx, 'eos_todos', fila.id, fila.equipo_id, set, { que: hay(d, 'hecho') ? (d.hecho ? 'hecho' : 'reabrir') : 'cambiar', cosa: 'todo', detalle: fila.titulo }, antes, [espejar(db, 'todo', 'id = ?', fila.id)]));
});

eosEquiposApi.post('/eos/equipos/:id/uno', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id')));
  const titulo = texto(d.titulo, 'el tema', 200), a = deEllos(e, d.a_id ?? ctx.user.id, 'La primera persona'), b = deEllos(e, d.b_id, 'La otra persona');
  if (!b || a === b) throw new HttpError(400, 'Un uno a uno es entre dos personas distintas.');
  const vinculos = poner(db, ctx, e.equipo.id, 'uno', null, await nuevosDe(c, d));
  const { id } = await guardar(db, ctx, e.equipo.id, [db.prepare('INSERT INTO eos_uno (equipo_id, titulo, a_id, b_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(e.equipo.id, titulo, a, b, ctx.user.id, now())], { que: 'crear', cosa: 'uno', detalle: titulo }, vinculos);
  return c.json({ ok: true, id });
});
eosEquiposApi.patch('/eos/uno/:id', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), { fila } = await filaDe<Asunto>(c.env, ctx, 'eos_uno', c.req.param('id'), 'ese uno a uno'), set: Cuerpo = {};
  if (hay(d, 'titulo')) set.titulo = texto(d.titulo, 'el tema', 200);
  if (hay(d, 'resuelto')) set.resuelto_at = d.resuelto ? now() : null;
  return c.json(await cambiarFila(c.env, ctx, 'eos_uno', fila.id, fila.equipo_id, set, { que: hay(d, 'resuelto') ? (d.resuelto ? 'resolver' : 'reabrir') : 'cambiar', cosa: 'uno', detalle: fila.titulo }));
});

eosEquiposApi.post('/eos/equipos/:id/titulares', async (c) => {
  const ctx = c.get('ctx'), d = await cuerpo(c), db = c.env.DB, e = await entrar(c.env, ctx, Number(c.req.param('id'))), tipo = String(d.tipo ?? 'titular');
  if (!['titular', 'noticia', 'reconocimiento'].includes(tipo)) throw new HttpError(400, 'Tipo: titular, noticia o reconocimiento.');
  const t = texto(d.texto, tipo === 'noticia' ? 'la buena noticia' : tipo === 'reconocimiento' ? 'por qué' : 'el titular', 400), st: D1PreparedStatement[] = [];
  let para: number | null = null, valor: string | null = null;
  const vinculos = poner(db, ctx, e.equipo.id, 'titular', null, await nuevosDe(c, d));
  if (tipo === 'reconocimiento') {
    // Puede ser alguien de otro equipo o que no participa de EOS: solo le llega el reconocimiento.
    const p = await db.prepare('SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(Number(d.para_id) || 0).first<number>('id');
    if (!p) throw new HttpError(400, 'Elegí a quién reconocés.');
    if (p === ctx.user.id) throw new HttpError(400, 'El reconocimiento es para otra persona.');
    para = p;
    // Por cuál de los valores de la Visión.
    if (d.valor) {
      const vs = (await db.prepare('SELECT valores FROM eos_vision WHERE equipo_id = ?').bind(e.equipo.id).first<string | null>('valores') ?? '').split('\n');
      if (!vs.includes(String(d.valor).trim())) throw new HttpError(400, 'Ese valor no está en la Visión del equipo.');
      valor = String(d.valor).trim();
    }
    st.push(db.prepare("INSERT INTO avisos (user_id, kind, by_user, detalle, created_at, sent_at, error) VALUES (?, 'eos_reconocimiento', ?, ?, ?, ?, 'solo en el Hub')").bind(p, ctx.user.id, t, now(), now()));
  }
  const { id } = await guardar(db, ctx, e.equipo.id, [...st, db.prepare('INSERT INTO eos_titulares (equipo_id, tipo, texto, de_id, para_id, valor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(e.equipo.id, tipo, t, ctx.user.id, para, valor, now())], { que: 'crear', cosa: tipo, detalle: t }, vinculos);
  return c.json({ ok: true, id });
});

// Borrar uno cargado por error: sale de la lista y queda en el historial.
for (const [ruta, tabla, que] of [['asuntos', 'eos_asuntos', 'ese asunto'], ['todos', 'eos_todos', 'ese to-do'], ['titulares', 'eos_titulares', 'ese titular'], ['uno', 'eos_uno', 'ese uno a uno']] as const) {
  eosEquiposApi.delete(`/eos/${ruta}/:id`, async (c) => {
    const ctx = c.get('ctx'), { fila, e } = await filaDe<{ id: number; equipo_id: number; titulo?: string; texto?: string; de_id?: number | null; created_by?: number | null }>(c.env, ctx, tabla, c.req.param('id'), que);
    if (!e.conduce && (fila.de_id ?? fila.created_by) !== ctx.user.id) throw new HttpError(403, 'Lo borra quien lo cargó o quien lidera el equipo.');
    return c.json(await cambiarFila(c.env, ctx, tabla, fila.id, fila.equipo_id, { archivado_at: now() }, { que: 'borrar', cosa: ruta.replace(/e?s$/, ''), detalle: fila.titulo ?? fila.texto }, ruta === 'asuntos' ? [sigueOtro(c.env.DB, fila.equipo_id, fila.id)] : ruta === 'todos' ? soltar(c.env.DB, 'todo', 'id = ?', fila.id) : []));
  });
}
