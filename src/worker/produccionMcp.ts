import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Producción desde Claude (produccion.ts). Pasa por las mismas rutas que la pantalla (mcpPuente.ts), así que valen los
// mismos perfiles: Ventas y Marketing no tienen Producción; la editan Producción y los administradores, y solo en las
// unidades que ya se trabajan en el CRM (Configuración → Producción); el resto sigue en ClickUp y el cambio sale a ClickUp.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const PRODUCCION_TOOLS: Tool[] = [
  {
    name: 'produccion',
    description: 'El tablero de Producción: los PDV abiertos con sus artículos (estado, quién los tiene, cantidad, proveedor, impresor y fechas), las personas, '
      + 'las opciones de proveedor e impresor y los estados posibles. Filtros: `buscar` (texto en el PDV, el cliente o el artículo), `pedido` (id del pedido), '
      + '`unidades` (FORMAS SHOP, CORPORATE…), `cerrados` (también los entregados del último mes), `limite` de PDV (default 30). No está en Ventas ni Marketing.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { buscar: { type: 'string' }, pedido: { type: 'integer' }, unidades: { type: 'array', items: { type: 'string' } }, cerrados: { type: 'boolean' }, limite: { type: 'integer' } },
    },
    run: async (a, ctx, env, _base, exec) => {
      const v = await llamarApi(env, ctx, exec, 'GET', '/produccion', { query: { unidades: Array.isArray(a.unidades) ? a.unidades.join(',') : undefined, cerrados: a.cerrados ? 1 : undefined } });
      const texto = String(a.buscar ?? '').toLowerCase();
      let pdvs: Array<Record<string, unknown>> = v.pdvs ?? [];
      if (a.pedido != null) pdvs = pdvs.filter((p) => Number(p.record_id) === Number(a.pedido));
      if (texto) pdvs = pdvs.filter((p) => JSON.stringify(p).toLowerCase().includes(texto));
      const limite = Math.min(Math.max(Number(a.limite) || 30, 1), 200);
      return { ...v, total: pdvs.length, pdvs: pdvs.slice(0, limite) };
    },
  },
  {
    name: 'produccion_editar',
    description: 'Cambia un artículo (o el PDV) en Producción, como en el tablero; el cambio sale a ClickUp. `tarea`: el task_id del artículo (de la herramienta produccion). '
      + 'campo: estado (uno de los estados del tablero), asignados (lista de ids de personas del tablero), proveedor o impresor (option_id), cantidad_controlada, '
      + 'o una fecha (ingreso_proveedor, retiro_proveedor, egreso_impresor, retiro_impresor, ingreso_impresor o entrega_real; AAAA-MM-DD o null). '
      + 'Con `tareas` (lista) cambia todos los talles de un producto a la vez. Solo Producción y administradores.',
    inputSchema: {
      type: 'object',
      properties: { tarea: { type: 'string' }, tareas: { type: 'array', items: { type: 'string' } }, campo: { type: 'string' }, valor: {} },
      required: ['campo'],
    },
    run: (a, ctx, env, _base, exec) => {
      if (Array.isArray(a.tareas) && a.tareas.length) return llamarApi(env, ctx, exec, 'PATCH', '/produccion/grupo', { body: { tareas: a.tareas, campo: a.campo, valor: a.valor ?? null } });
      if (!a.tarea) throw new HttpError(400, 'Falta `tarea` (o `tareas` para todos los talles de un producto).');
      return llamarApi(env, ctx, exec, 'PATCH', `/produccion/${encodeURIComponent(String(a.tarea))}`, { body: { campo: a.campo, valor: a.valor ?? null } });
    },
  },
  {
    name: 'produccion_agregar_pieza',
    description: 'Agrega una pieza a un kit que Producción desglosa (por ejemplo «Taza» dentro de «Kit desayuno»): `kit` es el task_id del artículo del kit. Solo Producción y administradores.',
    inputSchema: { type: 'object', properties: { kit: { type: 'string' }, nombre: { type: 'string' } }, required: ['kit', 'nombre'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'POST', `/produccion/${encodeURIComponent(String(a.kit))}/piezas`, { body: { nombre: a.nombre } }),
  },
  {
    name: 'produccion_de_empresa',
    description: 'Lo que está en producción en un proveedor o un impresor (empresa del CRM): cada artículo abierto con su PDV, cliente, estado, cantidad, '
      + 'fechas de ingreso y retiro y si la empresa está como proveedor o impresor. No está en los perfiles Ventas ni Marketing.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: { type: 'integer', description: 'id de la empresa (proveedor o impresor).' } }, required: ['company_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/records/company/${Number(a.company_id)}/produccion`),
  },
];
