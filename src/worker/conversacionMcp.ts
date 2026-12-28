import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { getRow } from './records';
import { llamarApi, type Exec } from './mcpPuente';

// La conversación interna de las fichas y los comentarios de las tareas desde Claude (PR 2 del plan «todo el Hub desde
// Claude», 04/12/2026; conversacion.ts, tareas.ts, docs/CONVERSACION.md). Por las rutas de la pantalla (mcpPuente.ts): cada
// uno ve la conversación de las fichas que ve, escribe donde puede escribir y edita o borra solo sus mensajes. Todos los
// perfiles; «Solo mira» lee pero no escribe.
// Chat interno de los pedidos (10/12/2026): mensajes con `interno: true` que solo ven, escriben y cuentan Producción,
// Logística y admin (alcance.ts, equipoInterno). Las mismas rutas de la pantalla los filtran: el Claude de un comercial o de
// Back office no los ve ni los puede escribir.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const REGISTRO = { type: 'integer', description: 'id del contacto, empresa, negocio o pedido.' };
// La ruta de la ficha con su tipo real: así valen los controles de la pantalla por tipo (perfil Ventas, Marketing).
const ficha = async (env: Env, id: unknown) => {
  const row = await getRow(env.DB, Number(id));
  return `/records/${row.object_type}/${row.id}/conversacion`;
};

export const CONVERSACION_TOOLS: Tool[] = [
  {
    name: 'conversacion_ficha',
    description: 'La conversación interna del equipo en la ficha de un contacto, empresa, negocio o pedido (el chat de la ficha, con @menciones, reacciones y '
      + 'la actividad entremezclada). desde: solo lo posterior a esa fecha ISO. limite: cuántos mensajes (default 50, máximo 500). '
      + 'En pedidos, a Producción, Logística y admin también les trae el chat interno: los mensajes con interno=true (los comerciales y Back office no los ven; '
      + 'no los cuentes ni los resumas para ellos). Los adjuntos ya cargados en un producto (boceto o logo, con «Cargar en un producto» o '
      + 'subidos al producto con el mismo nombre y tamaño) traen `asignado`: [{como: boceto|logo, producto, producto_nombre, estado}] (también en '
      + '`asignados`, por id de adjunto). Es la marquita verde de la pantalla (cargarlo en un producto se hace desde la pantalla o, si es uno de usados_antes, con cargar_usado_antes).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: REGISTRO, desde: { type: 'string' }, limite: { type: 'integer' } }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', await ficha(env, a.id), { query: { desde: a.desde, limite: a.limite ?? 50 } }),
  },
  {
    name: 'escribir_en_ficha',
    description: 'Escribe un mensaje en la conversación interna de una ficha. Para mencionar: @[Nombre](id del usuario) (ver list_users); le llega el aviso. '
      + 'responde_a: id del mensaje al que responde. No es un mail ni un WhatsApp al cliente: lo ve solo el equipo. '
      + 'interno=true (solo pedidos, solo Producción, Logística y admin): va al chat interno, que no ven los comerciales ni Back office; ahí solo se puede '
      + 'mencionar a quien es del equipo, y una respuesta queda del mismo lado que el mensaje al que responde.',
    inputSchema: { type: 'object', properties: { id: REGISTRO, texto: { type: 'string' }, responde_a: { type: 'integer' }, interno: { type: 'boolean' } }, required: ['id', 'texto'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', await ficha(env, a.id),
      { body: { body: a.texto, responde_a: a.responde_a ?? null, ...(a.interno ? { interno: true } : {}) } }),
  },
  {
    name: 'usados_antes',
    description: 'Los logos y bocetos que ya se hicieron para la empresa de un pedido o negocio (los logos de la empresa, los bocetos de sus pedidos y negocios, también los de este, y los '
      + 'archivos con «logo», «boceto» o «bto» en el nombre mandados en las otras conversaciones), del más nuevo al más viejo. De cada boceto, solo la última versión. Son sugerencias: no se '
      + 'aplican solos. en_este: ya está en este registro. en_uso: los productos de este registro que lo tienen (usarlo en otro no se lo saca). estado y con_cliente (espera, mandar, cambios): si un boceto '
      + 'no está aprobado, decilo; al usarlo en otro producto sigue sin aprobar. `clave` es la que pide usar_de_antes.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: REGISTRO }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', (await ficha(env, a.id)).replace(/conversacion$/, 'usados-antes')),
  },
  {
    name: 'usar_de_antes',
    description: 'Usa en un pedido o negocio un logo o boceto anterior (`clave` de usados_antes): entra a su conversación como un mensaje con el archivo adjunto, igual que en la '
      + 'pantalla. También manda a la conversación un boceto del mismo registro («boceto:12», de bocetos o bocetos_buscar). texto: el mensaje (opcional; para mencionar, @[Nombre](id)). interno=true: al chat interno. Después, cargar_usado_antes lo asigna a un producto.',
    inputSchema: { type: 'object', properties: { id: REGISTRO, clave: { type: 'string' }, texto: { type: 'string' }, interno: { type: 'boolean' } }, required: ['id', 'clave'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', (await ficha(env, a.id)).replace(/conversacion$/, 'usados-antes'),
      { body: { clave: a.clave, texto: a.texto, ...(a.interno ? { interno: true } : {}) } }),
  },
  {
    name: 'cargar_usado_antes',
    description: 'Asigna a un producto del pedido un adjunto de la conversación («Cargar en un producto»): como boceto, cualquiera (los de `bocetos_sin_asignar` de produccion); como logo, uno que entró con usar_de_antes. adjunto: su id. como: boceto (PDF o imagen; queda aprobado, salvo que el original no lo esté) o '
      + 'logo (si vino de los logos de la empresa; queda elegido para el producto). producto: la clave de productos_logo_boceto. tipo del boceto: tecnico o referencia.',
    inputSchema: {
      type: 'object',
      properties: { id: REGISTRO, adjunto: { type: 'integer' }, como: { type: 'string', enum: ['boceto', 'logo'] }, producto: { type: 'string' }, producto_nombre: { type: 'string' },
        tipo: { type: 'string', enum: ['tecnico', 'referencia'] } },
      required: ['id', 'adjunto', 'como', 'producto'],
    },
    run: async (a, ctx, env, _base, exec) => {
      const base = (await ficha(env, a.id)).replace(/\/conversacion$/, '');
      if (a.como === 'boceto') {
        return llamarApi(env, ctx, exec, 'POST', `${base}/bocetos/desde-adjunto`, { body: { adjunto_id: a.adjunto, producto: a.producto, producto_nombre: a.producto_nombre, tipo: a.tipo } });
      }
      if (a.como !== 'logo') throw new HttpError(400, 'como: boceto o logo.');
      const fila = await env.DB.prepare('SELECT origen FROM mensaje_adjuntos WHERE id = ? AND record_id = ? AND mensaje_id IS NOT NULL').bind(Number(a.adjunto), Number(a.id)).first<{ origen: string | null }>();
      const logo = fila?.origen?.match(/^logo:(\d+)$/)?.[1];
      if (!logo) throw new HttpError(400, 'Ese adjunto no salió de los logos de la empresa: cargalo como logo desde la pantalla («Cargar en un producto»).');
      return llamarApi(env, ctx, exec, 'PUT', `${base}/logos/producto`, { body: { producto: a.producto, producto_nombre: a.producto_nombre, logo_id: Number(logo) } });
    },
  },
  {
    name: 'mensaje_ficha',
    description: 'Un mensaje de la conversación de una ficha. accion: editar (`texto`; solo los propios), borrar (solo los propios) o reaccionar (`emoji`; '
      + 'el mismo emoji otra vez la saca).',
    inputSchema: {
      type: 'object',
      properties: { mensaje: { type: 'integer' }, accion: { type: 'string', enum: ['editar', 'borrar', 'reaccionar'] }, texto: { type: 'string' }, emoji: { type: 'string' } },
      required: ['mensaje', 'accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      const id = Number(a.mensaje);
      if (a.accion === 'editar') return llamarApi(env, ctx, exec, 'PATCH', `/mensajes/${id}`, { body: { body: a.texto } });
      if (a.accion === 'borrar') return llamarApi(env, ctx, exec, 'DELETE', `/mensajes/${id}`);
      if (a.accion === 'reaccionar') return llamarApi(env, ctx, exec, 'POST', `/mensajes/${id}/reacciones`, { body: { emoji: a.emoji } });
      throw new HttpError(400, 'accion: editar, borrar o reaccionar.');
    },
  },
  {
    name: 'conversaciones',
    description: 'La bandeja de conversaciones del usuario: las fichas cuya conversación sigue, con el último mensaje y cuántos sin leer. no_leidas=true: solo las que tienen algo sin leer. '
      + 'Para Producción, Logística y admin, no_leidos incluye el chat interno y internos_no_leidos dice cuántos son de ahí.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { no_leidas: { type: 'boolean' }, limite: { type: 'integer' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/conversaciones', { query: { no_leidas: a.no_leidas ? 1 : undefined, limite: a.limite } }),
  },
  {
    name: 'marcar_conversacion',
    description: 'La conversación de una ficha, para el usuario: leida (hasta el mensaje `hasta`, o todo), no_leida, seguir o dejar_de_seguir (deja de aparecer en su bandeja). '
      + 'interno=true con leida: marca leído el chat interno del pedido (se lee aparte; solo Producción, Logística y admin).',
    inputSchema: {
      type: 'object',
      properties: { id: REGISTRO, accion: { type: 'string', enum: ['leida', 'no_leida', 'seguir', 'dejar_de_seguir'] }, hasta: { type: 'integer' }, interno: { type: 'boolean' } },
      required: ['id', 'accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      const ruta = await ficha(env, a.id);
      if (a.accion === 'leida') {
        // Sin `hasta`: hasta el último mensaje de hoy (no un número enorme, que dejaría leídos los que lleguen después).
        const hasta = a.hasta ?? (await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM mensajes WHERE record_id = ? AND interno = ?').bind(Number(a.id), a.interno ? 1 : 0)
          .first<{ id: number }>())?.id ?? 0;
        return llamarApi(env, ctx, exec, 'POST', `${ruta}/leido`, { body: { hasta, ...(a.interno ? { interno: true } : {}) } });
      }
      if (a.accion === 'no_leida') return llamarApi(env, ctx, exec, 'POST', `${ruta}/no-leido`);
      if (a.accion === 'seguir' || a.accion === 'dejar_de_seguir') return llamarApi(env, ctx, exec, 'PUT', `${ruta}/seguir`, { body: { siguiendo: a.accion === 'seguir' } });
      throw new HttpError(400, 'accion: leida, no_leida, seguir o dejar_de_seguir.');
    },
  },
  {
    name: 'chat_interno_pedidos',
    description: 'Los pedidos que tienen chat interno (Producción, Logística y admin): por cada pedido, cuántos mensajes internos tiene y cuántos no leyó el usuario. '
      + 'Es el candado de las tarjetas de Producción y Cronograma. ids: solo esos pedidos. Para cualquier otro perfil devuelve vacío. Para leerlos: conversacion_ficha.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' } } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/conversaciones/internos',
      { query: { ids: Array.isArray(a.ids) && a.ids.length ? a.ids.map(Number).join(',') : undefined } }),
  },
  {
    name: 'comentario_tarea',
    description: 'Un comentario de la conversación de una tarea (para escribir uno nuevo, comment_task). accion: editar (`texto`) o borrar. Solo los propios.',
    inputSchema: { type: 'object', properties: { comentario: { type: 'integer' }, accion: { type: 'string', enum: ['editar', 'borrar'] }, texto: { type: 'string' } }, required: ['comentario', 'accion'] },
    run: (a, ctx, env, _base, exec) => (a.accion === 'borrar'
      ? llamarApi(env, ctx, exec, 'DELETE', `/tarea-comentarios/${Number(a.comentario)}`)
      : llamarApi(env, ctx, exec, 'PATCH', `/tarea-comentarios/${Number(a.comentario)}`, { body: { body: a.texto } })),
  },
  {
    name: 'tarea_leida',
    description: 'Marca leída la conversación de una tarea para el usuario (hasta el comentario `hasta`, o toda).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'id de la tarea' }, hasta: { type: 'integer' } }, required: ['id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/tasks/${Number(a.id)}/leido`, { body: a.hasta != null ? { hasta: a.hasta } : {} }),
  },
];
