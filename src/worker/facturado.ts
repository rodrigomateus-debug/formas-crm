// ¿El pedido está facturado? (pedido de Rodrigo del 07/12/2026: el tag «Sin facturar» de Pedidos, sin falsos positivos.)
// Sale de lo que Finnegans dice que falta facturar (`importe_por_facturar`, scripts/pedidos-totales.mjs: el menor entre lo
// pendiente del pedido y sus remitos y el neto menos todo lo facturado al pedido, notas de crédito incluidas; lo trae cada hora
// y desde 2023 una vez por día). Sin ese dato (pedido sin PDV de Finnegans o que todavía no cruzó) o anulado: no se marca,
// porque no saber no es lo mismo que no estar facturado.
// - sin_facturar: falta facturar el pedido entero (no tiene factura y lo que falta es todo el total).
// - en_parte: tiene alguna factura y todavía queda algo por facturar.
// La misma regla está en web/src/lib.tsx (facturacionPedido); si cambia acá, cambia allá.
export type EstadoFacturacion = 'sin_facturar' | 'en_parte' | null;
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function facturacionPedido(p: Record<string, unknown>): EstadoFacturacion {
  if (p.hs_pipeline_stage === ANULADO) return null;
  const pf = num(p.importe_por_facturar);
  if (pf == null || pf <= 0) return null;
  const total = num(p.hs_total_price);
  const algoFacturado = !!p.factura_numero || (total != null && pf < total - 1);
  return algoFacturado ? 'en_parte' : 'sin_facturar';
}
