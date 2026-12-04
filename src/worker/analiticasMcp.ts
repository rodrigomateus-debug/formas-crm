import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Analíticas e Inicio desde Claude (PR 5 del plan «todo el Hub desde Claude», 04/12/2026). Por las rutas de la pantalla
// (mcpPuente.ts), así que cada uno ve los mismos números que en su Inicio y en Analíticas: Ventas, los suyos (el back office,
// también los de quienes atiende); Dirección, solo quien tiene la marca «Dirección»; Rendimiento, Logística y admin.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const RUTAS: Record<string, string> = {
  inicio: '/dashboard', vendedora: '/dashboard/vendedora', direccion: '/dashboard/direccion', produccion: '/dashboard/pedidos', rendimiento: '/rendimiento',
};

export const ANALITICAS_TOOLS: Tool[] = [
  {
    name: 'tablero',
    description: 'Los números de los tableros del Hub, como se ven en la pantalla. cual: inicio (negocios del mes, ganados, perdidos, actividad, por persona), '
      + 'vendedora (estimación de la semana y del mes, negocios y pedidos abiertos, producciones en curso), direccion (el tablero de Dirección), '
      + 'produccion (el Inicio de Producción: pedidos, cumplimiento de lo pactado y tiempos de entrega) o rendimiento (km y tiempo de los recorridos de los choferes). '
      + 'Filtros (según el tablero): owner (id de usuario, "me" o "all"), unidades (shop, corporate, noestres; separadas por coma), desde y hasta (AAAA-MM-DD). '
      + 'Para cuentas a medida, report.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        cual: { type: 'string', enum: Object.keys(RUTAS) },
        owner: { anyOf: [{ type: 'integer' }, { type: 'string' }] }, unidades: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' },
      },
      required: ['cual'],
    },
    run: (a, ctx, env, _base, exec) => {
      const ruta = RUTAS[String(a.cual)];
      if (!ruta) throw new HttpError(400, `cual: ${Object.keys(RUTAS).join(', ')}.`);
      return llamarApi(env, ctx, exec, 'GET', ruta, { query: { owner: a.owner, unidades: a.unidades, desde: a.desde, hasta: a.hasta } });
    },
  },
];
