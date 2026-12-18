import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Vistas guardadas desde Claude (pedido de Rodrigo del 10/12/2026, el mismo modelo que «Guardar» en la pantalla, vistas.tsx):
// - Guardar en una vista guardada cambia esa vista (solo quien la creó o un administrador, como en la pantalla).
// - Guardar en «Todos» o «Míos» guarda cómo se abre esa pestaña para quien guarda (no crea una vista ni se comparte).
// - Crear una vista nueva es un camino aparte: con `nombre` y sin `vista`.
// Pasa por las mismas rutas que la pantalla (mcpPuente.ts), así que valen los mismos perfiles (Logística sin las vistas de
// Pedidos, por ejemplo). Borrar una vista queda solo en la pantalla (como borrar en general desde el conector).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const MODULOS: Record<string, { tipo: string; ruta: string; nombre: string }> = {
  contact: { tipo: 'contact', ruta: '/contacts', nombre: 'Contactos' },
  company: { tipo: 'company', ruta: '/companies', nombre: 'Empresas' },
  deal: { tipo: 'deal', ruta: '/deals', nombre: 'Negocios' },
  order: { tipo: 'order', ruta: '/orders', nombre: 'Pedidos' },
  produccion: { tipo: 'produccion', ruta: '/produccion', nombre: 'Producción' },
};
const MODULO = { type: 'string', enum: Object.keys(MODULOS), description: 'La lista: contact (Contactos), company (Empresas), deal (Negocios), order (Pedidos) o produccion (Producción).' };
const modulo = (m: unknown) => {
  const x = MODULOS[String(m ?? '')];
  if (!x) throw new HttpError(400, `Falta el módulo: ${Object.keys(MODULOS).join(', ')}.`);
  return x;
};
type Vista = { id: number; name: string; shared: number; team_id: number | null; user_id: number; config: unknown };

// Con quién se comparte: «yo», «todos» o el id de un equipo (como «La ve:» en la pantalla).
function compartir(v: unknown) {
  if (v == null || v === '') return {};
  if (v === 'yo' || v === 'me') return { shared: false, team_id: null };
  if (v === 'todos' || v === 'all') return { shared: true, team_id: null };
  if (Number.isInteger(Number(v)) && Number(v) > 0) return { shared: false, team_id: Number(v) };
  throw new HttpError(400, '`la_ve` es «yo», «todos» o el id de un equipo.');
}

export const VISTAS_TOOLS: Tool[] = [
  {
    name: 'vistas',
    description: 'Las pestañas de una lista del Hub (Contactos, Empresas, Negocios, Pedidos o Producción) como las ve el usuario: «Todos» y «Míos» '
      + '(con cómo las guardó él, si las guardó) y las vistas guardadas que ve (propias o compartidas), cada una con su configuración '
      + '(filtros, búsqueda, columnas, orden, tabla o tablero), quién la ve, si la puede cambiar y el link para abrirla. '
      + 'Usala antes de vista_guardar para partir de la configuración actual.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { modulo: MODULO }, required: ['modulo'] },
    run: async (a, ctx, env, base, exec) => {
      const m = modulo(a.modulo);
      const [lista, defecto] = await Promise.all([
        llamarApi(env, ctx, exec, 'GET', `/views/${m.tipo}`) as Promise<Vista[]>,
        llamarApi(env, ctx, exec, 'GET', `/views/${m.tipo}/defecto`) as Promise<{ all: unknown; mine: unknown }>,
      ]);
      const equipos = (await env.DB.prepare('SELECT id, name FROM teams').all<{ id: number; name: string }>()).results;
      return {
        modulo: m.nombre,
        todos: { guardada: defecto.all != null, config: defecto.all, url: `${base}${m.ruta}?v=all` },
        mios: { guardada: defecto.mine != null, config: defecto.mine, url: `${base}${m.ruta}?v=mine` },
        vistas: lista.map((v) => ({
          id: v.id, nombre: v.name,
          la_ve: v.shared ? 'todos' : v.team_id ? `equipo ${equipos.find((t) => t.id === v.team_id)?.name ?? v.team_id}` : 'solo quien la creó',
          es_mia: v.user_id === ctx.user.id, puede_cambiarla: v.user_id === ctx.user.id || ctx.user.role === 'admin',
          config: v.config, url: `${base}${m.ruta}?v=${v.id}`,
        })),
      };
    },
  },
  {
    name: 'vista_guardar',
    description: 'Guarda una pestaña de una lista, como «Guardar» en la pantalla. Con `vista` = id de una vista guardada: le pone `config` '
      + '(y, si vienen, `nombre` y `la_ve`); solo quien la creó o un administrador. Con `vista` = "all" (Todos) o "mine" (Míos): guarda `config` '
      + 'como la forma en que esa pestaña se abre para el usuario (no crea una vista ni se comparte); con `volver_a_como_viene` la deja sin filtros. '
      + 'Sin `vista` y con `nombre`: crea una vista nueva con `config` (camino aparte, como «Guardar como vista nueva»), `la_ve` «yo» por defecto. '
      + '`config` reemplaza la configuración entera: partí de la que devuelve vistas y cambiá solo lo que haga falta. '
      + 'Fechas de Contactos, Empresas, Negocios y Pedidos (`config.dates`, por propiedad: createdate, notes_last_updated, closedate; en Pedidos la fecha de creación es fecha_pedido, la del pedido en Finnegans, y createdate es el alta en el Hub): today, week, last7, '
      + 'month, last_month, last30, last90, year, last_year (el año pasado), older30, older90, none (Nunca/Sin fecha), overdue, next_month, next30, quarter, '
      + 'o un rango propio "rango:AAAA-MM-DD:AAAA-MM-DD" (los dos días incluidos). Producción (`config.columnas.creado` y `.entrega`): ultimos7…ultimos365, '
      + 'mes, anio_pasado, todo, sin, o { desde, hasta } en AAAA-MM-DD. Sin fecha guardada, todas las listas muestran todas las fechas. '
      + 'Tablero de Negocios: `config.cerrados` = días de negocios cerrados que se ven (30, 90 o 365); sin dato, todos los cerrados. '
      + 'Columnas de la tabla: en Contactos, Empresas, Negocios y Pedidos, `config.columns` = los nombres internos de las propiedades (list_properties) '
      + 'en el orden en que se ven (sumar, sacar o mover una es cambiar esta lista); en Producción, `config.ocultas` = las columnas que no se ven '
      + '(creado, estado, asignado, cantidad, pactada, real, oc, proveedor, impresor, ingreso_proveedor, retiro_proveedor, egreso_impresor, retiro_impresor, ingreso_impresor).',
    inputSchema: {
      type: 'object',
      properties: {
        modulo: MODULO,
        vista: { description: 'Id de la vista guardada, "all" (Todos) o "mine" (Míos). Sin esto, se crea una vista nueva.', anyOf: [{ type: 'integer' }, { type: 'string', enum: ['all', 'mine'] }] },
        config: { type: 'object', description: 'La configuración entera de la pestaña (la misma forma que devuelve vistas).' },
        nombre: { type: 'string', description: 'Nombre de la vista nueva, o nuevo nombre de una vista guardada.' },
        la_ve: { description: 'Quién la ve (vistas guardadas): «yo», «todos» o el id de un equipo.', anyOf: [{ type: 'string' }, { type: 'integer' }] },
        volver_a_como_viene: { type: 'boolean', description: 'Solo con "all" o "mine": borra lo guardado y la pestaña vuelve a abrirse sin filtros.' },
      },
      required: ['modulo'],
    },
    run: async (a, ctx, env, base, exec) => {
      const m = modulo(a.modulo);
      const config = a.config && typeof a.config === 'object' && !Array.isArray(a.config) ? a.config : undefined;
      if (a.vista === 'all' || a.vista === 'mine') {
        const nombre = a.vista === 'all' ? 'Todos' : 'Míos';
        if (a.volver_a_como_viene) {
          await llamarApi(env, ctx, exec, 'DELETE', `/views/${m.tipo}/defecto/${a.vista}`);
          return { ok: true, mensaje: `«${nombre}» de ${m.nombre} vuelve a abrirse como viene.`, url: `${base}${m.ruta}?v=${a.vista}` };
        }
        if (!config) throw new HttpError(400, 'Falta `config`: lo que se guarda de la pestaña (partí de la que devuelve vistas).');
        await llamarApi(env, ctx, exec, 'PUT', `/views/${m.tipo}/defecto/${a.vista}`, { body: { config } });
        return { ok: true, mensaje: `Guardado: «${nombre}» de ${m.nombre} se abre así para vos.`, url: `${base}${m.ruta}?v=${a.vista}` };
      }
      if (a.vista != null && a.vista !== '') {
        const id = Number(a.vista);
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '`vista` es el id de una vista guardada, "all" o "mine".');
        const body = { ...(config ? { config } : {}), ...(a.nombre?.trim() ? { name: a.nombre.trim() } : {}), ...compartir(a.la_ve) };
        if (!Object.keys(body).length) throw new HttpError(400, 'No hay nada para guardar: mandá `config`, `nombre` o `la_ve`.');
        await llamarApi(env, ctx, exec, 'PATCH', `/views/${m.tipo}/${id}`, { body });
        return { ok: true, mensaje: 'Vista guardada.', url: `${base}${m.ruta}?v=${id}` };
      }
      if (!a.nombre?.trim()) throw new HttpError(400, 'Para crear una vista nueva hace falta `nombre` (o pasá `vista` para guardar una que ya existe).');
      const v = await llamarApi(env, ctx, exec, 'POST', `/views/${m.tipo}`, { body: { name: a.nombre.trim(), shared: false, team_id: null, ...compartir(a.la_ve), config: config ?? {} } }) as Vista;
      return { ok: true, id: v.id, mensaje: `Vista «${v.name}» creada en ${m.nombre}.`, url: `${base}${m.ruta}?v=${v.id}` };
    },
  },
];
