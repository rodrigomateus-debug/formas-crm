import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Prioridades desde Claude (bandeja.ts): por las mismas rutas que la app, con los mismos permisos (mcpPuente.ts).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const CLAVE = { type: 'string', description: 'La clave de la tarea, como la devuelve `bandeja` («tarea:123»).' };

export const BANDEJA_TOOLS: Tool[] = [
  {
    name: 'bandeja',
    description: 'Pendientes de quien usa el conector, por urgencia (lo mismo que la app /prioridades): sus tareas abiertas vencidas o de los próximos 7 días '
      + '(también las que colabora) y los WhatsApp de Darwin de sus clientes sin contestar hace más de 24 horas. Cada ítem trae `semaforo` '
      + '(rojo: vencida, vence hoy o cliente esperando; amarillo: vence en 1 a 3 días hábiles; verde: después), `detalle`, `acciones`, '
      + '`recomendada` (clave de la acción) con `recomendacion`, y `link`. Un WhatsApp sale solo cuando le contestan en Darwin.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, base, exec) => {
      const r = await llamarApi(env, ctx, exec, 'GET', '/bandeja');
      for (const it of r.items ?? []) if (typeof it.link === 'string' && it.link.startsWith('/')) it.link = `${base}${it.link}`;
      return r;
    },
  },
  {
    name: 'bandeja_posponer',
    description: 'Pospone una tarea de `bandeja` moviéndole el vencimiento en Tareas. '
      + '`hasta`: «manana» (el próximo día hábil, por defecto), «lunes» o una fecha YYYY-MM-DD; queda para las 9.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, hasta: { type: 'string' } }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/posponer', { body: { clave: a.clave, hasta: a.hasta } }),
  },
  {
    name: 'bandeja_borrador',
    description: 'Para una tarea de `bandeja` con la acción `mail`: Claude escribe el mail al cliente (asunto y texto) con lo último que se habló. '
      + 'No manda nada. Mostráselo a la persona antes de `bandeja_mandar`.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/borrador', { body: { clave: a.clave } }),
  },
  {
    name: 'bandeja_mandar',
    description: 'Manda el mail de una tarea de `bandeja` al cliente desde la casilla de la persona, lo deja en la ficha y completa la tarea. '
      + 'Solo después de que la persona apruebe el asunto y el texto.',
    inputSchema: { type: 'object', properties: { clave: CLAVE, asunto: { type: 'string' }, texto: { type: 'string' } }, required: ['clave', 'asunto', 'texto'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/mandar', { body: { clave: a.clave, asunto: a.asunto, texto: a.texto } }),
  },
  {
    name: 'bandeja_resolver',
    description: 'Da por hecha una tarea de `bandeja` (la completa en Tareas). Solo cuando la persona confirme que ya la hizo.',
    inputSchema: { type: 'object', properties: { clave: CLAVE }, required: ['clave'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/bandeja/resolver', { body: { clave: a.clave } }),
  },
];
