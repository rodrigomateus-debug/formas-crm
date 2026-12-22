import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Calendario y Darwin desde Claude (plan «todo el Hub desde Claude», 04/12/2026; calendar.ts y darwin.ts). Por las rutas
// de la pantalla (mcpPuente.ts), con los mismos permisos: agendar una reunión desde la ficha lo hacen administradores,
// managers y miembros (no «Solo mira»), en su propio Google Calendar; el estado de Darwin lo mira cualquiera y resumir a
// mano lo pendiente es de administradores. Conectar Darwin y la configuración del calendario quedan en Configuración.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const CALENDARIO_TOOLS: Tool[] = [
  {
    name: 'agendar_reunion',
    description: 'Agendar una reunión en tu Google Calendar, como el botón de la ficha: título (subject), comienzo y fin (ISO con zona, ej. '
      + '2026-12-10T15:00:00-03:00), invitados (mails), si lleva Meet, lugar y los registros del Hub a los que queda vinculada (links: ids). Google '
      + 'les manda la invitación a los invitados, así que confirmá con la persona antes de agendar. Queda registrada como reunión en las fichas.',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string' }, body: { type: 'string', description: 'Descripción del evento.' },
        start: { type: 'string' }, end: { type: 'string' },
        attendees: { type: 'array', items: { type: 'string' } },
        meet: { type: 'boolean' }, location: { type: 'string' },
        links: { type: 'array', items: { type: 'number' }, description: 'Ids de contactos, empresas, negocios o pedidos.' },
      },
      required: ['subject', 'start', 'end', 'attendees'],
    },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/calendar/reunion', { body: a }),
  },
  {
    name: 'darwin_estado',
    description: 'Cómo viene Darwin (el WhatsApp con IA): eventos de las últimas 24 h, último evento, conversaciones por resumir, resumidas, sin '
      + 'contacto y con error, consultas guardadas y si el aviso de Darwin al Hub está conectado.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/darwin/estado'),
  },
  {
    name: 'darwin_resumir',
    description: 'Resumir ya las conversaciones de Darwin que quedaron pendientes (lo hace solo a la madrugada). Solo administradores. `hasta` '
      + '(AAAA-MM-DD): los días anteriores a ese; por defecto, hasta ayer.',
    inputSchema: { type: 'object', properties: { hasta: { type: 'string' } } },
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', '/darwin/resumir', { body: { hasta: a.hasta } }),
  },
];
