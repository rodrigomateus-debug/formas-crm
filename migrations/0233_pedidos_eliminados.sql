-- Pedidos de venta que se eliminaron en Finnegans (no «anularon»: src/worker/eliminadosFin.ts, docs/PEDIDOS.md). Una fila por
-- pedido del Hub desde que Finnegans deja de encontrarlo. Se borra si vuelve a aparecer. `recarga_id`: el pedido igual que
-- cargaron en su lugar, si hay; mientras `resuelto` está vacío, espera que una persona diga qué hacer.
CREATE TABLE pedidos_eliminados (
  record_id INTEGER PRIMARY KEY REFERENCES records(id),
  visto_at TEXT NOT NULL,            -- la primera vez que no estuvo
  veces INTEGER NOT NULL DEFAULT 1,
  confirmado_at TEXT,
  recarga_id INTEGER REFERENCES records(id),
  resuelto TEXT CHECK (resuelto IN ('anulado', 'pasado')),
  resuelto_por INTEGER REFERENCES users(id),   -- vacío: lo anuló el Hub solo
  resuelto_at TEXT
);
CREATE INDEX pedidos_eliminados_recarga ON pedidos_eliminados(recarga_id);
