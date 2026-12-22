-- Perfil Depósito: la «Foto real» de cada producto cuando sale y cuando entra (Rodrigo 16/12/2026: «por cada producto una
-- foto», por ahora opcional). Una fila por producto de la tarjeta (su primer movimiento, «tarea:tipo»; sale y entra son
-- movimientos distintos, así que cada uno tiene la suya). La foto es un adjunto del chat interno del pedido (mensaje_id: el
-- aviso «📷 Foto real…»), así la ven Producción, Logística y la ficha del pedido.
CREATE TABLE deposito_foto (
  mov_id TEXT PRIMARY KEY,
  pedido_id INTEGER,
  adjunto_id INTEGER NOT NULL,
  mensaje_id INTEGER,
  user_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX deposito_foto_pedido ON deposito_foto(pedido_id);
