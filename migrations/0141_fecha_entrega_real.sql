-- Fecha real de entrega del pedido (pedido de Rodrigo del 09/12/2026, src/worker/entregaReal.ts): el día en que se va a
-- entregar según Producción y Logística (lo que falta entregar más lejano), distinta de la «Fecha de entrega» pactada con
-- el cliente (la de Finnegans). Cuando Logística mueve una entrega en el Cronograma o Producción cambia la «Entrega real»,
-- se actualiza sola, queda en el historial y en la actividad del pedido y les avisa al comercial y a su back office.
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('order', 'fecha_entrega_real', 'Fecha real de entrega', 'date', '[]', 'Pedido',
    'El día en que se entrega según Producción y Logística (lo que falta entregar más lejano). Se actualiza sola al mover la entrega en el Cronograma o cambiar la «Entrega real» en Producción, y les avisa al comercial y a su back office. La pactada con el cliente es «Fecha de entrega».',
    27, 1, 1, 0, 0);

-- Lo que ya está en producción arranca con su fecha (sin historial ni avisos): la más lejana de lo que falta entregar; si
-- ya se entregó todo, la más lejana de lo entregado.
UPDATE records SET props = json_set(props, '$.fecha_entrega_real', (
    SELECT MAX(substr(COALESCE(a.entrega_real, p.entrega_real), 1, 10)) FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
    WHERE p.record_id = records.id AND a.es_pdv = 0 AND a.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')))
  WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.fecha_entrega_real') IS NULL
    AND EXISTS (SELECT 1 FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
      WHERE p.record_id = records.id AND a.es_pdv = 0 AND a.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
        AND COALESCE(a.entrega_real, p.entrega_real) IS NOT NULL);
UPDATE records SET props = json_set(props, '$.fecha_entrega_real', (
    SELECT MAX(substr(COALESCE(a.entrega_real, p.entrega_real), 1, 10)) FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
    WHERE p.record_id = records.id AND a.es_pdv = 0 AND a.estado NOT IN ('anulado', 'anulada', 'cancelado')))
  WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.fecha_entrega_real') IS NULL
    AND EXISTS (SELECT 1 FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
      WHERE p.record_id = records.id AND a.es_pdv = 0 AND a.estado NOT IN ('anulado', 'anulada', 'cancelado')
        AND COALESCE(a.entrega_real, p.entrega_real) IS NOT NULL);
