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
  contencion: { type: 'string', description: 'Qué frenamos ya (el resto del lote, lo que está en depósito)' },
  accion: { type: 'string', description: 'Qué hicimos con este pedido (reponer, reimprimir, nota de crédito, descuento)' },
  correctiva: { type: 'string', description: 'Qué cambiamos para que no vuelva a pasar (acción correctiva)' },
  correctiva_motivo: { type: 'string', description: 'Si no hace falta acción correctiva, por qué (por ejemplo, una Leve aislada)' },
  origen_falla: { type: 'string', enum: ['Ventas o arte', 'Compras o proveedor', 'Producción', 'Logística', 'El cliente'], description: 'Dónde se originó' },
  porques: { type: 'array', items: { type: 'string' }, description: 'Los «¿por qué?» en orden (hasta 5; al menos 3 para resolver una Grave o Crítica)' },
  no_detectado: { type: 'string', description: 'Por qué no lo vimos antes de entregar' },
  verif_criterio: { type: 'string', description: 'Cómo sabremos que la acción correctiva funcionó (por ejemplo, «los próximos 5 pedidos con este proveedor»)' },
  verif_fecha: { type: 'string', description: 'AAAA-MM-DD: cuándo revisar la eficacia (por defecto, 90 días después de resolverla)' },
  costo_reposicion: { type: 'number' }, costo_flete: { type: 'number' }, costo_descuento: { type: 'number', description: 'Descuento o nota de crédito' },
  costo_horas: { type: 'number' }, costo_otros: { type: 'number' },
  recupero: { type: 'number', description: 'Lo recuperado del proveedor; el costo total es la suma de las partes menos esto' },
  proveedor: { type: 'string', description: 'A qué proveedor se le reclamó (si no se pone, el de los productos afectados cuando es uno solo)' },
  proveedor_reclamo: { type: 'string', description: 'AAAA-MM-DD: cuándo se le reclamó al proveedor' },
  proveedor_respuesta: { type: 'string', description: 'Qué respondió el proveedor' },
  area: { type: 'string', enum: ['Administración', 'Producción', 'Ventas', 'Logística', 'Compras'] },
  responsable_id: { type: ['integer', 'null'], description: 'Usuario del Hub (list_users)' },
  fecha_solucion: { type: 'string', description: 'AAAA-MM-DD: fecha comprometida de solución. Si ya tenía una, cambiarla pide motivo_fecha' },
  motivo_fecha: { type: 'string', description: 'Por qué cambia la fecha comprometida de solución (queda en el historial)' },
  costo: { type: 'number', description: 'Costo total, en pesos, si no se desglosa' },
  estado: { type: 'string', enum: ['Pendiente de aprobación', 'En proceso', 'En verificación', 'Cerrada', 'Reabierta'] },
  fecha_cierre: { type: 'string', description: 'AAAA-MM-DD' },
  verificacion: { type: 'string', enum: ['Pendiente', 'Eficaz', 'No eficaz', 'No aplica'] },
  obs: { type: 'string' },
};
// Con el cliente (parte 6, P3): lo cambian la ejecutiva de la cuenta, quien la cargó y quien la trata.
const CLIENTE = {
  cliente_contacto: { type: 'string', description: 'AAAA-MM-DD: cuándo se le habló al cliente' },
  cliente_oferta: { type: 'string', description: 'Qué se le ofreció' },
  cliente_acepto: { type: 'string', enum: ['Sí', 'No', 'Lo está pensando'], description: 'Con «No» no se puede dar por resuelta' },
  satisfaccion: { type: 'integer', minimum: 1, maximum: 5, description: 'Cómo quedó el cliente, de 1 (nada conforme) a 5 (muy conforme)' },
  satisfaccion_obs: { type: 'string', description: 'Qué dijo' },
};

export const NC_TOOLS: Tool[] = [
  {
    name: 'no_conformidades',
    description: 'Las no conformidades (reclamos de clientes) que ve el usuario, como en la lista «No conformidades» del Hub: número NC-0001, pedido y PDV, cliente, '
      + 'causa, severidad, estado, área, responsable, plazo (vence) y si está vencida. Filtros: estado, abiertas (todas las no cerradas), severidad, area, record_id (pedido), '
      + 'company_id, responsable_id, mias (las que cargó, tiene de responsable o son de su cuenta), vencidas (pasaron el plazo del paso en que están) y q (número, PDV, cliente, producto o texto). '
      + 'Logística ve también las que lleva Producción, solo para mirar. '
      + 'Cada una trae etapa (tomar, proponer, resolver o verificar), vence (plazo de ese paso, en días hábiles), vencida, atraso (días hábiles) y vence_cliente.',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: {
      estado: { type: 'string' }, abiertas: { type: 'boolean' }, severidad: { type: 'string' }, area: { type: 'string' }, record_id: { type: 'integer' },
      company_id: { type: 'integer' }, responsable_id: { type: 'integer' }, mias: { type: 'boolean' }, vencidas: { type: 'boolean' }, q: { type: 'string' }, limit: { type: 'integer' },
    } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/no-conformidades', { query: {
      estado: a.estado, abiertas: a.abiertas ? 1 : undefined, severidad: a.severidad, area: a.area, record_id: a.record_id, company_id: a.company_id,
      responsable_id: a.responsable_id, mias: a.mias ? 1 : undefined, vencidas: a.vencidas ? 1 : undefined, q: a.q, limit: a.limit,
    } }),
  },
  {
    name: 'no_conformidad',
    description: 'Una no conformidad completa: el reclamo, los productos afectados (con proveedor e impresor), el tratamiento, los adjuntos, el historial de cambios '
      + 'la bitácora (notas) y qué puede hacer el usuario con ella (editar, tratar, borrar).',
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
    inputSchema: { type: 'object', properties: { record_id: { type: 'integer' }, ...RECLAMO, ...TRATAMIENTO, ...CLIENTE }, required: ['record_id', 'destino', 'descripcion'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/no-conformidades', { body: a }),
  },
  {
    name: 'no_conformidad_editar',
    description: 'Cambia una no conformidad. Solo los campos que se pasan. El reclamo lo cambia quien la ve (Logística no, en las que lleva Producción); el tratamiento (acción, área, responsable, estado, cierre, '
      + 'verificación, costo), quien la gestiona, su responsable o el área a la que le toca. items reemplaza la lista de productos afectados. '
      + 'Resuelta para el cliente pasa a «En verificación» y, cuando se comprobó que no se repite, a «Cerrada» con verificacion «Eficaz». Para pasar a cualquiera de los dos '
      + 'hace falta accion, origen_falla y correctiva (o correctiva_motivo); si es Grave o Crítica, además tres porques y no_detectado; para «En verificación» con acción '
      + 'correctiva, verif_criterio. Si el cliente no aceptó (cliente_acepto «No»), no se puede dar por resuelta. Los datos del cliente (cliente_*, satisfaccion) los cambian '
      + 'también la ejecutiva de la cuenta y quien la cargó. Si falta algo, el error dice qué.',
    ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, record_id: { type: 'integer', description: 'Solo para una que no tiene pedido (quien gestiona)' },
      ...RECLAMO, ...TRATAMIENTO, ...CLIENTE }, required: ['id'] },
    run: ({ id, ...a }, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PATCH', `/no-conformidades/${Number(id)}`, { body: a }),
  },
  {
    name: 'no_conformidad_nota',
    description: 'Suma una nota a la bitácora de una no conformidad («llamé al proveedor», «el cliente pide reposición antes del jueves»). Queda con fecha y autor, '
      + 'y se ve también en la conversación del pedido. Para nombrar a alguien: @[Nombre](id del usuario) (list_users); le llega el aviso. La escribe quien ve la no conformidad (Logística no, en las que lleva Producción).',
    ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, texto: { type: 'string' } }, required: ['id', 'texto'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/no-conformidades/${Number(a.id)}/notas`, { body: { texto: a.texto } }),
  },
  {
    name: 'no_conformidad_parecidas',
    description: 'Las no conformidades parecidas a una, de los últimos 12 meses y entre las que ve el usuario: mismo producto, mismo proveedor o impresor, o la misma '
      + 'causa con el mismo cliente, con el motivo de cada una. reabrir_sugerida marca las cerradas como «Eficaz» que se repiten (misma causa y mismo producto o '
      + 'proveedor): lo cambiado no alcanzó. Para reabrirla: no_conformidad_editar con verificacion «No eficaz» y estado «Reabierta».',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/no-conformidades/${Number(a.id)}/parecidas`),
  },
  {
    name: 'no_conformidades_alertas',
    description: 'Las alertas por producto: cuántas no conformidades tuvo cada producto (por código o nombre) en los últimos días (por defecto 180) y sus causas '
      + 'más comunes, de más a menos. Son cuentas sin clientes ni pedidos, las mismas que se ven en Producción y en Productos.',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: { dias: { type: 'integer', minimum: 30, maximum: 730 } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/no-conformidades/alertas', { query: { dias: a.dias } }),
  },
  {
    name: 'no_conformidades_numeros',
    description: 'Los números de las no conformidades que ve el usuario, como en Analíticas: en el período (desde, hasta; por defecto, el mes en curso) nuevas, por '
      + 'severidad, causa, origen, área y proveedor, las causas que se repiten, el costo, lo recuperado de proveedores, la satisfacción promedio, cerradas, resueltas, días hábiles promedio para resolver y la tasa cada 100 pedidos; '
      + 'y ahora: abiertas, en verificación, vencidas, por etapa, las Graves y Críticas atrasadas y las atrasadas del usuario.',
    readOnly: true, ver: conNc,
    inputSchema: { type: 'object', properties: { desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/no-conformidades/numeros', { query: { desde: a.desde, hasta: a.hasta } }),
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
