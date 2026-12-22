import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { requireRole } from './auth';
import { esSobrecargaD1 } from './sobrecarga';

// Salud del Hub, parte 1: el registro de errores (pedido de Rodrigo del 17/12/2026; docs/SALUD.md). Antes un error del
// servidor quedaba solo en el registro de Cloudflare, que nadie mira, y los de la pantalla no quedaban en ningún lado: los
// encontraba Rodrigo antes que nosotros. Ahora cada error queda en hub_errores, agrupado por firma (origen + dónde + mensaje,
// sin números), con cuántas veces pasó y a quiénes. Lo mira un administrador en Configuración → Salud del Hub y Claude con
// salud_errores (saludMcp.ts), que es lo que lee la guardia de Claude (parte 4) para proponer el arreglo.
//
// Anotar nunca rompe lo que se estaba haciendo: si falla, se pierde ese renglón y listo. Con la base sobrecargada no se
// anota (sería sumarle carga justo cuando le sobra) y los 429 de «mucha carga» no son errores del código.

// humo: la prueba de humo después de cada deploy (parte 3, scripts/humo.mjs), con el token de un administrador.
export type Origen = 'servidor' | 'pantalla' | 'tarea' | 'conector' | 'humo';
export const ORIGENES: Origen[] = ['servidor', 'pantalla', 'tarea', 'conector', 'humo'];

export interface ErrorNuevo {
  origen: Origen;
  mensaje: string;
  detalle?: string | null;
  ruta?: string | null;
  metodo?: string | null;
  usuarioId?: number | null;
  navegador?: string | null;
}

const corto = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));

// Lo que cambia de una vez a otra (ids, números de pedido, fechas, hashes) no cuenta para agrupar: «Pedido 31923 no
// encontrado» y «Pedido 32087 no encontrado» son el mismo error.
export const normalizar = (s: string) => s
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '#')
  .replace(/[\p{L}\w-]*\d[\p{L}\w-]*/gu, '#')   // toda palabra con algún número (31923, PDV-12, mxrl757y)
  .replace(/\s+/g, ' ')
  .trim();

async function firmaDe(e: Pick<ErrorNuevo, 'origen' | 'mensaje' | 'ruta'>) {
  const base = `${e.origen}|${normalizar(e.ruta ?? '')}|${normalizar(e.mensaje).slice(0, 300)}`;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base));
  return [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// En cada instancia del Worker, el mismo error se escribe como mucho una vez cada 15 segundos: si una pantalla rota se
// recarga en loop o una ruta falla para todos, la base no recibe una escritura por cada vez. Las veces que no se
// escribieron se suman en la próxima (así «veces» sigue siendo casi exacto).
const ESPERA_MS = 15_000;
const recientes = new Map<string, { at: number; pendientes: number }>();

export async function anotarError(db: D1Database, e: ErrorNuevo): Promise<void> {
  try {
    if (!e.mensaje || esSobrecargaD1(e.mensaje)) return;
    const firma = await firmaDe(e);
    const ahoraMs = Date.now();
    const r = recientes.get(firma);
    if (r && ahoraMs - r.at < ESPERA_MS) { r.pendientes++; return; }
    const veces = 1 + (r?.pendientes ?? 0);
    recientes.set(firma, { at: ahoraMs, pendientes: 0 });
    if (recientes.size > 500) recientes.delete(recientes.keys().next().value as string);
    const t = now();
    await db.prepare(
      `INSERT INTO hub_errores (firma, origen, mensaje, detalle, ruta, metodo, veces, primera, ultima, usuario_id, usuarios, navegador)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, CASE WHEN ?9 IS NULL THEN '[]' ELSE json_array(?9) END, ?10)
       ON CONFLICT(firma) DO UPDATE SET
         veces = hub_errores.veces + excluded.veces,
         ultima = excluded.ultima,
         mensaje = excluded.mensaje,
         detalle = COALESCE(excluded.detalle, hub_errores.detalle),
         ruta = excluded.ruta,
         metodo = excluded.metodo,
         usuario_id = COALESCE(excluded.usuario_id, hub_errores.usuario_id),
         navegador = COALESCE(excluded.navegador, hub_errores.navegador),
         usuarios = CASE
           WHEN excluded.usuario_id IS NULL OR json_array_length(hub_errores.usuarios) >= 20
             OR EXISTS (SELECT 1 FROM json_each(hub_errores.usuarios) WHERE value = excluded.usuario_id) THEN hub_errores.usuarios
           ELSE json_insert(hub_errores.usuarios, '$[#]', excluded.usuario_id) END,
         reabierto_at = CASE WHEN hub_errores.resuelto_at IS NOT NULL THEN excluded.ultima ELSE hub_errores.reabierto_at END,
         resuelto_at = NULL,
         resuelto_por = NULL`,
    ).bind(firma, e.origen, corto(e.mensaje, 500), corto(e.detalle, 4000), corto(e.ruta, 300), corto(e.metodo, 10), veces, t,
      e.usuarioId ?? null, corto(e.navegador, 200)).run();
  } catch (err) {
    console.error('No se pudo anotar el error:', (err as Error).message);
  }
}

// Un error que no es de los «esperados» (validaciones, permisos, «no encontrado»): esos son respuestas, no fallas.
export const esFalla = (e: unknown) => !(e instanceof HttpError) && !esSobrecargaD1(e);

const stack = (e: unknown) => (e instanceof Error ? e.stack ?? null : null);
export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Las ruta de la API o de la pantalla, sin el dominio ni lo que va después de «?» (puede tener datos).
export const rutaLimpia = (r: string | null | undefined) => {
  if (!r) return null;
  try { return new URL(r, 'http://x').pathname; } catch { return r.split('?')[0]; }
};

export const anotarFalla = (db: D1Database, e: unknown, donde: Omit<ErrorNuevo, 'mensaje' | 'detalle'>) =>
  anotarError(db, { ...donde, mensaje: mensajeDe(e), detalle: stack(e) });

// Una vez por día (index.ts): los resueltos de hace más de 60 días y los abiertos que no pasan hace 90 se borran, así la
// tabla queda chica. Si vuelve a pasar, se anota de nuevo.
export async function limpiarErrores(db: D1Database) {
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
  await db.prepare('DELETE FROM hub_errores WHERE (resuelto_at IS NOT NULL AND resuelto_at < ?1) OR ultima < ?2').bind(hace(60), hace(90)).run();
}

// ---------- API (montada en api.ts como /api/errores y /api/salud) ----------

type App = { Bindings: Env; Variables: { ctx: Ctx } };
export const erroresApi = new Hono<App>();

// La pantalla avisa sus errores (web/src/errores.ts). Cualquier usuario con sesión, también «Solo mira», Depósito y quien
// está en «Ver como» (se anota a la persona de verdad): avisar un error no cambia datos.
erroresApi.post('/errores', async (c) => {
  const ctx = c.get('ctx');
  const b = await c.req.json<{ mensaje?: string; detalle?: string; ruta?: string; origen?: string }>().catch(() => ({} as Record<string, never>));
  const mensaje = String(b.mensaje ?? '').trim();
  if (!mensaje) throw new HttpError(400, 'Falta el mensaje del error.');
  // La prueba de humo (scripts/humo.mjs) anota lo que encontró como «Prueba de humo»: solo con un administrador.
  const origen: Origen = b.origen === 'humo' ? 'humo' : 'pantalla';
  if (origen === 'humo') requireRole(ctx, 'admin');
  const quien = ctx.realUser ?? ctx.user;
  const ver = ctx.realUser ? ` (viendo como ${ctx.user.name})` : '';
  const p = anotarError(c.env.DB, {
    origen, mensaje, detalle: b.detalle ? `${b.detalle}${ver}` : ver || null, ruta: rutaLimpia(b.ruta),
    usuarioId: quien.id, navegador: c.req.header('user-agent') ?? null,
  });
  try { c.executionCtx.waitUntil(p); } catch { await p; }
  return c.json({ ok: true });
});

interface Fila {
  firma: string; origen: Origen; mensaje: string; detalle: string | null; ruta: string | null; metodo: string | null; veces: number;
  primera: string; ultima: string; usuario_id: number | null; usuarios: string; navegador: string | null;
  resuelto_at: string | null; resuelto_por: number | null; nota: string | null; reabierto_at: string | null;
}

// La lista para Configuración → Salud del Hub y para Claude. Solo administradores.
erroresApi.get('/salud/errores', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const estado = c.req.query('estado') ?? 'abiertos';
  if (!['abiertos', 'resueltos', 'todos'].includes(estado)) throw new HttpError(400, 'estado: abiertos, resueltos o todos.');
  const origen = c.req.query('origen');
  if (origen && !ORIGENES.includes(origen as Origen)) throw new HttpError(400, `origen: ${ORIGENES.join(', ')}.`);
  const limite = Math.min(Math.max(Number(c.req.query('limite')) || 100, 1), 300);
  const where = [estado === 'abiertos' ? 'resuelto_at IS NULL' : estado === 'resueltos' ? 'resuelto_at IS NOT NULL' : '1=1'];
  const binds: unknown[] = [];
  if (origen) { binds.push(origen); where.push(`origen = ?${binds.length}`); }
  const db = c.env.DB;
  const [filas, cuenta, users] = await db.batch([
    db.prepare(`SELECT * FROM hub_errores WHERE ${where.join(' AND ')} ORDER BY ultima DESC LIMIT ${limite}`).bind(...binds),
    db.prepare(`SELECT
        SUM(resuelto_at IS NULL) AS abiertos,
        SUM(resuelto_at IS NULL AND ultima >= ?1) AS ultimas_24h,
        SUM(reabierto_at IS NOT NULL AND resuelto_at IS NULL) AS reaparecidos
      FROM hub_errores`).bind(new Date(Date.now() - 86_400_000).toISOString()),
    db.prepare('SELECT id, name FROM users'),
  ]);
  const nombres = new Map((users.results as Array<{ id: number; name: string }>).map((u) => [u.id, u.name]));
  const errores = (filas.results as unknown as Fila[]).map((f) => {
    const ids = (() => { try { return JSON.parse(f.usuarios) as number[]; } catch { return []; } })();
    return {
      ...f, usuarios: ids, personas: ids.map((id) => nombres.get(id) ?? `#${id}`),
      ultimo_usuario: f.usuario_id ? nombres.get(f.usuario_id) ?? null : null,
      resuelto_por_nombre: f.resuelto_por ? nombres.get(f.resuelto_por) ?? null : null,
    };
  });
  const r = (cuenta.results[0] ?? {}) as Record<string, number | null>;
  return c.json({ errores, resumen: { abiertos: r.abiertos ?? 0, ultimas_24h: r.ultimas_24h ?? 0, reaparecidos: r.reaparecidos ?? 0 } });
});

// Marcar resuelto (con una nota de qué se hizo, por ejemplo el PR) o volver a abrir. Si vuelve a pasar, se reabre solo.
erroresApi.patch('/salud/errores/:firma', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const b = await c.req.json<{ resuelto?: boolean; nota?: string | null }>().catch(() => ({} as Record<string, never>));
  if (typeof b.resuelto !== 'boolean') throw new HttpError(400, 'Falta `resuelto` (true o false).');
  const firma = c.req.param('firma');
  const nota = b.nota == null ? null : String(b.nota).trim().slice(0, 500) || null;
  const r = b.resuelto
    ? await c.env.DB.prepare('UPDATE hub_errores SET resuelto_at = ?2, resuelto_por = ?3, nota = COALESCE(?4, nota), reabierto_at = NULL WHERE firma = ?1')
      .bind(firma, now(), ctx.user.id, nota).run()
    : await c.env.DB.prepare('UPDATE hub_errores SET resuelto_at = NULL, resuelto_por = NULL, nota = COALESCE(?2, nota) WHERE firma = ?1')
      .bind(firma, nota).run();
  if (!r.meta.changes) throw new HttpError(404, 'Ese error ya no está en la lista.');
  // Recién resuelto: si vuelve a pasar, que se anote enseguida (y se reabra), sin esperar la pausa de 15 segundos.
  recientes.delete(firma);
  return c.json({ ok: true });
});

// ---------- Prueba de humo (parte 3, scripts/humo.mjs y .github/workflows/humo.yml) ----------
// Después de cada deploy (y cada mañana hábil) un navegador abre las pantallas principales de producción, solo para mirar,
// y deja acá cómo le fue. La pantalla lo muestra arriba de todo y Claude lo lee con salud_humo.

interface Humo { at: string; ok: boolean; paginas: number; fallas: Array<{ pagina: string; problema: string }>; commit?: string | null; corrida?: string | null; motivo?: string | null }

erroresApi.post('/salud/humo', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<Partial<Humo>>().catch(() => ({} as Partial<Humo>));
  const fallas = (Array.isArray(b.fallas) ? b.fallas : []).slice(0, 50)
    .map((f) => ({ pagina: corto(f?.pagina, 200) ?? '', problema: corto(f?.problema, 500) ?? '' }));
  const humo: Humo = {
    at: now(), ok: fallas.length === 0, paginas: Math.max(0, Number(b.paginas) || 0), fallas,
    commit: corto(b.commit, 40), corrida: corto(b.corrida, 300), motivo: corto(b.motivo, 40),
  };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('salud_humo', ?)").bind(JSON.stringify(humo)).run();
  return c.json({ ok: true });
});

erroresApi.get('/salud/humo', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const r = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'salud_humo'").first<{ value: string }>();
  return c.json({ humo: r ? JSON.parse(r.value) as Humo : null });
});

// Solo en desarrollo (DEV_USER_EMAIL, que en producción no está): una ruta que falla a propósito, para probar que el error
// del servidor queda anotado (test/salud-errores.test.mjs).
erroresApi.on(['GET', 'POST'], '/salud/probar-error', (c) => {
  if (!c.env.DEV_USER_EMAIL) throw new HttpError(404, 'No existe.');
  throw new Error(`Error de prueba ${c.req.query('n') ?? ''}`.trim());
});
