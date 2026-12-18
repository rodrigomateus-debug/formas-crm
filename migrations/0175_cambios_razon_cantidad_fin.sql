-- Cambios hechos en Finnegans después de cargado el pedido (pedido de Rodrigo del 18/12/2026: «a veces pueden cambiar la
-- razón social del pedido, o cambiar las cantidades»), cambiosFinnegans.ts:
--   - produccion.cantidad_fin: la cantidad nueva del renglón cuando el artículo ya había arrancado (proveedor, impresor, OC,
--     NP o un estado avanzado). Producción la usa o mantiene la de antes. Null: no hay nada pendiente.
--   - pedidos_fin_razon: la última razón social y CUIT que el Hub leyó de Finnegans para cada pedido. Se compara contra esto
--     (y no contra el pedido): solo cuenta lo que cambió en Finnegans, y la primera vez que se ve un pedido solo se anota.
ALTER TABLE produccion ADD COLUMN cantidad_fin INTEGER;
CREATE TABLE IF NOT EXISTS pedidos_fin_razon (
  record_id INTEGER PRIMARY KEY,
  razon TEXT,
  cuit TEXT,
  at TEXT NOT NULL
);
