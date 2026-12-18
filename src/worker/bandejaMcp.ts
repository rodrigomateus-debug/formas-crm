import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Prioridades desde Claude (bandeja.ts, docs/PRIORIDADES.md). Pasan por las mismas rutas que la pantalla (mcpPuente.ts),
// así tienen los mismos permisos: cada uno ve y maneja su propia bandeja. Depósito no la tiene (api.ts la corta).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const CLAVE = { type: 'string', description: 'La clave del ítem, como la devuelve `bandeja` (por ejemplo «tarea:123» o «whatsapp:abc»).' };

export const BANDEJA_TOOLS: Tool[] = [
  {
    name: 'bandeja',
    description: 'Prioridades: la bandeja de quien usa el conector, ordenada por urgencia. Pestaña Tareas: sus tareas vencidas, de hoy y de los próximos 7 días '
      + '(también las que colabora) y los WhatsApp de Darwin donde un cliente suyo espera respuesta hace más de 24 horas. Cada ítem trae `semaforo` '
      + '(rojo: vencido, vence hoy o un cliente esperando; amarillo: vence en 1 a 3 días hábiles; verde: más adelante), `detalle`, las `acciones` posibles, '
      + 'la `recomendada` (clave de la acción) con `recomendacion` (en palabras) y `por_que`, y `link` (ruta del Hub o la conversación en Darwin). Lo pospuesto o resuelto no aparece hasta que vence o cambia. '
      + 'Para armarle el día a alguien, empezá por acá y proponele la acción recomendada de los rojos.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', '/bandeja');
      // Los links del Hub, completos para abrirlos desde Claude.
      for (const it of r.items ?? []) if (typeof it.link === 'string' && it.link.startsWith('/')) it.link = `${base}${it.link}`;
      return r;
    },
  },
  {
    name: 'bandeja_posponer',
    description: 'Prioridades: pospone un ítem de la bandeja. En una tarea mueve su vencimiento (como en Tareas); en un WhatsApp lo saca de la bandeja hasta esa fecha. '
      + '`hasta`: «manana» (el próximo día hábil, por defecto), «lunes» o una fecha YYYY-MM-DD; queda para las 9. Cuenta cuántas veces se pospuso.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, hasta: { type: 'string' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/posponer', { body: { clave: a.clave, hasta: a.hasta } }),
  },
  {
    name: 'bandeja_resolver',
    description: 'Prioridades: da por hecho un ítem. Una tarea queda completada (como tildarla en Tareas). Un WhatsApp sale de la bandeja como «ya está resuelto» '
      + 'y vuelve solo si el cliente escribe de nuevo. Usalo cuando la persona confirme que ya lo hizo.',
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/resolver', { body: { clave: a.clave } }),
  },
];
