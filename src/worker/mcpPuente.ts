// Puente del conector de Claude (mcp.ts) a la API de la pantalla (api.ts, documentos.ts).
//
// Regla del Hub (04/12/2026): todo lo que se hace en la pantalla tiene que poder hacerse desde Claude, con los mismos
// permisos de perfil y las mismas validaciones. El MCP no pasa por los middlewares de api.ts (Ventas sin Producción,
// Marketing sin operaciones, la ficha solo si el registro es visible, «Ver como»…), así que una herramienta que llame
// directo a las funciones tiene que repetir esos controles a mano. Con `llamarApi`, la herramienta llama a la misma ruta
// que usa la pantalla, con el usuario del token, y hereda todo eso sin copiarlo.
//
// Los errores de la ruta (HttpError, StageError, sobrecarga) salen tal cual, y mcp.ts los muestra como «Error: …».
import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { api } from './api';
import { documentosApi } from './documentos';
import { CABECERA_CLAVE } from './cambiosUnicos';
import { esPasajeroD1, Sobrecarga } from './sobrecarga';

type App = { Bindings: Env; Variables: { ctx: Ctx } };

// Lo mínimo de ExecutionContext que usan las rutas (waitUntil). Sin uno real (tests), se espera la promesa en el momento.
export type Exec = { waitUntil(p: Promise<unknown>): void; passThroughOnException?(): void };
const sinExec = (pendientes: Promise<unknown>[]): Exec => ({ waitUntil: (p) => { pendientes.push(p.catch(() => undefined)); }, passThroughOnException: () => undefined });

function puente(ctx: Ctx) {
  const app = new Hono<App>();
  app.use('*', async (c, next) => { c.set('ctx', ctx); await next(); });
  // El error sigue de largo hasta mcp.ts (no se convierte en una respuesta 500).
  app.onError((err) => { throw err; });
  app.route('/api/documentos', documentosApi);
  app.route('/api', api);
  return app;
}

const ESPERAS_OCUPADA = [1000, 2500, 5000, 10000];

export type Pedido = { query?: Record<string, string | number | boolean | null | undefined>; body?: unknown };

// Llama a una ruta de la API («GET /records/order/12/products») como el usuario del token y devuelve el JSON.
export async function llamarApi(env: Env, ctx: Ctx, exec: Exec | undefined, metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', ruta: string, pedido: Pedido = {}) {
  if (!ruta.startsWith('/')) throw new Error(`Ruta inválida: ${ruta}`);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(pedido.query ?? {})) if (v != null && v !== '') q.set(k, String(v));
  const url = `http://mcp.local/api${ruta}${q.size ? `?${q}` : ''}`;
  const init: RequestInit = { method: metodo, headers: { accept: 'application/json' } };
  if (pedido.body !== undefined) {
    init.body = JSON.stringify(pedido.body);
    (init.headers as Record<string, string>)['content-type'] = 'application/json';
  }
  // Guardar aunque la base esté ocupada (17/12/2026): como en la pantalla, un cambio que choca con la base ocupada se vuelve
  // a mandar solo, con la misma clave (cambiosUnicos.ts) para que no se haga dos veces. Unos 20 segundos; si sigue, el error
  // de siempre («la base está con mucha carga») y Claude decide.
  if (metodo !== 'GET') (init.headers as Record<string, string>)[CABECERA_CLAVE] = crypto.randomUUID();
  const pendientes: Promise<unknown>[] = [];
  let res: Response;
  for (let i = 0; ; i++) {
    try {
      res = await puente(ctx).fetch(new Request(url, init), env, (exec ?? sinExec(pendientes)) as ExecutionContext);
      break;
    } catch (e) {
      if (!(e instanceof Sobrecarga || esPasajeroD1(metodo, e)) || i >= ESPERAS_OCUPADA.length) throw e;
      await new Promise((r) => setTimeout(r, ESPERAS_OCUPADA[i] * (0.75 + Math.random() / 2)));
    }
  }
  await Promise.all(pendientes);
  const texto = await res.text();
  const tipo = res.headers.get('content-type') ?? '';
  if (!tipo.includes('json')) {
    if (!res.ok) throw new HttpError(res.status, texto.slice(0, 300) || `Error ${res.status}`);
    throw new HttpError(415, 'Esa ruta devuelve un archivo, no datos: abrilo desde el Hub.');
  }
  const data = texto ? JSON.parse(texto) : null;
  if (!res.ok) throw new HttpError(res.status, data?.error ?? `Error ${res.status}`, data && typeof data === 'object' ? data : undefined);
  return data;
}

// Un archivo de una ruta de la pantalla (un boceto, un logo, un adjunto), con el mismo permiso que ahí. El cuerpo sin leer: quien no
// lo use, lo cancela.
export async function pedirArchivo(env: Env, ctx: Ctx, exec: Exec | undefined, ruta: string) {
  const res = await puente(ctx).fetch(new Request(`http://mcp.local/api${ruta}`), env, (exec ?? sinExec([])) as ExecutionContext);
  if (!res.ok) throw new HttpError(res.status, 'No se pudo abrir el archivo.');
  return res;
}

// Lo que contesta una herramienta cuando, además de los datos, trae una imagen para que Claude la vea (mcp.ts).
export class ConImagen {
  constructor(readonly datos: unknown, readonly imagen: { base64: string; mime: string }) {}
}
