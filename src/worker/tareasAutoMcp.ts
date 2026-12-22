import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Tareas automáticas desde Claude (tareasAuto.ts). Pasan por las mismas rutas que la pantalla (mcpPuente.ts). Solo
// administradores. Las tareas en sí se miran y cambian con list_tasks, get_task y update_activity.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const admin = (u: User) => u.role === 'admin';

export const TAREAS_AUTO_TOOLS: Tool[] = [
  {
    name: 'tareas_automaticas',
    description: 'Administradores: qué tareas crea el Hub solo (post-entrega, datos para facturar, documentos, referidos, no conformidades, etapas) y las traídas de HubSpot, '
      + 'con cuántas hay de cada una: total, abiertas, vencidas, hechas, cerradas solas y la última creada.',
    readOnly: true,
    ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/tareas-automaticas'),
  },
  {
    name: 'tareas_automaticas_revisar',
    description: 'Administradores: corre ahora la revisión que el Hub hace cada hora. Cierra las «Post-entrega» donde el comercial ya registró el contacto con el cliente '
      + 'y las «Completar datos para facturar» que ya no tienen nada pendiente. En las demás actualiza lo que falta. También pasa a «Por hacer» las tareas en «Stand by» que ya llegaron a su fecha. Devuelve cuántas cerró y cuántas volvieron.',
    ver: admin,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/tareas-automaticas/revisar'),
  },
  {
    name: 'fotos_resena_config',
    description: 'Administradores: la tarea automática «Pedir fotos y reseña» que se crea cuando un pedido pasa a Entregado (por defecto Formas Shop, '
      + 'para Lara de posventa, a los 7 días a las 9). Sin argumentos dice cómo está, quiénes pueden recibirla y las últimas creadas. Con argumentos la cambia: '
      + 'activo (prender/apagar), owner_id (id de list_users; null = la primera persona activa que se llame Lara), dias (1 a 30) y unidades '
      + '(FORMAS SHOP, NO ESTRÉS, CORPORATE, MERCADO LIBRE). Solo cambia las próximas. Donde está prendida, la post-entrega de la vendedora ya no pide la reseña.',
    ver: admin,
    inputSchema: {
      type: 'object',
      properties: {
        activo: { type: 'boolean' }, owner_id: { type: ['integer', 'null'] }, dias: { type: 'integer' },
        unidades: { type: 'array', items: { type: 'string', enum: ['FORMAS SHOP', 'NO ESTRÉS', 'CORPORATE', 'MERCADO LIBRE'] } },
      },
    },
    run: async (a, ctx, env, _base, exec) => {
      const cambio = Object.fromEntries(['activo', 'owner_id', 'dias', 'unidades'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
      return Object.keys(cambio).length
        ? llamarApi(env, ctx, exec, 'PUT', '/tareas-automaticas/fotos-resena', { body: cambio })
        : llamarApi(env, ctx, exec, 'GET', '/tareas-automaticas/fotos-resena');
    },
  },
];
