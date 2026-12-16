-- Bultos en renglones (pedido del depósito vía Rodrigo, 16/12/2026): «100 botellas vienen en 3 bultos de 30x40 y los 50
-- mates en 2 bultos, o a veces vienen combinados». Cada renglón es cantidad + medida + a qué productos de la tarjeta
-- corresponde (ninguno = todo el pedido; varios = combinados). El total por medida sigue en cronograma_bultos (la cuenta
-- de la camioneta de la Ruta y el Cronograma); acá queda el detalle.
-- `clave`: la misma que en cronograma_bultos (el primer movimiento de la tarjeta), así sigue a la tarjeta.
-- `renglones`: JSON [{cantidad, medida: '40x30'|'60x40'|'otra', detalle, productos: [id del producto en la tarjeta]}].
-- Si alguien cambia los bultos por otro lado (la Ruta, el Cronograma), el detalle se borra (guardarBultos).
CREATE TABLE IF NOT EXISTS deposito_bultos (
  clave TEXT PRIMARY KEY,
  renglones TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
