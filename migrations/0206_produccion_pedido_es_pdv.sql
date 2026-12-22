-- Solidez de la base (guardia del 22/12/2026). Lo que busca «los artículos de Producción de este pedido» (record_id y
-- es_pdv) no usaba el índice por pedido: SQLite elegía el de es_pdv (idx_produccion_talles_v, 0105) y recorría todos los
-- artículos de Producción cada vez. Pasaba en unas veinte consultas: el tablero de Pedidos (tres veces por tarjeta, 56
-- millones de filas en 24 h), la ficha del pedido y la tarea que ata renglones con artículos (38 millones). Con las dos
-- columnas juntas va directo a los del pedido.
-- Sin «estado» a propósito: así las filas de un pedido siguen saliendo en el orden en que se cargaron.
-- Solo un índice: no cambia datos.
CREATE INDEX IF NOT EXISTS produccion_pedido_es_pdv ON produccion(record_id, es_pdv);
