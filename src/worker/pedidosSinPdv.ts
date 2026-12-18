// Qué es un pedido que debería estar en Producción y no está (pedido de Rodrigo del 18/12/2026, PDV 32041). Lo usan
// crearPdvsDelHub (produccionhub.ts), que les arma el PDV, y el chequeo «pedido_sin_pdv» de Salud del Hub (chequeos.ts).
// Sin imports a propósito: produccionhub.ts y produccion.ts se importan entre sí y chequeos.ts arma sus consultas al cargar.

// Las etapas del pedido desde «Listo para producción» (STAGE de clickup.ts, en literal): Listo para producción, En
// producción, Listo para entregar y Entregado parcial.
export const ETAPAS_CON_PRODUCCION = ['3725360f-519b-4b18-a593-494d60a29c9f', '1237498994', '1237498996', 'entregado_parcial'];
export const ETAPA_PRODUCCION_SQL = `COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') IN (${ETAPAS_CON_PRODUCCION.map((e) => `'${e}'`).join(', ')})`;
// Un pedido sin PDV en Producción (sin mirar fechas ni si tiene los datos para armarlo). `r` es el pedido.
export const SIN_PDV_SQL = `r.object_type = 'order' AND r.archived = 0 AND r.merged_into IS NULL
  AND NOT EXISTS (SELECT 1 FROM produccion p WHERE p.record_id = r.id AND p.es_pdv = 1)`;
// El N° de PDV ya tiene su PDV en Producción atado a otro pedido (pasó con el 31537: el PDV quedó en su gemelo «DEMO» de
// FP DEMO). No se arma otro: saldría dos veces. Lo muestra el chequeo para revisarlo a mano.
export const PDV_EN_OTRO_PEDIDO_SQL = `EXISTS (SELECT 1 FROM produccion p2 WHERE p2.es_pdv = 1 AND p2.record_id != r.id
  AND p2.npdv = json_extract(r.props, '$.pdv_finnegans'))`;
