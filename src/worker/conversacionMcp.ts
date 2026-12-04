import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { getRow } from './records';
import { llamarApi, type Exec } from './mcpPuente';

// La conversación interna de las fichas y los comentarios de las tareas desde Claude (PR 2 del plan «todo el Hub desde
// Claude», 04/12/2026; conversacion.ts, tareas.ts, docs/CONVERSACION.md). Por las rutas de la pantalla (mcpPuente.ts): cada
// uno ve la conversación de las fichas que ve, escribe donde puede escribir y edita o borra solo sus mensajes. Todos los
// perfiles; «Solo mira» lee pero no escribe.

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
      + 'la actividad entremezclada). desde: solo lo posterior a esa fecha ISO. limite: cuántos mensajes (default 50, máximo 500).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { id: REGISTRO, desde: { type: 'string' }, limite: { type: 'integer' } }, required: ['id'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', await ficha(env, a.id), { query: { desde: a.desde, limite: a.limite ?? 50 } }),
  },
  {
    name: 'escribir_en_ficha',
    description: 'Escribe un mensaje en la conversación interna de una ficha. Para mencionar: @[Nombre](id del usuario) (ver list_users); le llega el aviso. '
      + 'responde_a: id del mensaje al que responde. No es un mail ni un WhatsApp al cliente: lo ve solo el equipo.',
    inputSchema: { type: 'object', properties: { id: REGISTRO, texto: { type: 'string' }, responde_a: { type: 'integer' } }, required: ['id', 'texto'] },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', await ficha(env, a.id), { body: { body: a.texto, responde_a: a.responde_a ?? null } }),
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
    description: 'La bandeja de conversaciones del usuario: las fichas cuya conversación sigue, con el último mensaje y cuántos sin leer. no_leidas=true: solo las que tienen algo sin leer.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { no_leidas: { type: 'boolean' }, limite: { type: 'integer' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/conversaciones', { query: { no_leidas: a.no_leidas ? 1 : undefined, limite: a.limite } }),
  },
  {
    name: 'marcar_conversacion',
    description: 'La conversación de una ficha, para el usuario: leida (hasta el mensaje `hasta`, o todo), no_leida, seguir o dejar_de_seguir (deja de aparecer en su bandeja).',
    inputSchema: {
      type: 'object',
      properties: { id: REGISTRO, accion: { type: 'string', enum: ['leida', 'no_leida', 'seguir', 'dejar_de_seguir'] }, hasta: { type: 'integer' } },
      required: ['id', 'accion'],
    },
    run: async (a, ctx, env, _base, exec) => {
      const ruta = await ficha(env, a.id);
      if (a.accion === 'leida') {
        // Sin `hasta`: hasta el último mensaje de hoy (no un número enorme, que dejaría leídos los que lleguen después).
        const hasta = a.hasta ?? (await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM mensajes WHERE record_id = ?').bind(Number(a.id)).first<{ id: number }>())?.id ?? 0;
        return llamarApi(env, ctx, exec, 'POST', `${ruta}/leido`, { body: { hasta } });
      }
      if (a.accion === 'no_leida') return llamarApi(env, ctx, exec, 'POST', `${ruta}/no-leido`);
      if (a.accion === 'seguir' || a.accion === 'dejar_de_seguir') return llamarApi(env, ctx, exec, 'PUT', `${ruta}/seguir`, { body: { siguiendo: a.accion === 'seguir' } });
      throw new HttpError(400, 'accion: leida, no_leida, seguir o dejar_de_seguir.');
    },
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
