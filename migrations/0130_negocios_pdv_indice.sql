-- Al entrar o actualizarse un pedido (vincularPedido en vinculos.ts, ~5.900 veces por semana) y al guardar el N° de PDV de
-- un negocio, se buscan los negocios con ese número. La consulta recorría todos los registros leyendo el JSON entero de cada
-- uno (semana del 30/11/2026: 34 millones de filas leídas). Este índice parcial tiene solo los negocios con PDV cargado, con
-- el número y el pipeline: la búsqueda se resuelve en el índice (en una prueba con 60.000 registros, de 246 MB a 0,1 MB).
-- La expresión tiene que ser igual a la de la consulta (json_extract(props, '$.pdv_finnegans')) para que SQLite lo use.
CREATE INDEX IF NOT EXISTS records_pdv_finnegans ON records(object_type, archived, json_extract(props, '$.pdv_finnegans'), pipeline_id)
  WHERE json_extract(props, '$.pdv_finnegans') IS NOT NULL;
