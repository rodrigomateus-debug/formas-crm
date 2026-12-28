-- Los productos de un pedido que se entregan lisos (Ro, 28/12/2026): los marca una persona, nunca se deduce de que falte el logo
-- (src/worker/sinLogo.ts). `producto` es la clave del renglón (código o nombre), como en producto_logos; `producto_nombre`
-- distingue dos productos con el mismo SKU genérico.
CREATE TABLE IF NOT EXISTS producto_sin_logo (
  id INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL REFERENCES records(id),
  producto TEXT NOT NULL,
  producto_nombre TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL,
  UNIQUE (record_id, producto, producto_nombre)
);
