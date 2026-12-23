import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { esSuperadmin, requireRole } from './auth';
import { BETA, medirCriterio, type FuncionBeta } from './betaLista';

// Lo que está en beta y cuándo sacarlo (pedido de Rodrigo del 23/12/2026; docs/BETA.md). La lista y los criterios están en
// betaLista.ts. Todas las madrugadas se miden (index.ts); cuando una función cumple todo, les llega un aviso a los superadmins.
// Nada sale de beta solo: lo decide un superadmin en Configuración → Salud del Hub (o Claude con su token, si lo pide), y la
// etiqueta desaparece sin publicar nada. Lo que se guarda (settings `beta`) vale mientras no cambie el `desde` de la lista.

const CLAVE = 'beta';
interface Guardado { desde: string; avisado_at?: string; fuera_at?: string; fuera_por?: number }
type Estado = Record<string, Guardado>;

function leerEstado(valor?: string | null): Estado {
  try { const o = JSON.parse(valor ?? '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
const de = (e: Estado, f: FuncionBeta) => (e[f.clave]?.desde === f.desde ? e[f.clave] : undefined);
const leer = async (db: D1Database) => leerEstado((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>())?.value);
const guardarSql = (db: D1Database, e: Estado) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify(e));

// Las claves que llevan la etiqueta ahora (va en /meta, con el valor de settings ya leído).
export function enBeta(valor?: string | null) {
  const e = leerEstado(valor);
  return BETA.filter((f) => !de(e, f)?.fuera_at).map((f) => f.clave);
}

// Las funciones con sus criterios medidos ahora. Pocas consultas y livianas, en una sola tanda.
export async function funcionesBeta(db: D1Database, estado?: Estado) {
  const e = estado ?? await leer(db);
  const sqls = BETA.flatMap((f) => f.criterios.flatMap((c) => ('sql' in c ? [c.sql] : [])));
  const res = sqls.length ? await db.batch<{ n: number | null }>(sqls.map((s) => db.prepare(s))) : [];
  let i = 0;
  return BETA.map((f) => {
    const criterios = f.criterios.map((c) => medirCriterio(c, 'sql' in c ? res[i++].results[0]?.n : undefined));
    const g = de(e, f);
    return { clave: f.clave, nombre: f.nombre, ruta: f.ruta, desde: f.desde, en_beta: !g?.fuera_at, fuera_at: g?.fuera_at ?? null,
      lista: criterios.every((c) => c.ok), criterios };
  });
}

// De madrugada: a los superadmins, un aviso por cada función que ya cumplió todo, una sola vez. Si después deja de cumplir,
// se vuelve a avisar cuando cumpla. El aviso y la marca van juntos: o quedan los dos o ninguno.
export async function revisarBeta(env: Env) {
  const db = env.DB;
  const estado = await leer(db);
  const stmts: D1PreparedStatement[] = [];
  let cambio = false;
  for (const f of await funcionesBeta(db, estado)) {
    const g = estado[f.clave]?.desde === f.desde ? estado[f.clave] : undefined;
    if (!f.en_beta) continue;
    if (f.lista && !g?.avisado_at) {
      estado[f.clave] = { desde: f.desde, avisado_at: now() };
      cambio = true;
      stmts.push(db.prepare(`INSERT INTO avisos (user_id, kind, detalle, sent_at, error)
        SELECT id, 'beta', ?1, ?2, 'solo en el Hub' FROM users WHERE active = 1 AND deleted_at IS NULL AND role = 'admin' AND (superadmin = 1 OR lower(email) = lower(?3))`)
        .bind(f.nombre, now(), env.ADMIN_EMAIL ?? ''));
    } else if (!f.lista && g?.avisado_at) { estado[f.clave] = { desde: f.desde }; cambio = true; }
  }
  if (cambio) await db.batch([...stmts, guardarSql(db, estado)]);
  return stmts.length;
}

// ---------- API (montada en api.ts) ----------

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const betaApi = new Hono<App>();

// Todos: qué está en beta. Los administradores, además, cómo viene cada una.
betaApi.get('/beta', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.user.role !== 'admin') {
    const claves = new Set(enBeta(JSON.stringify(await leer(c.env.DB))));
    return c.json({ funciones: BETA.filter((f) => claves.has(f.clave)).map((f) => ({ clave: f.clave, nombre: f.nombre, ruta: f.ruta, desde: f.desde })) });
  }
  return c.json({ puede_sacar: esSuperadmin(c.env, ctx.user) && !ctx.realUser, funciones: await funcionesBeta(c.env.DB) });
});

// Sacar de beta (o volver a ponerla): solo superadmins. Si todavía le falta algo, hay que decirlo a propósito (`igual`).
betaApi.put('/beta/:clave', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  if (!esSuperadmin(c.env, ctx.user)) throw new HttpError(403, 'Solo un superadmin decide qué sale de beta.');
  const f = BETA.find((x) => x.clave === c.req.param('clave'));
  if (!f) throw new HttpError(404, `Eso no está en la lista de beta. Son: ${BETA.map((x) => x.clave).join(', ') || 'ninguna'}.`);
  const b = await c.req.json<{ en_beta?: unknown; igual?: unknown }>().catch(() => ({} as Record<string, never>));
  if (typeof b.en_beta !== 'boolean') throw new HttpError(400, 'Falta `en_beta`: false para sacarla, true para volver a ponerla.');
  const estado = await leer(c.env.DB);
  if (b.en_beta) estado[f.clave] = { desde: f.desde };
  else {
    const medida = (await funcionesBeta(c.env.DB, estado)).find((x) => x.clave === f.clave)!;
    const falta = medida.criterios.filter((x) => !x.ok).map((x) => `${x.texto}: ${x.valor}`);
    if (falta.length && b.igual !== true) throw new HttpError(409, `A «${f.nombre}» todavía le falta: ${falta.join('; ')}.`, { falta });
    estado[f.clave] = { ...de(estado, f), desde: f.desde, fuera_at: now(), fuera_por: ctx.user.id };
  }
  await guardarSql(c.env.DB, estado).run();
  return c.json({ ok: true, funciones: await funcionesBeta(c.env.DB, estado) });
});
