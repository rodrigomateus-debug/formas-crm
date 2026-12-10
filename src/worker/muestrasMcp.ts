import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Muestras desde Claude (muestras.ts, docs/MUESTRAS.md). Por las rutas de la pantalla (mcpPuente.ts), con los mismos
// permisos: administradores y Back office, todas; Ventas, las suyas y las que cargó; Marketing no; «Solo mira», solo ver.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const ESTADO = { type: 'string', enum: ['pedida', 'en_formas', 'en_cliente', 'devuelta', 'regalada'], description: 'pedida (comprada, no llegó), en_formas, en_cliente, devuelta o regalada. «pedido» (terminó en pedido) se pone solo.' };
const ITEMS = { type: 'array', items: { type: 'object', properties: { nombre: { type: 'string' }, cantidad: { type: 'number' } } }, description: 'Los productos: [{nombre, cantidad?}].' };

export const MUESTRAS_TOOLS: Tool[] = [
  {
    name: 'muestras',
    description: 'Las muestras (las que se compran a proveedores para mostrarle al cliente, y las cargadas a mano), con la cuenta por estado y las dueñas. '
      + 'Filtros: estado (pedida, en_formas, en_cliente, devuelta, regalada, pedido = terminó en pedido), duena (id de usuario, o «sin»), unidad (shop, corporate, noestres), '
      + 'empresa y negocio (ids), desde/hasta (AAAA-MM-DD, fecha de la OC), vuelta (true: más de 30 días en el cliente) y q (busca en cliente, producto, OC, proveedor, nota).',
    readOnly: true,
    inputSchema: { type: 'object', properties: {
      estado: { type: 'string' }, duena: { type: 'string' }, unidad: { type: 'string' }, empresa: { type: 'number' }, negocio: { type: 'number' },
      desde: { type: 'string' }, hasta: { type: 'string' }, vuelta: { type: 'boolean' }, q: { type: 'string' },
    } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/recorridos/muestras', { query: {
      estado: a.estado, duena: a.duena, unidad: a.unidad, empresa: a.empresa, negocio: a.negocio, desde: a.desde, hasta: a.hasta, vuelta: a.vuelta ? '1' : undefined, q: a.q,
    } }),
  },
  {
    name: 'muestra',
    description: 'Una muestra entera: OC (con link a Finnegans), proveedor, productos, costo, dueña, empresa, negocio, pedido en que terminó, estado y desde cuándo, y su historial.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/recorridos/muestras/${Number(a.id)}`),
  },
  {
    name: 'muestra_editar',
    description: 'Cambiar muestras. Con `id`, una: estado, nota, empresa (company_id), negocio (deal_id: si ese negocio ya tiene un pedido, la muestra queda «Terminó en pedido»), '
      + 'dueña (owner_id: solo administradores y Back office) y, en las cargadas a mano, descripcion, items, proveedor y costo. '
      + 'Con `ids` (hasta 300), varias de una vez: solo estado y/o dueña. Si alguna no se puede, no se cambia ninguna.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'number' }, ids: { type: 'array', items: { type: 'number' } }, estado: ESTADO, nota: { type: 'string' },
      company_id: { type: ['number', 'null'] }, deal_id: { type: ['number', 'null'] }, owner_id: { type: ['number', 'null'] },
      descripcion: { type: 'string' }, items: ITEMS, proveedor: { type: 'string' }, costo: { type: 'number' },
    } },
    run: (a, ctx, env, _b, exec) => {
      if (Array.isArray(a.ids) && a.ids.length) return llamarApi(env, ctx, exec, 'POST', '/recorridos/muestras/lote', { body: { ids: a.ids, estado: a.estado, owner_id: a.owner_id } });
      if (!a.id) throw new Error('Decí qué muestra (id) o cuáles (ids).');
      const { id, ids: _i, ...cambios } = a;
      return llamarApi(env, ctx, exec, 'PATCH', `/recorridos/muestras/${Number(id)}`, { body: cambios });
    },
  },
  {
    name: 'muestra_cargar',
    description: 'Cargar a mano una muestra que no sale de una orden de compra de Finnegans (de stock, del showroom). descripcion (qué es y para quién) es obligatoria; '
      + 'además items, proveedor, costo, fecha (AAAA-MM-DD, por defecto hoy), estado (por defecto en_formas), company_id, deal_id, nota y owner_id (la dueña: por defecto quien la carga; '
      + 'otra persona, solo administradores y Back office).',
    inputSchema: { type: 'object', properties: {
      descripcion: { type: 'string' }, items: ITEMS, proveedor: { type: 'string' }, costo: { type: 'number' }, fecha: { type: 'string' }, estado: ESTADO,
      company_id: { type: 'number' }, deal_id: { type: 'number' }, nota: { type: 'string' }, owner_id: { type: 'number' },
    }, required: ['descripcion'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/recorridos/muestras', { body: a }),
  },
  {
    name: 'muestra_viaje',
    description: 'Pedirle al chofer el viaje de una muestra: viaje = retirar_proveedor (al hacerse queda en_formas), llevar_cliente (queda en_cliente) o retirar_cliente (queda devuelta). '
      + 'Carga un encargo de Recorridos (Logística lo ve en el cronograma y el chofer en su app) con el renglón de la muestra y el N° de OC, el negocio y, como destino, '
      + 'el proveedor (si está en el CRM) o la empresa de la muestra. Sin `fecha` (AAAA-MM-DD) solo devuelve la propuesta, sin cargar nada. '
      + 'destino ({lugar_id} o {company_id} o {nombre, direccion}) hace falta si la propuesta no trae uno; además horario, contacto, notas, urgente y en_nombre_de (como en recorridos_pedir). '
      + 'Lo piden la dueña, Back office, los administradores y Logística.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'number' }, viaje: { type: 'string', enum: ['retirar_proveedor', 'llevar_cliente', 'retirar_cliente'] }, fecha: { type: 'string' },
      destino: { type: 'object' }, horario: { type: 'string' }, contacto: { type: 'string' }, notas: { type: 'string' }, urgente: { type: 'boolean' }, en_nombre_de: { type: 'number' },
    }, required: ['id', 'viaje'] },
    run: (a, ctx, env, _b, exec) => {
      if (!a.fecha) return llamarApi(env, ctx, exec, 'GET', `/recorridos/muestras/${Number(a.id)}/viaje`, { query: { viaje: a.viaje } });
      const { id, ...b } = a;
      return llamarApi(env, ctx, exec, 'POST', `/recorridos/muestras/${Number(id)}/viaje`, { body: b });
    },
  },
];
