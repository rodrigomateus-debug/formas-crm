import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { Env } from './env';
import { esPasajeroD1, Sobrecarga } from './sobrecarga';
import { grupoApi, medirRespuesta, rutaApi } from './tiemposApi';

// Debe envolver también la autenticación. Al volver de next(), Hono ya resolvió onError.
// Los intentos internos del conector y las tareas sin HTTP tienen sus propias mediciones.
export const medirApi: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const inicio = Date.now();
  await next();
  const ms = Date.now() - inicio;
  try {
    if (!c.env.TIEMPOS_API) return;
    const { path, method } = c.req;
    const grupo = grupoApi(path, method, /^bearer\s/i.test(c.req.header('authorization') ?? '') || !!c.req.query('token'));
    if (!grupo) return;
    const plantilla = matchedRoutes(c).find((r) => !r.path.includes('*'))?.path ?? '/*';
    const ocupada = c.res.status === 429 && (c.error instanceof Sobrecarga || esPasajeroD1(method, c.error));
    medirRespuesta(c.env.TIEMPOS_API, grupo, rutaApi(method, plantilla, path), ms, c.res.status, ocupada, c.res.headers.get('server-timing'));
  } catch { /* Una falla de medición no cambia la respuesta. */ }
};
