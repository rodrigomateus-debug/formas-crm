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
      + 'produccion (el Inicio de Producción: pedidos, cumplimiento de lo pactado y tiempos de entrega; en «etapas», el monto de «entregado_parcial» es solo lo que falta entregar) o rendimiento (km y tiempo de los recorridos de los choferes). '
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
  {
    // «EOS - KPIs» del Inicio comercial (eos.ts, 17/12/2026), por la misma ruta que la pantalla.
    name: 'kpis_eos',
    description: 'Los «EOS - KPIs» del Inicio comercial de Formas Shop, NoEstrés y Corporate, un bloque por unidad: estimación de ventas de los próximos 7 días '
      + '(negocios abiertos × chance de ganarlos en 7 días según los parecidos del último año por etapa y tiempo quieto; sin monto, el ticket típico; '
      + 'sin los montos atípicos por IQR), pedidos y ventas $ (sin IVA) de los últimos 7 días por fecha del pedido en Finnegans, y los de la semana anterior. '
      + 'owner: id de usuario, "me", "equipo" (la unidad que gerencia; es el default para la gerencia) o "all" (todo el equipo, admin y Dirección; default "me"). '
      + 'unidades: shop, noestres, corporate (separadas por coma; default: las de la persona). '
      + 'Ventas ve lo suyo (el back office, también lo de quienes atiende); la gerencia, todo su equipo o alguien de él; admin y Dirección, de cualquiera. Marketing y Producción no.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { owner: { anyOf: [{ type: 'integer' }, { type: 'string' }] }, unidades: { type: 'string' } },
    },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/dashboard/eos', { query: { owner: a.owner, unidades: a.unidades } }),
  },
  {
    // «EOS - KPIs» del Inicio de Producción (eosProduccion.ts, 17/12/2026), por la misma ruta que la pantalla.
    name: 'kpis_eos_produccion',
    description: 'Los «EOS - KPIs» del Inicio de Producción: pedidos e ítems en producción asignados a la persona (Asignado de Producción), '
      + 'pedidos en producción de Formas Shop, NoEstrés y Corporate (total y los asignados a la persona), pedidos nuevos de los últimos 7 días, '
      + 'pedidos en producción con menos de 10 días hábiles entre la creación y la fecha pactada, y entregados en los últimos 7 días. '
      + 'persona: id de usuario o "me" (default); solo administradores y Dirección eligen a otra persona. Producción, Logística, admin y Dirección; Ventas y Marketing no.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { persona: { anyOf: [{ type: 'integer' }, { type: 'string' }] } } },
    run: (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/dashboard/eos-produccion', { query: { persona: a.persona } }),
  },
];
