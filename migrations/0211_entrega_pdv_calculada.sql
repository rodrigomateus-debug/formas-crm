-- La «Entrega real» del PDV se calcula de sus artículos (22/12/2026, src/worker/entregaPdv.ts). Los PDV abiertos que
-- la tenían puesta a mano se emparejan una vez, para arrancar sin diferencias. Los cerrados no se tocan.
-- Los servicios (envío, setup) no cuentan (servicios.ts).

-- 1. Los artículos sin fecha propia, en un PDV con una fecha que no salía de sus artículos: iban con la del PDV (así se ven
--    en el Cronograma) y quedan con ese día.
UPDATE produccion SET entrega_real = (SELECT p.entrega_real FROM produccion p WHERE p.task_id = produccion.pdv_task)
WHERE es_pdv = 0 AND entrega_real IS NULL AND estado NOT IN ('anulado', 'anulada', 'cancelado')
  AND EXISTS (SELECT 1 FROM produccion p WHERE p.task_id = produccion.pdv_task AND p.es_pdv = 1 AND p.entrega_real IS NOT NULL
    AND p.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
    AND p.entrega_real IS NOT (SELECT MAX(h.entrega_real) FROM produccion h WHERE h.pdv_task = p.task_id AND h.es_pdv = 0
      AND h.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
    AND h.task_id NOT IN (SELECT sli.clickup_task FROM line_items sli LEFT JOIN products sp ON sp.code = sli.code WHERE sli.record_id = p.record_id AND sli.clickup_task IS NOT NULL
      AND COALESCE((SELECT lt.tipo FROM line_item_tipos lt WHERE lt.record_id = sli.record_id AND lt.code = sli.code), sp.tipo, 'producto') = 'servicio')));

-- 2. La del PDV, la más alta de lo que falta entregar.
UPDATE produccion SET entrega_real = (SELECT MAX(h.entrega_real) FROM produccion h WHERE h.pdv_task = produccion.task_id AND h.es_pdv = 0
    AND h.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
    AND h.task_id NOT IN (SELECT sli.clickup_task FROM line_items sli LEFT JOIN products sp ON sp.code = sli.code WHERE sli.record_id = produccion.record_id AND sli.clickup_task IS NOT NULL
      AND COALESCE((SELECT lt.tipo FROM line_item_tipos lt WHERE lt.record_id = sli.record_id AND lt.code = sli.code), sp.tipo, 'producto') = 'servicio'))
WHERE es_pdv = 1 AND estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
  AND EXISTS (SELECT 1 FROM produccion h WHERE h.pdv_task = produccion.task_id AND h.es_pdv = 0 AND h.entrega_real IS NOT NULL
    AND h.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
    AND h.task_id NOT IN (SELECT sli.clickup_task FROM line_items sli LEFT JOIN products sp ON sp.code = sli.code WHERE sli.record_id = produccion.record_id AND sli.clickup_task IS NOT NULL
      AND COALESCE((SELECT lt.tipo FROM line_item_tipos lt WHERE lt.record_id = sli.record_id AND lt.code = sli.code), sp.tipo, 'producto') = 'servicio'));
