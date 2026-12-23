import { ETAPA_ANTICIPO, ETAPA_BOCETO, nombreEtapaPedido, BOCETO_CORPORATE } from './etapasPedido';

// El estado de ventas en los productos que Producción todavía no movió (pedido de Ro del 22/12/2026: «¿por qué arrancan en
// PDV los ítems?»). Adentro siguen en «ingreso de pedido» o «pdv» (de eso dependen «Para avanzar», los avisos, la
// asignación automática, el Cronograma y los cambios de Finnegans); lo que se muestra es el estado del pedido en ventas:
// «Pedido confirmado», «$ Pendiente de Anticipo», «Pendiente Boceto Digital» («Pendiente de boceto u OC» en Corporate) o
// «Listo para producción». Cuando Producción mueve el producto, su estado es el de Producción.
//
// No importa records.ts ni produccion.ts (que se importan entre sí): los ids van copiados, como en etapasPedido.ts.
const ETAPA_CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';

export const SIN_ARRANCAR = ['ingreso de pedido', 'pdv'];
export const PEDIDO_CONFIRMADO = 'pedido confirmado';
export const PENDIENTE_ANTICIPO = 'pendiente de anticipo';
export const BOCETO_DIGITAL = 'pendiente boceto digital';
export const BOCETO_OC = 'pendiente de boceto u oc';
export const LISTO_PRODUCCION = 'listo para producción';
// Los que esperan a ventas: se ven, pero no se eligen en Producción (los cambia ventas, en el pedido).
export const ESPERAN_VENTAS = [PEDIDO_CONFIRMADO, PENDIENTE_ANTICIPO, BOCETO_DIGITAL, BOCETO_OC];

// `de_ventas`: no se elige. Los que esperan van en gris; «Listo para producción», que es lo que Producción tiene que tomar,
// con el violeta que tiene en Pedidos (.etapa.listo-produccion).
export interface EstadoLista { status: string; color: string; type: string; de_ventas?: true }
const GRIS = '#8a94a6';
const DE_VENTAS: EstadoLista[] = [
  ...ESPERAN_VENTAS.map((status) => ({ status, color: GRIS, type: 'open', de_ventas: true as const })),
  { status: LISTO_PRODUCCION, color: '#6a4fc4', type: 'unstarted' },
];

const limpio = (e: string | null | undefined) => String(e ?? '').toLowerCase().trim();

// Cómo se ve un estado guardado, según la etapa del pedido y su unidad. Con el pedido ya en producción (otros productos
// arrancaron, o este se movió y volvió atrás) ventas ya lo pasó: «Listo para producción». Sin pedido, por el guardado.
export function estadoVisible(estado: string, etapa: string | null | undefined, unidad: string | null | undefined): string {
  const e = limpio(estado);
  if (!SIN_ARRANCAR.includes(e)) return estado;
  if (etapa === ETAPA_CONFIRMADO) return PEDIDO_CONFIRMADO;
  if (etapa === ETAPA_ANTICIPO) return PENDIENTE_ANTICIPO;
  if (etapa === ETAPA_BOCETO) return nombreEtapaPedido(etapa, '', [unidad]) === BOCETO_CORPORATE ? BOCETO_OC : BOCETO_DIGITAL;
  if (etapa) return LISTO_PRODUCCION;
  return e === 'pdv' ? LISTO_PRODUCCION : PEDIDO_CONFIRMADO;
}
// ¿El pedido sigue esperando a ventas (todavía no pasó a «Listo para producción»)?
export const esperaVentas = (etapa: string | null | undefined) => !!etapa && [ETAPA_CONFIRMADO, ETAPA_ANTICIPO, ETAPA_BOCETO].includes(etapa);

// La lista de estados que se ve: primero los de ventas, después los de Producción. Los guardados que no se muestran
// («ingreso de pedido», «pdv») no están.
export function estadosVisibles(estados: Array<{ status: string; color: string; type: string }>): EstadoLista[] {
  const fuera = [...SIN_ARRANCAR, ...DE_VENTAS.map((e) => e.status)];
  return [...DE_VENTAS, ...estados.filter((e) => !fuera.includes(limpio(e.status)))];
}
export const colorVisible = (estado: string | null | undefined, estados: Array<{ status: string; color: string }>) =>
  [...DE_VENTAS, ...estados].find((e) => e.status === limpio(estado))?.color ?? null;

// «3 pdv · 1 entregados» (detalle_produccion del pedido) para leer: el pedido ya dice su etapa, así que lo que Producción
// no movió va como «sin arrancar». La misma regla está en web/src/pages/PropBoard.tsx.
export const detalleLegible = (d: unknown) => (typeof d === 'string' ? d.replace(/(\d+) (?:ingreso de pedido|pdv)(?= ·|$)/g, '$1 sin arrancar') : null);
