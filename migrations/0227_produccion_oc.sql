-- Órdenes de compra vinculadas a mano a un producto en Producción (Ro, 24/12/2026; ocManual.ts): las de un artículo genérico
-- vienen de Finnegans con otro código y quedaban solo en el PDV. Va aparte de `ordenes_compra`, que cada lectura de Finnegans
-- borra y vuelve a escribir: así la lectura no pisa lo elegido, y si la OC se anula deja de verse sin quedar colgada.
CREATE TABLE IF NOT EXISTS produccion_oc (
  task_id TEXT NOT NULL,          -- el artículo de Producción (cada talle, en una prenda)
  ie TEXT NOT NULL,               -- la identificación externa de la OC, como en ordenes_compra
  record_id INTEGER NOT NULL,     -- el pedido
  user_id INTEGER,
  at TEXT NOT NULL,
  PRIMARY KEY (task_id, ie)
);
CREATE INDEX IF NOT EXISTS produccion_oc_pedido ON produccion_oc(record_id, ie);
