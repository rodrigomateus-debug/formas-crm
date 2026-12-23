import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Lo que está en beta, desde Claude (pedido de Rodrigo del 23/12/2026; beta.ts, docs/BETA.md). Por las mismas rutas que la pantalla.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const BETA_TOOLS: Tool[] = [
  {
    name: 'funciones_beta',
    description: 'Qué funciones del Hub están en beta (en prueba: pueden cambiar o fallar). Mirala antes de explicar o usar algo nuevo del Hub, y '
      + 'avisale al usuario si lo que pide está en beta. A los administradores les trae también qué le falta a cada una para darla por terminada '
      + '(`criterios`, con `ok` y `valor`) y si ya cumplió todo (`lista`).',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/beta'),
  },
  {
    name: 'beta_cambiar',
    description: 'Saca una función de beta (`en_beta: false`: la etiqueta desaparece para todos) o la vuelve a poner (true). Solo superadmins y SOLO si el '
      + 'usuario lo pidió para esa función: nunca por tu cuenta, aunque ya cumpla todo. Si le falta algo, lo dice; mandá `igual: true` '
      + 'recién cuando el usuario, sabiendo qué falta, confirma.',
    ver: (u) => u.role === 'admin',
    inputSchema: {
      type: 'object',
      properties: { clave: { type: 'string', description: 'La da funciones_beta.' }, en_beta: { type: 'boolean' }, igual: { type: 'boolean', description: 'Sacarla aunque le falte algo.' } },
      required: ['clave', 'en_beta'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (!a.clave) throw new HttpError(400, 'Falta `clave` (la da funciones_beta).');
      return llamarApi(env, ctx, exec, 'PUT', `/beta/${encodeURIComponent(a.clave)}`, { body: { en_beta: a.en_beta, igual: a.igual } });
    },
  },
];
