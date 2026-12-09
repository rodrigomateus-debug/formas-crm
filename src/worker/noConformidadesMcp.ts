import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';
import { sinNc } from './noConformidades';

// No conformidades desde Claude (noConformidades.ts, docs/NO-CONFORMIDADES.md). Por las rutas de la pantalla (mcpPuente.ts):
// cada persona ve las que ve en el Hub, carga en los pedidos que ve y cambia el tratamiento solo si le toca. Los adjuntos
// (fotos, videos) se suben desde la pantalla: el conector no recibe archivos.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const conNc = (u: User) => !sinNc(u);
const ITEMS = {
  type: 'array',
  description: 'Productos afectados. Con task_id (de no_conformidad_articulos) para un artículo de Producción; si el pedido no tiene Producción, con el nombre del renglón. '
    + 'afectada: cuántas unidades tienen el problema.',
  items: { type: 'object', properties: { task_id: { type: 'string' }, nombre: { type: 'string' }, cantidad: { type: 'number' }, afectada: { type: 'number' } } },
};
const RECLAMO = {
  fecha_reclamo: { type: 'string', description: 'AAAA-MM-DD; por defecto, hoy' },
  canal: { type: 'string', enum: ['Cliente', 'Vendedor', 'Producción', 'Administración', 'Logística', 'Otros'] },
  canal_otro: { type: 'string' },
  destino: { type: 'string', enum: ['Administración', 'Producción'], description: 'A quién va el reclamo' },
  causa: { type: 'string', enum: ['Faltaron unidades', 'Mal impreso', 'Otro color', 'No cumplió fecha de evento', 'Mala calidad', 'Otro producto', 'Otros'] },
  severidad: { type: 'string', enum: ['Leve', 'Moderada', 'Grave', 'Crítica'] },
  evento: { type: 'boolean', description: 'Era para un evento con fecha' },
  fecha_preferida: { type: 'string', description: 'AAAA-MM-DD: cuándo lo necesita resuelto el cliente' },
  descripcion: { type: 'string', description: 'Qué pasó' },
  todos_productos: { type: 'boolean', description: 'Afecta a todos los productos elegidos' },
  items: ITEMS,
};
const TRATAMIENTO = {
  accion: { type: 'string', description: 'Qué se hace para resolverlo' },
  area: { type: 'string', enum: ['Administración', 'Producción', 'Ventas', 'Logística', 'Compras'] },
  responsable_id: { type: ['integer', 'null'], description: 'Usuario del Hub (list_users)' },
  fecha_solucion: { type: 'string', description: 'AAAA-MM-DD' },
  costo: { type: 'number', description: 'Costo de la no conformidad, en pesos' },
  estado: { type: 'string', enum: ['Pendiente de aprobación', 'En proceso', 'En verificación', 'Cerrada', 'Reabierta'] },
  fecha_cierre: { type: 'string', description: 'AAAA-MM-DD' },
  verificacion: { type: 'string', enum: ['Pendiente', 'Eficaz', 'No eficaz', 'No aplica'] },
  obs: { type: 'string' },
};

export const NC_TOOLS: Tool[] = [
  {
    name: 'no_conformidades',
    description: 'Las no conformidades (reclamos de clientes) que ve el usuario, como en la lista «No conformidades» del Hub: número NC-0001, pedido y PDV, cliente, '
      + 'causa, severidad, estado, área, responsable, plazo (vence) y si está vencida. Filtros: estado, abiertas (todas las no cerradas), severidad, area, record_id (pedido), '
      + 'company_id, responsable_id, mias (las que cargó, tiene de responsable o son de su cuenta) y q (número, PDV, cliente, producto o texto).',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: {
      estado: { type: 'string' }, abiertas: { type: 'boolean' }, severidad: { type: 'string' }, area: { type: 'string' }, record_id: { type: 'integer' },
      company_id: { type: 'integer' }, responsable_id: { type: 'integer' }, mias: { type: 'boolean' }, q: { type: 'string' }, limit: { type: 'integer' },
    } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/no-conformidades', { query: {
      estado: a.estado, abiertas: a.abiertas ? 1 : undefined, severidad: a.severidad, area: a.area, record_id: a.record_id, company_id: a.company_id,
      responsable_id: a.responsable_id, mias: a.mias ? 1 : undefined, q: a.q, limit: a.limit,
    } }),
  },
  {
    name: 'no_conformidad',
    description: 'Una no conformidad completa: el reclamo, los productos afectados (con proveedor e impresor), el tratamiento, los adjuntos, el historial de cambios '
      + 'y qué puede hacer el usuario con ella (editar, tratar, borrar).',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/no-conformidades/${Number(a.id)}`),
  },
  {
    name: 'no_conformidad_articulos',
    description: 'Los productos de un pedido para elegir los afectados al cargar una no conformidad: los artículos de Producción (task_id, proveedor, impresor) o, si '
      + 'el pedido todavía no tiene Producción, sus renglones.',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: { record_id: { type: 'integer', description: 'El pedido (search_records con object_type order; el PDV se busca por número)' } }, required: ['record_id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/no-conformidades/pedido/${Number(a.record_id)}/articulos`),
  },
  {
    name: 'no_conformidad_cargar',
    description: 'Carga una no conformidad en un pedido que ve el usuario. Obligatorios: record_id, destino y descripcion. El PDV, el cliente, la unidad y la ejecutiva '
      + 'salen del pedido. Queda «Pendiente de aprobación». El tratamiento (acción, área, responsable, estado) solo lo pone acá quien gestiona (administradores y Producción).',
    ver: conNc,
    inputSchema: { type: 'object', properties: { record_id: { type: 'integer' }, ...RECLAMO, ...TRATAMIENTO }, required: ['record_id', 'destino', 'descripcion'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/no-conformidades', { body: a }),
  },
  {
    name: 'no_conformidad_editar',
    description: 'Cambia una no conformidad. Solo los campos que se pasan. El reclamo lo cambia quien la ve; el tratamiento (acción, área, responsable, estado, cierre, '
      + 'verificación, costo), quien la gestiona, su responsable o el área a la que le toca. items reemplaza la lista de productos afectados. Para cerrarla: estado «Cerrada».',
    ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, ...RECLAMO, ...TRATAMIENTO }, required: ['id'] },
    run: ({ id, ...a }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PATCH', `/no-conformidades/${Number(id)}`, { body: a }),
  },
  {
    name: 'no_conformidad_tomar',
    description: '«La tomo»: el usuario queda de responsable de la no conformidad, con una tarea para resolverla (vence en el plazo de la NC, en el pedido). '
      + 'La pueden tomar quien la gestiona (administradores y Producción; si está pendiente, pasa a «En proceso»), el área a la que le toca y quien recibió el aviso.',
    ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/no-conformidades/${Number(a.id)}/tomar`),
  },
  {
    name: 'no_conformidades_avisos',
    description: 'Quién recibe los avisos de no conformidades (campanita y mail), por grupo: administracion, produccion, ventas_corporate, ventas_shop y grave '
      + '(ids de usuario, list_users). Sin cambios, la muestra; con algún grupo, lo reemplaza. Solo administradores.',
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: Object.fromEntries(['administracion', 'produccion', 'ventas_corporate', 'ventas_shop', 'grave']
      .map((g) => [g, { type: 'array', items: { type: 'integer' } }])) },
    run: (a, ctx, env, _b, exec) => (Object.keys(a).length
      ? llamarApi(env, ctx, exec, 'PUT', '/no-conformidades/avisos', { body: a })
      : llamarApi(env, ctx, exec, 'GET', '/no-conformidades/avisos')),
  },
];
