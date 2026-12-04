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
      + 'Devuelve no_leidas (cuántas) e items (las últimas, con el registro o la tarea a la que apuntan). no_leidas=true trae solo las sin leer.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { no_leidas: { type: 'boolean' }, limite: { type: 'integer', description: 'Máximo 100 (default 30).' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/notificaciones', { query: { no_leidas: a.no_leidas ? 1 : undefined, limite: a.limite } }),
  },
  {
    name: 'marcar_notificaciones',
    description: 'Marca como leídas las notificaciones del usuario (las de `ids` o, sin ids, todas) o, con leidas=false, las vuelve a dejar sin leer.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' } }, leidas: { type: 'boolean', description: 'Default true.' } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', a.leidas === false ? '/notificaciones/no-leidas' : '/notificaciones/leidas', { body: { ids: a.ids } }),
  },
];
