-- Avisos de facturación: uno por pedido y persona, y resueltos cuando ya no hay nada que hacer (15/12/2026, facturacion.ts).
-- Limpieza de lo que quedó apilado antes del cambio:
--   1. De cada pedido con una solicitud abierta, queda solo el último aviso de cada persona.
--   2. Se marcan leídos (y no salen por mail) los de pedidos cuya última solicitud terminó emitida o cancelada.
--      Los de una última solicitud con error quedan como están: hay algo para hacer (pedirla de nuevo).
DELETE FROM avisos WHERE kind = 'facturacion'
  AND id NOT IN (SELECT MAX(id) FROM avisos WHERE kind = 'facturacion' GROUP BY user_id, record_id)
  AND record_id IN (SELECT record_id FROM facturaciones WHERE estado NOT IN ('emitida', 'cancelada', 'error'));

UPDATE avisos SET leido_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), sent_at = COALESCE(sent_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE kind = 'facturacion' AND leido_at IS NULL
  AND record_id IN (SELECT f.record_id FROM facturaciones f
    WHERE f.id = (SELECT MAX(g.id) FROM facturaciones g WHERE g.record_id = f.record_id) AND f.estado IN ('emitida', 'cancelada'));
