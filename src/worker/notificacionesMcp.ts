import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// La campanita del Hub desde Claude (notificaciones.ts). Pasa por las mismas rutas que la pantalla (mcpPuente.ts):
// cada uno ve y marca solo sus avisos. Todos los perfiles; «Solo mira» puede mirarlas pero no marcarlas (mcp.ts).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const NOTIFICACIONES_TOOLS: Tool[] = [
  {
    name: 'notificaciones',
    description: 'La campanita del Hub del usuario del token: menciones, comentarios en sus tareas y fichas, ideas, documentos leídos, encargos… '
      + 'Devuelve no_leidas (cuántas) e items (las últimas, con el registro o la tarea a la que apuntan). no_leidas=true trae solo las sin leer. '
      + 'productos=true suma a cada aviso de un pedido su N° de PDV y qué productos lleva, con la cantidad (los primeros cinco y cuántos más hay), como en los mails.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { no_leidas: { type: 'boolean' }, limite: { type: 'integer', description: 'Máximo 100 (default 30).' }, productos: { type: 'boolean', description: 'Con los productos de cada PDV.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/notificaciones', { query: { no_leidas: a.no_leidas ? 1 : undefined, limite: a.limite, productos: a.productos ? 1 : undefined } }),
  },
  {
    name: 'marcar_notificaciones',
    description: 'Marca como leídas las notificaciones del usuario (las de `ids` o, sin ids, todas) o, con leidas=false, las vuelve a dejar sin leer.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' } }, leidas: { type: 'boolean', description: 'Default true.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', a.leidas === false ? '/notificaciones/no-leidas' : '/notificaciones/leidas', { body: { ids: a.ids } }),
  },
  {
    name: 'sonido_mensajes',
    description: 'Si el Hub le suena al usuario cuando le llega un mensaje (una conversación que sigue, una mención, una respuesta o un comentario en su tarea), como «Sonido con '
      + 'cada mensaje» de la campanita. Sin `activo` dice cómo está; con activo=true o false lo prende o lo apaga, en todas sus pantallas. Solo el propio.',
    inputSchema: { type: 'object', properties: { activo: { type: 'boolean', description: 'true: suena. false: en silencio. Sin esto, solo consulta.' } } },
    run: (a, ctx, env, _base, exec) => (a.activo === undefined ? llamarApi(env, ctx, exec, 'GET', '/me/sonido') : llamarApi(env, ctx, exec, 'PUT', '/me/sonido', { body: { activo: a.activo } })),
  },
];
