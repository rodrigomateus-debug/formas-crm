-- NP del proveedor (pedido de Rodrigo del 16/12/2026): el número de pedido o de retiro que da el proveedor, para que
-- Producción, Logística y Depósito sepan qué pedido buscar. Puede ser uno para todo el pedido (producto = '*') o uno por
-- producto (producto: la misma clave que los bocetos y los logos, el código del renglón o, sin código, su nombre; una
-- prenda con talles se guarda en el código de cada talle). El de un producto le gana al general.
CREATE TABLE IF NOT EXISTS pedido_np (
  record_id INTEGER NOT NULL,
  producto TEXT NOT NULL,
  np TEXT NOT NULL,
  user_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (record_id, producto)
);
