import type { Context, Next } from 'hono';
import type { Ctx, Env } from './env';

// Guardar aunque la base esté ocupada (pedido de Rodrigo del 17/12/2026, migración 0166). La pantalla manda cada cambio
// (POST, PUT, PATCH, DELETE) con una clave única en `x-clave-cambio` y, si la base contesta ocupada (429), lo deja en una
// fila del navegador y lo vuelve a mandar con la misma clave hasta que entra (web/src/lib.tsx). Acá:
// - si la clave ya se hizo, se contesta lo mismo que la primera vez, sin volver a correr la ruta (dos pestañas, o una
//   respuesta que se perdió en el camino, no hacen el cambio dos veces);
// - si la ruta sale bien, se anota la clave con su respuesta.
// Sin clave (integraciones, el conector, pruebas) todo sigue como siempre.
export const CABECERA_CLAVE = 'x-clave-cambio';
const CLAVE_VALIDA = /^[A-Za-z0-9-]{8,64}$/;
const TOPE_RESPUESTA = 50_000;   // una respuesta más larga se anota como { ok: true } (la pantalla vuelve a cargar)

type App = { Bindings: Env; Variables: { ctx: Ctx } };

export async function cambioUnico(c: Context<App>, next: Next) {
  const clave = c.req.header(CABECERA_CLAVE);
  if (!clave || ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) || !CLAVE_VALIDA.test(clave)) return next();
  const userId = c.get('ctx').user.id;
  // Si la base está ocupada, esta consulta también falla y se contesta 429: la pantalla reintenta.
  const hecho = await c.env.DB.prepare('SELECT estado, respuesta FROM cambios_hechos WHERE clave = ? AND user_id = ?')
    .bind(clave, userId).first<{ estado: number; respuesta: string }>();
  if (hecho) {
    return new Response(hecho.respuesta, { status: hecho.estado, headers: { 'content-type': 'application/json', 'x-cambio-repetido': '1' } });
  }
  await next();
  const res = c.res;
  if (res.status < 200 || res.status >= 300) return;
  let respuesta = '{"ok":true}';
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    const texto = await res.clone().text();
    if (texto && texto.length <= TOPE_RESPUESTA) respuesta = texto;
  }
  try {
    await c.env.DB.prepare('INSERT OR IGNORE INTO cambios_hechos (clave, user_id, estado, respuesta, creado) VALUES (?, ?, ?, ?, ?)')
      .bind(clave, userId, res.status, respuesta, new Date().toISOString()).run();
  } catch {
    // El cambio ya se hizo; si no se pudo anotar, la pantalla igual recibe la respuesta y no lo vuelve a mandar.
  }
}

// Una vez por día (index.ts): las claves de más de 3 días (la fila del navegador no reintenta cambios de más de un día).
export async function limpiarCambios(db: D1Database) {
  await db.prepare('DELETE FROM cambios_hechos WHERE creado < ?').bind(new Date(Date.now() - 3 * 86_400_000).toISOString()).run();
}
