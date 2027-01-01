import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Intermediarios de compra desde Claude (docs/INTERMEDIARIOS.md), por las rutas de la pantalla (mcpPuente.ts): mismos
// permisos. Marcar una empresa como intermediario es la propiedad «intermediario» (update_record).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const ID = { type: 'number' };

export const INTERMEDIARIOS_TOOLS: Tool[] = [
  {
    name: 'intermediarios',
    description: 'Intermediarios de compra (agencias que compran a nombre de marcas; no son un grupo). Sin argumentos: la lista que baja el tablero '
      + '(cada intermediario y cada pedido de Finnegans con su cliente final). Con `company_id`: si esa empresa es intermediario, las marcas que '
      + 'compran por ella con sus negocios y pedidos; si es una marca, por qué intermediarios también compra.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: ID } },
    run: (a, ctx, env, _b, exec) => (a.company_id
      ? llamarApi(env, ctx, exec, 'GET', `/intermediarios/empresa/${Number(a.company_id)}`)
      : llamarApi(env, ctx, exec, 'GET', '/intermediarios/lista')),
  },
  {
    name: 'cliente_final_negocio',
    description: 'Ver o cambiar el «Cliente final» de un negocio de un intermediario de compra: la empresa (marca) para la que compra. '
      + 'Sin `cliente_final_id` solo lo muestra; con null lo quita. El cliente final no puede ser otro intermediario.',
    inputSchema: { type: 'object', properties: { deal_id: ID, cliente_final_id: { type: ['number', 'null'] } }, required: ['deal_id'] },
    run: (a, ctx, env, _b, exec) => (a.cliente_final_id === undefined
      ? llamarApi(env, ctx, exec, 'GET', `/intermediarios/negocio/${Number(a.deal_id)}`)
      : llamarApi(env, ctx, exec, 'PUT', `/intermediarios/negocio/${Number(a.deal_id)}`, { body: { cliente_final_id: a.cliente_final_id } })),
  },
  {
    name: 'cliente_final_pedido',
    description: 'Ver o cambiar el cliente final de un pedido de Finnegans de un intermediario, por N° de PDV (sirve también para pedidos '
      + 'viejos que no están en el Hub: ahí hay que decir `intermediario_id`). Sin `cliente_final_id` solo lo muestra; con null lo quita '
      + '(el pedido vuelve a tomar el de su negocio). `importe` (neto sin IVA) y `fecha` solo si el pedido no está en el Hub.',
    inputSchema: {
      type: 'object',
      properties: { pdv: { type: 'string' }, cliente_final_id: { type: ['number', 'null'] }, intermediario_id: ID, importe: ID, fecha: { type: 'string' }, nota: { type: 'string' } },
      required: ['pdv'],
    },
    run: (a, ctx, env, _b, exec) => (a.cliente_final_id === undefined
      ? llamarApi(env, ctx, exec, 'GET', `/intermediarios/pedido/${encodeURIComponent(String(a.pdv))}`)
      : llamarApi(env, ctx, exec, 'PUT', `/intermediarios/pedido/${encodeURIComponent(String(a.pdv))}`,
        { body: { cliente_final_id: a.cliente_final_id, intermediario_id: a.intermediario_id, importe: a.importe, fecha: a.fecha, nota: a.nota } })),
  },
];
