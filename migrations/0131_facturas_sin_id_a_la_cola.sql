-- Facturas emitidas desde el Hub que quedaron sin el id interno de Finnegans (y por eso sin PDF, «PDF en camino»): a la cola
-- del sincronizador de facturas, que ahora completa el id (finnegans.ts) y el PDF baja en la próxima corrida (07/12/2026).
INSERT OR IGNORE INTO facturas_pendientes (record_id, ie)
  SELECT record_id, source_ref FROM files
  WHERE kind = 'factura' AND source = 'finnegans' AND data IS NULL AND source_ref IS NOT NULL
    AND json_extract(meta, '$.transaccion_id') IS NULL;
