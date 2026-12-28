import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';
import { vePresencia } from './presencia';

// Quién está usando el Hub ahora, desde Claude (presencia.ts, docs/PRESENCIA.md). Por la misma ruta y con el mismo permiso que la pantalla.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const PRESENCIA_TOOLS: Tool[] = [
  {
    name: 'quien_esta_en_el_hub',
    description: 'Quién está usando el Hub en este momento, lo mismo que las fotos de arriba a la derecha. `abierto`: lo tiene en una pantalla; `activo`: la '
      + 'está tocando (si no, figura ausente: hace unos minutos que no toca nada); `con_claude_hace_min`: lo usó a través de Claude en los últimos minutos. Sirve para saber si alguien está para contestar ahora. `version_vieja`: tiene abierta una pestaña con una versión anterior del Hub; se actualiza sola o el Hub se lo pide en unos minutos (si sigue así mucho rato, que recargue la página). No hay historial ni en qué pantalla está cada uno: '
      + 'si no aparece, solo quiere decir que ahora no lo está usando. No lo uses para controlar horarios.',
    readOnly: true,
    ver: (u) => vePresencia({} as Env, u),
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/presencia'),
  },
];
