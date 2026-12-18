-- Productos sacados del pedido en Finnegans (pedido de Rodrigo del 18/12/2026, PDV 31833): cuándo el Hub vio que el
-- renglón de un artículo de Producción ya no está en el pedido de venta (cambiosFinnegans.ts). Null: sigue en el pedido.
-- El artículo no se borra: Producción lo anula con un clic o lo mantiene (y la marca se va).
ALTER TABLE produccion ADD COLUMN quitado_fin TEXT;
