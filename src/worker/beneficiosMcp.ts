import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { puedeBeneficios } from './beneficios';
import { llamarApi, type Exec } from './mcpPuente';

// Beneficios al personal, desde Claude (beneficios.ts, docs/BENEFICIOS.md). Por las mismas rutas que la pantalla.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const BENEFICIOS_TOOLS: Tool[] = [
  {
    name: 'beneficios_personal',
    description: 'Beneficios al personal: los pedidos de quienes trabajan en la empresa, que compran productos sin logo a precio diferenciado. Siguen el proceso, '
      + 'pero no llevan comercial ni cuentan como ventas. Trae los `a_confirmar` (parecen de alguien de la casa y falta que una persona lo diga, con el motivo), '
      + 'cuántos hay y la lista de `personas` con la que el Hub los reconoce. Son datos personales: mostrá solo lo que te pidan. Para listar los pedidos, search_records '
      + 'de order con tipo_de_pedido «BENEFICIOS AL PERSONAL». Administradores y Back office.',
    readOnly: true, ver: puedeBeneficios,
    inputSchema: { type: 'object', properties: {} },
    run: (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/beneficios'),
  },
  {
    name: 'beneficios_pedidos',
    description: 'Pone pedidos en Beneficios al personal (`beneficio: true`: quedan sin comercial y fuera de ventas) o los saca (false: vuelven como estaban, con el '
      + 'comercial que tenían). Hasta 40 por vez. Solo si el usuario lo pidió para esos pedidos. Sus productos pasan a «Va sin logo», salvo los que tienen boceto, logo '
      + 'elegido o costo de logo; si el pedido lleva logo y no figura, `con_logo: true`. Devuelve los hechos y los que no se pudo, con el motivo.',
    ver: puedeBeneficios,
    inputSchema: { type: 'object', properties: {
      pedidos: { type: 'array', maxItems: 40, items: { type: ['integer', 'string'] }, description: 'Ids del Hub o pedidos de Finnegans («PEDVTASTP - 31277»).' },
      beneficio: { type: 'boolean' }, con_logo: { type: 'boolean' }, motivo: { type: 'string', description: 'Por qué, si hace falta. Sin documentos ni datos personales.' } }, required: ['pedidos', 'beneficio'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', '/beneficios/pedidos', { body: a }),
  },
  {
    name: 'beneficios_personas',
    description: 'La lista de quienes trabajan en la empresa, con la que el Hub reconoce solo sus pedidos nuevos. accion guardar: `personas` [{nombre, doc (DNI o CUIL), desde, hasta}] '
      + '(fechas AAAA-MM-DD; quien ya está se actualiza por su documento; `hasta` es cuándo se fue y sus pedidos anteriores no cambian). accion quitar: `id`. '
      + 'Cargar a alguien no cambia los pedidos que ya estaban: esos, con beneficios_pedidos.',
    ver: puedeBeneficios,
    inputSchema: { type: 'object', properties: { accion: { type: 'string', enum: ['guardar', 'quitar'] }, id: { type: 'integer' },
      personas: { type: 'array', maxItems: 500, items: { type: 'object', properties: { id: { type: 'integer' }, nombre: { type: 'string' }, doc: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' } }, required: ['nombre'] } } }, required: ['accion'] },
    run: (a, ctx, env, _base, exec) => {
      if (a.accion === 'quitar') { if (!a.id) throw new HttpError(400, 'Falta `id`.'); return llamarApi(env, ctx, exec, 'DELETE', `/beneficios/personas/${Number(a.id)}`); }
      return llamarApi(env, ctx, exec, 'POST', '/beneficios/personas', { body: { personas: a.personas } });
    },
  },
];
