-- 22/12/2026: facturas que quedaron en «PDF en camino» porque salieron de la cola sin su número interno de Finnegans, y las de
-- los pedidos de No Estrés con la numeración nueva («PEDVTANE - 00032208»), que se buscaban sin los ceros y agotaron los intentos.
-- Vuelven a la cola del sincronizador (finnegans.ts), que ahora las encuentra.
INSERT INTO facturas_pendientes (record_id, ie)
  SELECT record_id, source_ref FROM files
  WHERE kind = 'factura' AND source = 'finnegans' AND data IS NULL AND source_ref IS NOT NULL
    AND json_extract(meta, '$.transaccion_id') IS NULL AND COALESCE(json_extract(meta, '$.empresa'), 'EMPRE01') = 'EMPRE01'
  ON CONFLICT (record_id, ie) DO UPDATE SET intentos = 0;
UPDATE facturas_pendientes SET intentos = 0
  WHERE record_id IN (SELECT id FROM records WHERE object_type = 'order' AND json_extract(props, '$.pedido_finnegans') LIKE 'PEDVTANE%');
