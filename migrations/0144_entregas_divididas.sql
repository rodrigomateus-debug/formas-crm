-- Dividir una entrega (pedido de Logística, Rodrigo 10/12/2026): un pedido que sale en varias entregas al mismo lugar,
-- en días distintos. Cada parte es una fila más de entrega_direcciones (con la misma dirección), con su día, su «hecho»
-- y lo que lleva de cada producto (entrega_cantidades). Estas columnas dicen de qué entrega salió, por qué y quién la dividió.
ALTER TABLE entrega_direcciones ADD COLUMN dividida_de INTEGER;     -- la entrega de la que se separó (NULL: un lugar cargado a mano)
ALTER TABLE entrega_direcciones ADD COLUMN motivo TEXT;            -- por qué se dividió («faltan las tazas del proveedor»)
ALTER TABLE entrega_direcciones ADD COLUMN dividida_por INTEGER;   -- quién la dividió (usuario)
ALTER TABLE entrega_direcciones ADD COLUMN dividida_at TEXT;
