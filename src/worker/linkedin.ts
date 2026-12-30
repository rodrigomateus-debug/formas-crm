import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { requireRole } from './auth';
import { conPerfilSql } from './alcance';
import { Budget } from './budget';
import { diaBsAs } from './darwin';
import { sinTildes } from './records';
import { abrirLectura } from './inbound';
import { leerConversaciones } from './linkedinResumen';

// La actividad de LinkedIn por comercial (pedido del 28/12/2026; docs/LINKEDIN.md), leída de Inbound Tools por inbound.ts.
//
// Inbound Tools da un total por persona para un rango de fechas: se pide de a un día y de a una persona, solo de quienes lo permiten, y
// queda un renglón por comercial y día. De madrugada se lee ayer; al permitirlo, también los 30 días anteriores. Cada día se vuelve a
// leer una vez, dos días después, porque las respuestas y las aceptadas pueden entrar más tarde. Las tasas se calculan acá.
//
// Personas contactadas y respuestas NO se suman por día: Inbound Tools cuenta a cada persona una vez por período. Se le pide el período
// entero cuando alguien lo mira (linkedin_periodos).

const DIAS_ATRAS = 30;
const POR_TANDA = 20;
const ESPERA_PERIODO = 8_000;
const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const entero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const palabras = (s: string) => sinTildes(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').sort().join(' ');

type Fila = Record<string, unknown> & { userId?: string; name?: string };
type Leer = Awaited<ReturnType<typeof abrirLectura>>;
async function pedirActividad(leer: Leer, organizacion: string, desde: string, hasta: string, userId?: string): Promise<Fila[]> {
  const r = await leer('get_team_activity_by_user', { organizationId: organizacion, startDate: desde, endDate: hasta, utcOffset: '-03:00', ...(userId ? { userId } : {}) }) as { success?: boolean; data?: unknown };
  if (!r || r.success === false || !Array.isArray(r.data)) throw new HttpError(502, 'Inbound Tools mandó la actividad con un formato que el Hub no conoce.');
  return r.data as Fila[];
}

// Quién es cada uno: por el mismo nombre (sin importar tildes ni el orden), si hay una sola persona así de cada lado. Si no, lo elige
// un administrador. De esta lectura se guardan solo los nombres.
async function actualizarPersonas(db: D1Database, filas: Fila[]) {
  const vistas = filas.filter((f): f is Fila & { userId: string; name: string } => typeof f.userId === 'string' && typeof f.name === 'string');
  if (!vistas.length) return;
  const ts = now();
  await db.batch(vistas.map((f) => db.prepare('INSERT INTO inbound_personas (inbound_id, nombre, visto_at) VALUES (?, ?, ?) ON CONFLICT(inbound_id) DO UPDATE SET nombre = excluded.nombre, visto_at = excluded.visto_at')
    .bind(f.userId, f.name.slice(0, 200), ts)));
  const [libres, usuarios] = await db.batch<{ id: number | string; nombre: string }>([
    db.prepare('SELECT inbound_id AS id, nombre FROM inbound_personas WHERE user_id IS NULL'),
    db.prepare('SELECT id, name AS nombre FROM users WHERE active = 1 AND deleted_at IS NULL AND linkedin_permiso = 1 AND id NOT IN (SELECT user_id FROM inbound_personas WHERE user_id IS NOT NULL)'),
  ]);
  const pares = libres.results.flatMap((p) => {
    const k = palabras(p.nombre);
    const u = usuarios.results.filter((x) => palabras(x.nombre) === k);
    return u.length === 1 && libres.results.filter((x) => palabras(x.nombre) === k).length === 1 ? [[u[0].id, p.id]] : [];
  });
  if (pares.length) await db.batch(pares.map(([u, p]) => db.prepare('UPDATE OR IGNORE inbound_personas SET user_id = ? WHERE inbound_id = ? AND user_id IS NULL').bind(u, p)));
}

// Los días que faltan de cada persona que lo permite, lo más nuevo primero.
async function pendientes(db: D1Database, hoy: string) {
  const { results: personas } = await db.prepare(`SELECT p.inbound_id, u.id AS user_id, u.linkedin_permiso_at AS desde FROM inbound_personas p JOIN users u ON u.id = p.user_id
    WHERE u.linkedin_permiso = 1 AND u.active = 1 AND u.deleted_at IS NULL`).all<{ inbound_id: string; user_id: number; desde: string }>();
  if (!personas.length) return [];
  const primero = sumarDias(hoy, -DIAS_ATRAS);
  const { results: leidos } = await db.prepare('SELECT user_id, dia, leido_at FROM linkedin_dias WHERE user_id IN (SELECT value FROM json_each(?)) AND dia >= ?')
    .bind(JSON.stringify(personas.map((p) => p.user_id)), primero).all<{ user_id: number; dia: string; leido_at: string }>();
  const ya = new Map(leidos.map((l) => [`${l.user_id}|${l.dia}`, diaBsAs(l.leido_at)]));
  const out: Array<{ inbound_id: string; user_id: number; dia: string }> = [];
  for (let i = 1; i <= DIAS_ATRAS; i++) {
    const dia = sumarDias(hoy, -i);
    for (const p of personas) {
      const leido = ya.get(`${p.user_id}|${dia}`);
      if (!leido || (leido < sumarDias(dia, 2) && hoy >= sumarDias(dia, 2))) out.push({ inbound_id: p.inbound_id, user_id: p.user_id, dia });
    }
  }
  return out;
}

export async function leerActividad(env: Env, opts: { budget?: Budget; max?: number; hoy?: string; a_mano?: boolean } = {}) {
  const db = env.DB;
  const hoy = opts.hoy ?? diaBsAs(Date.now());
  // Una sola consulta liviana si no está conectado o nadie lo permitió.
  const hay = await db.prepare(`SELECT (SELECT COUNT(*) FROM users u WHERE u.linkedin_permiso = 1 AND u.active = 1 AND u.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM inbound_personas p WHERE p.user_id = u.id)) AS sin,
      (SELECT MAX(visto_at) FROM inbound_personas) AS visto FROM inbound_conexion WHERE id = 1 AND error IS NULL`).first<{ sin: number; visto: string | null }>();
  if (!hay) return { leidos: 0, quedan: 0, conectada: false };
  const buscar = hay.sin > 0 && (opts.a_mano || !hay.visto || diaBsAs(hay.visto) < hoy);   // sola, una vez por día; a mano, siempre
  let faltan = await pendientes(db, hoy);
  if (!buscar && !faltan.length) return { leidos: 0, quedan: 0, conectada: true };
  const b = opts.budget ?? Budget.of(env);
  if (b.left() < 6) return { leidos: 0, quedan: faltan.length, conectada: true };
  b.used += 4;   // renovar el permiso (si toca), abrir la sesión y saber la organización
  const leer = await abrirLectura(env);
  const yo = await leer('get_logged_in_user') as { organizationId?: string };
  if (!yo?.organizationId) throw new HttpError(502, 'Inbound Tools no dijo de qué organización es la cuenta conectada.');
  if (buscar) {
    b.take();
    await actualizarPersonas(db, await pedirActividad(leer, yo.organizationId, sumarDias(hoy, -1), sumarDias(hoy, -1)));
    faltan = await pendientes(db, hoy);
  }
  let leidos = 0;
  for (const f of faltan.slice(0, Math.min(opts.max ?? POR_TANDA, b.left()))) {
    b.take();
    const d = (await pedirActividad(leer, yo.organizationId, f.dia, f.dia, f.inbound_id)).find((x) => x.userId === f.inbound_id) ?? {};
    // Si justo dejó de permitirlo, no se guarda.
    await db.prepare(`INSERT INTO linkedin_dias (user_id, dia, invitaciones, aceptadas, contactadas, respuestas, comentarios, reacciones, visitas, leido_at)
      SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM users WHERE id = ?1 AND linkedin_permiso = 1
      ON CONFLICT(user_id, dia) DO UPDATE SET invitaciones = excluded.invitaciones, aceptadas = excluded.aceptadas, contactadas = excluded.contactadas, respuestas = excluded.respuestas,
        comentarios = excluded.comentarios, reacciones = excluded.reacciones, visitas = excluded.visitas, leido_at = excluded.leido_at`)
      .bind(f.user_id, f.dia, entero(d.invitesSent), entero(d.connections), entero(d.messagesSent), entero(d.responses), entero(d.comments), entero(d.reactions), entero(d.profileVisits), now()).run();
    leidos++;
  }
  return { leidos, quedan: faltan.length - leidos, conectada: true };
}

// Contactadas y respuestas de cada persona en su período (los días leídos dentro de lo pedido), sin contar dos veces a nadie. Lo que
// ya se leyó sale de la base; vale si se leyó hoy o cuando el período ya estaba completo. Si Inbound Tools no contesta a tiempo, esa
// persona no está en el resultado: nunca se muestra la suma de los días en su lugar.
type Tramo = { user_id: number; desde: string; hasta: string };
type Exacto = { contactadas: number; respuestas: number };
const llave = (t: Tramo) => `${t.user_id}|${t.desde}|${t.hasta}`;
async function totalesDelPeriodo(env: Env, tramos: Tramo[], seguir: (p: Promise<unknown>) => void): Promise<Map<number, Exacto>> {
  const db = env.DB, hoy = diaBsAs(Date.now());
  const out = new Map<number, Exacto>();
  if (!tramos.length) return out;
  const { results } = await db.prepare(`SELECT p.* FROM json_each(?) j CROSS JOIN linkedin_periodos p ON p.user_id = j.value ->> 'user_id' AND p.desde = j.value ->> 'desde' AND p.hasta = j.value ->> 'hasta'`)
    .bind(JSON.stringify(tramos)).all<Tramo & Exacto & { leido_at: string }>();
  const guardados = new Map(results.map((r) => [llave(r), r]));
  const faltan = tramos.filter((t) => {
    const g = guardados.get(llave(t)), leido = g && diaBsAs(g.leido_at);
    if (!g || !leido || (leido !== hoy && leido < sumarDias(t.hasta, 2))) return true;
    out.set(t.user_id, { contactadas: g.contactadas, respuestas: g.respuestas });
    return false;
  });
  if (!faltan.length) return out;
  const leerlos = (async () => {
    const { results: ids } = await db.prepare('SELECT user_id, inbound_id FROM inbound_personas WHERE user_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(faltan.map((t) => t.user_id))).all<{ user_id: number; inbound_id: string }>();
    const quien = new Map(ids.map((i) => [i.user_id, i.inbound_id]));
    const leer = await abrirLectura(env);
    const yo = await leer('get_logged_in_user') as { organizationId?: string };
    if (!yo?.organizationId) return;
    const organizacion = yo.organizationId;
    await Promise.allSettled(faltan.slice(0, 30).map(async (t) => {
      const inbound = quien.get(t.user_id);
      if (!inbound) return;
      const d = (await pedirActividad(leer, organizacion, t.desde, t.hasta, inbound)).find((x) => x.userId === inbound);
      if (!d) return;
      const e = { contactadas: entero(d.messagesSent), respuestas: entero(d.responses) };
      // Si justo dejó de permitirlo, no se guarda. Los períodos viejos se limpian: si alguien los vuelve a mirar, se piden otra vez.
      await db.batch([
        db.prepare('DELETE FROM linkedin_periodos WHERE user_id = ? AND leido_at < ?').bind(t.user_id, `${sumarDias(hoy, -35)}T00:00:00.000Z`),
        db.prepare(`INSERT INTO linkedin_periodos (user_id, desde, hasta, contactadas, respuestas, leido_at) SELECT id, ?2, ?3, ?4, ?5, ?6 FROM users WHERE id = ?1 AND linkedin_permiso = 1
          ON CONFLICT(user_id, desde, hasta) DO UPDATE SET contactadas = excluded.contactadas, respuestas = excluded.respuestas, leido_at = excluded.leido_at`)
          .bind(t.user_id, t.desde, t.hasta, e.contactadas, e.respuestas, now()),
      ]);
      out.set(t.user_id, e);
    }));
  })().catch(() => undefined);   // sin conexión o sin respuesta: los números del día a día se ven igual
  seguir(leerlos);
  await Promise.race([leerlos, new Promise((r) => setTimeout(r, ESPERA_PERIODO))]);
  return new Map(out);
}

// ---------- API (montada en api.ts, después de inboundApi, que controla el perfil) ----------

export const linkedinApi = new Hono<{ Bindings: Env; Variables: { ctx: Ctx } }>();
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

linkedinApi.get('/linkedin/actividad', async (c) => {
  const me = c.get('ctx').user;
  const hoy = diaBsAs(Date.now());
  const desde = c.req.query('desde') || sumarDias(hoy, -30), hasta = c.req.query('hasta') || hoy;
  if (!FECHA.test(desde) || !FECHA.test(hasta) || desde > hasta) throw new HttpError(400, 'Las fechas van AAAA-MM-DD, con `desde` antes que `hasta`.');
  const admin = me.role === 'admin';
  const { results } = await c.env.DB.prepare(`SELECT u.id, u.name AS nombre, t.name AS equipo, u.linkedin_permiso AS permiso, u.linkedin_permiso_at AS contesto,
      EXISTS (SELECT 1 FROM inbound_personas p WHERE p.user_id = u.id) AS vinculada, (SELECT b.acceso FROM linkedin_bandejas b WHERE b.user_id = u.id) AS acceso, COUNT(d.dia) AS dias, SUM(d.invitaciones) AS invitaciones, SUM(d.aceptadas) AS aceptadas,
      SUM(d.contactadas) AS contactadas, SUM(d.respuestas) AS respuestas, SUM(d.comentarios) AS comentarios, SUM(d.reacciones) AS reacciones, SUM(d.visitas) AS visitas, MIN(d.dia) AS primero, MAX(d.dia) AS ultimo, MAX(d.leido_at) AS leido_at
    FROM users u LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN linkedin_dias d ON d.user_id = u.id AND d.dia BETWEEN ?1 AND ?2 AND u.linkedin_permiso = 1
    WHERE ${admin ? `u.active = 1 AND u.deleted_at IS NULL AND (${conPerfilSql('comercial', 'u')} OR ${conPerfilSql('backoffice', 'u')} OR (u.role = 'admin' AND u.linkedin_permiso IS NOT NULL)) AND ?3 > 0` : 'u.id = ?3'}
    GROUP BY u.id ORDER BY u.name`).bind(desde, hasta, me.id)
    .all<{ id: number; nombre: string; equipo: string | null; permiso: number | null; contesto: string | null; vinculada: number; acceso: number | null; dias: number; primero: string | null; ultimo: string | null; leido_at: string | null } & Record<string, number>>();
  // Un solo día, o nadie contactado, ya es el número exacto.
  const varios = results.filter((r) => r.dias > 1 && r.contactadas > 0);
  const exactos = await totalesDelPeriodo(c.env, varios.map((r) => ({ user_id: r.id, desde: r.primero!, hasta: r.ultimo! })), (p) => c.executionCtx.waitUntil(p));
  const exacto = (r: (typeof results)[number]) => (varios.includes(r) ? exactos.get(r.id) ?? { contactadas: null, respuestas: null } : { contactadas: r.contactadas, respuestas: r.respuestas });
  const filas = results.map((r) => ({
    id: r.id, nombre: r.nombre, equipo: r.equipo, permite: r.permiso == null ? null : r.permiso === 1, contesto: r.contesto, vinculada: !!r.vinculada, conversaciones: r.acceso == null ? null : r.acceso === 1,
    numeros: r.dias ? { invitaciones: r.invitaciones, aceptadas: r.aceptadas, ...exacto(r), comentarios: r.comentarios, reacciones: r.reacciones, visitas: r.visitas } : null,
  }));
  return c.json({ desde, hasta, actualizado: results.map((r) => r.leido_at).filter(Boolean).sort().at(-1) ?? null, filas });
});

linkedinApi.get('/linkedin/personas', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare(`SELECT p.inbound_id, p.nombre, p.user_id, u.name AS usuario FROM inbound_personas p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.nombre`).all();
  return c.json({ personas: results });
});
linkedinApi.put('/linkedin/personas/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const db = c.env.DB, id = c.req.param('id');
  const b = await c.req.json<{ user_id?: unknown }>().catch(() => ({} as { user_id?: unknown }));
  if (b.user_id !== null && !Number.isInteger(b.user_id)) throw new HttpError(400, '`user_id` va con el id de un usuario, o null.');
  const p = await db.prepare('SELECT user_id FROM inbound_personas WHERE inbound_id = ?').bind(id).first<{ user_id: number | null }>();
  if (!p) throw new HttpError(404, 'Esa persona no está en Inbound Tools.');
  if (p.user_id === b.user_id) return c.json({ ok: true });
  if (b.user_id != null) {
    if (!await db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(b.user_id).first()) throw new HttpError(400, 'Ese usuario no existe o no está activo.');
    if (await db.prepare('SELECT 1 FROM inbound_personas WHERE user_id = ?').bind(b.user_id).first()) throw new HttpError(409, 'Ese usuario ya está vinculado con otra persona de Inbound Tools.');
  }
  // Los números guardados eran de otra persona: se borran y se leen de nuevo.
  await db.batch([
    db.prepare('UPDATE inbound_personas SET user_id = ? WHERE inbound_id = ?').bind(b.user_id, id),
    db.prepare('DELETE FROM linkedin_dias WHERE user_id IN (?, ?)').bind(p.user_id ?? 0, b.user_id ?? 0),
    db.prepare('DELETE FROM linkedin_periodos WHERE user_id IN (?, ?)').bind(p.user_id ?? 0, b.user_id ?? 0),
  ]);
  return c.json({ ok: true });
});

linkedinApi.post('/linkedin/actualizar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const budget = Budget.of(c.env);
  const r = await leerActividad(c.env, { budget, a_mano: true });
  if (!r.conectada) throw new HttpError(409, 'Inbound Tools no está conectado (Configuración → Integraciones).');
  const t = await leerConversaciones(c.env, { budget, max: 5 });
  return c.json({ ...r, resumidas: t.resumidas, resumenes_quedan: t.quedan });
});
