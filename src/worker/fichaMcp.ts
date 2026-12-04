import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// La ficha comercial extendida desde Claude (plan «todo el Hub desde Claude», 04/12/2026): referidos, grupos de empresas,
// bocetos, logos, notas de producto, clonar, editar en lote y archivar/restaurar. Por las rutas de la pantalla
// (mcpPuente.ts), con los mismos permisos: la ficha solo si el registro se ve, Ventas solo lo suyo, «Solo mira» no cambia
// nada, archivar y restaurar son de administradores y managers, las notas de producto las escriben Producción y los
// administradores. Lo que cambia un pedido (boceto aprobado, logo elegido) sale a ClickUp igual que desde la pantalla.
// Quedan en pantalla: subir archivos (bocetos, logos, fotos), quitar bocetos y logos, y borrar notas.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const TIPO = { type: 'string', enum: ['contact', 'company', 'deal', 'order'] };
const ID = { type: 'number' };
const tipoDe = (t: unknown) => String(t ?? 'company');

export const FICHA_TOOLS: Tool[] = [
  {
    name: 'referidos',
    description: 'Los referidos de una ficha: a quiénes nos recomendó (empresa o contacto) y quién lo recomendó a él.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/referidos`),
  },
  {
    name: 'cargar_referido',
    description: '«Nos recomendó a…» desde la ficha de un cliente: referidor_id (la empresa o contacto que recomienda), y del recomendado nombre, '
      + 'empresa, contacto (mail o teléfono) y nota. Queda como negocio nuevo en el pipeline de quien lo tiene, como desde la pantalla.',
    inputSchema: {
      type: 'object',
      properties: { referidor_id: ID, nombre: { type: 'string' }, empresa: { type: 'string' }, contacto: { type: 'string' }, nota: { type: 'string' } },
      required: ['referidor_id'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/referidos', { body: a }),
  },
  {
    name: 'grupo_empresas',
    description: 'El grupo de una empresa (las sucursales o razones sociales que van juntas) y sus relacionadas. Con `registros` = deal u order, los '
      + 'negocios o pedidos de todo el grupo.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: ID, registros: { type: 'string', enum: ['deal', 'order'] } }, required: ['company_id'] },
    run: (a, ctx, env, _b, exec) => a.registros
      ? llamarApi(env, ctx, exec, 'GET', `/grupos/empresa/${Number(a.company_id)}/registros`, { query: { tipo: a.registros } })
      : llamarApi(env, ctx, exec, 'GET', `/grupos/empresa/${Number(a.company_id)}`),
  },
  {
    name: 'grupo_empresas_cambiar',
    description: 'Juntar dos empresas en un grupo o separarlas (accion junto o aparte, con `con` = la otra empresa), dejar de relacionarlas '
      + '(quitar), o renombrar el grupo (renombrar, con grupo_id y nombre).',
    inputSchema: {
      type: 'object',
      properties: { accion: { type: 'string', enum: ['junto', 'aparte', 'quitar', 'renombrar'] }, company_id: ID, con: ID, grupo_id: ID, nombre: { type: 'string' } },
      required: ['accion'],
    },
    run: (a, ctx, env, _b, exec) => {
      if (a.accion === 'renombrar') return llamarApi(env, ctx, exec, 'PATCH', `/grupos/${Number(a.grupo_id)}`, { body: { nombre: a.nombre } });
      if (a.accion === 'quitar') return llamarApi(env, ctx, exec, 'DELETE', `/grupos/empresa/${Number(a.company_id)}`, { body: { con: a.con } });
      return llamarApi(env, ctx, exec, 'PUT', `/grupos/empresa/${Number(a.company_id)}`, { body: { con: a.con, modo: a.accion } });
    },
  },
  {
    name: 'bocetos',
    description: 'Los bocetos de un negocio o pedido (y, en un pedido, los de sus negocios), con estado (para_aprobar, aprobado), tipo y producto. '
      + 'Se suben desde la pantalla.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/bocetos`),
  },
  {
    name: 'boceto_cambiar',
    description: 'Cambiar un boceto: estado (para_aprobar o aprobado; aprobado en un pedido sale a ClickUp), tipo (referencia o tecnico), producto '
      + 'y producto_nombre. Con `usar_en` (id de un pedido), lo usa en ese pedido.',
    inputSchema: {
      type: 'object',
      properties: { id: ID, estado: { type: 'string' }, tipo: { type: 'string' }, producto: { type: ['string', 'null'] }, producto_nombre: { type: ['string', 'null'] }, usar_en: ID },
      required: ['id'],
    },
    run: ({ id, usar_en, ...b }, ctx, env, _b, exec) => usar_en
      ? llamarApi(env, ctx, exec, 'POST', `/bocetos/${Number(id)}/usar`, { body: { order_id: usar_en, producto: b.producto, producto_nombre: b.producto_nombre } })
      : llamarApi(env, ctx, exec, 'PATCH', `/bocetos/${Number(id)}`, { body: b }),
  },
  {
    name: 'logos',
    description: 'Los logos de la empresa de una ficha y, en un negocio o pedido, cuál se eligió para cada producto. Se suben desde la pantalla.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/records/${tipoDe(a.type)}/${Number(a.id)}/logos`),
  },
  {
    name: 'logo_cambiar',
    description: 'Elegir el logo de un producto de un negocio o pedido (type, id, producto, logo_id; null = el principal; en un pedido sale a '
      + 'ClickUp), o cambiar un logo de la empresa (logo_id con etiqueta o principal: true).',
    inputSchema: {
      type: 'object',
      properties: { type: TIPO, id: ID, producto: { type: 'string' }, logo_id: { type: ['number', 'null'] }, etiqueta: { type: ['string', 'null'] }, principal: { type: 'boolean' } },
    },
    run: (a, ctx, env, _b, exec) => a.producto
      ? llamarApi(env, ctx, exec, 'PUT', `/records/${tipoDe(a.type)}/${Number(a.id)}/logos/producto`, { body: { producto: a.producto, logo_id: a.logo_id ?? null } })
      : llamarApi(env, ctx, exec, 'PATCH', `/logos/${Number(a.logo_id)}`, { body: { etiqueta: a.etiqueta, principal: a.principal } }),
  },
  {
    name: 'notas_de_producto',
    description: 'Lo que pasó con productos de importador (notas atadas al SKU: serigrafía, bordado, calidad…, con gravedad info, ojo o no). Con '
      + '`sku`, la ficha del producto con sus notas; si no, los productos con notas (filtros q, tipo, gravedad, archivadas). Con `vendidos`, los '
      + 'productos vendidos (totales, sin clientes ni precios).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { sku: { type: 'string' }, q: { type: 'string' }, tipo: { type: 'string' }, gravedad: { type: 'string' }, archivadas: { type: 'boolean' }, vendidos: { type: 'boolean' }, orden: { type: 'string' } },
    },
    run: (a, ctx, env, _b, exec) => a.sku ? llamarApi(env, ctx, exec, 'GET', `/productos/sku/${encodeURIComponent(a.sku)}`)
      : a.vendidos ? llamarApi(env, ctx, exec, 'GET', '/productos/vendidos', { query: { q: a.q, orden: a.orden } })
        : llamarApi(env, ctx, exec, 'GET', '/productos/notas', { query: { q: a.q, tipo: a.tipo, gravedad: a.gravedad, archivadas: a.archivadas ? '1' : undefined } }),
  },
  {
    name: 'nota_de_producto',
    description: 'Escribir una nota de producto (Producción y administradores): sku, texto, tipo (serigrafia, bordado, laser, tampografia, '
      + 'sublimacion, calidad, tinta, otro), gravedad (info, ojo, no), todos_colores, record_id y task_id. Con `id`, la cambia (el texto, solo '
      + 'quien la escribió o un administrador) o la archiva (archivada: true). Las fotos se suben desde la pantalla.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID, sku: { type: 'string' }, texto: { type: 'string' }, tipo: { type: 'string' }, gravedad: { type: 'string' },
        todos_colores: { type: 'boolean' }, record_id: ID, task_id: { type: 'string' }, producto: { type: 'string' }, archivada: { type: 'boolean' },
      },
    },
    run: ({ id, sku, ...b }, ctx, env, _b, exec) => id
      ? llamarApi(env, ctx, exec, 'PATCH', `/productos/notas/${Number(id)}`, { body: b })
      : llamarApi(env, ctx, exec, 'POST', `/productos/sku/${encodeURIComponent(String(sku ?? ''))}/notas`, { body: b }),
  },
  {
    name: 'clonar_registro',
    description: 'Clonar un negocio, pedido, empresa o contacto (como «Clonar» de la ficha): mismos datos y asociaciones con contactos y empresas; '
      + 'un negocio vuelve a la primera etapa abierta, sin fecha ni motivo de cierre.',
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/${Number(a.id)}/clone`),
  },
  {
    name: 'editar_en_lote',
    description: 'Lo mismo que la selección de la lista: hasta 200 registros de un tipo por vez, para cambiarles propiedades (props) o crearles '
      + 'una tarea a cada uno (task: subject con {nombre}, due_at, task_type, priority, body, owner record|me). Cada uno pasa por los mismos '
      + 'permisos que de a uno; devuelve cuántos se cambiaron y cuáles no, con el motivo.',
    inputSchema: {
      type: 'object',
      properties: { type: TIPO, ids: { type: 'array', items: { type: 'number' } }, props: { type: 'object' }, task: { type: 'object' } },
      required: ['type', 'ids'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/batch`, { body: { ids: a.ids, props: a.props, task: a.task } }),
  },
  {
    name: 'archivar_registro',
    description: 'Archivar un registro (lo saca de las listas; se puede restaurar) o restaurarlo (restaurar: true). Administradores y managers.',
    inputSchema: { type: 'object', properties: { type: TIPO, id: ID, restaurar: { type: 'boolean' } }, required: ['type', 'id'] },
    run: (a, ctx, env, _b, exec) => a.restaurar
      ? llamarApi(env, ctx, exec, 'POST', `/records/${tipoDe(a.type)}/${Number(a.id)}/restore`)
      : llamarApi(env, ctx, exec, 'DELETE', `/records/${tipoDe(a.type)}/${Number(a.id)}`),
  },
];
