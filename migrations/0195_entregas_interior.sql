-- Entregas al interior (pedido de Rodrigo del 21/12/2026): una entrega a más de `interior_km` del depósito (configuración
-- del cronograma, 70 km) va por expreso y no entra en el recorrido del chofer. Esta tabla guarda las que igual lleva el
-- chofer («Lo lleva el chofer»), por la clave de la parada (p:<PDV>, o p:<PDV>:2 si el pedido va a varias direcciones).
CREATE TABLE IF NOT EXISTS entrega_directo (
  clave TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
