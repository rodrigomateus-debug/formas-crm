import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Producción desde Claude (produccion.ts). Pasa por las mismas rutas que la pantalla (mcpPuente.ts), así que valen los
// mismos perfiles: Ventas y Marketing no tienen Producción; el resto, como en la ficha de la empresa.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

export const PRODUCCION_TOOLS: Tool[] = [
  {
    name: 'produccion_de_empresa',
    description: 'Lo que está en producción en un proveedor o un impresor (empresa del CRM): cada artículo abierto con su PDV, cliente, estado, cantidad, '
      + 'fechas de ingreso y retiro y si la empresa está como proveedor o impresor. No está en los perfiles Ventas ni Marketing.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { company_id: { type: 'integer', description: 'id de la empresa (proveedor o impresor).' } }, required: ['company_id'] },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', `/records/company/${Number(a.company_id)}/produccion`),
  },
];
