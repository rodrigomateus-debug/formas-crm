-- La orden de compra que manda el cliente (28/12/2026; src/worker/ocCliente.ts, docs/PEDIDOS.md). No es la OC a proveedores de
-- Finnegans (tabla ordenes_compra). El archivo va a R2 (binding DOCUMENTOS, carpeta pedidos/oc-cliente/); acá queda de qué
-- pedido es, su número y quién la cargó. Un pedido puede tener varias. `adjunto_id`: el archivo de la conversación del que
-- salió (es una copia: si se borra el mensaje, la orden queda). Quitarla la archiva.
CREATE TABLE oc_cliente (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES records(id),
  numero TEXT,
  nombre TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  adjunto_id INTEGER,
  user_id INTEGER,
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX oc_cliente_record ON oc_cliente (record_id, archived_at);
-- «No» en «¿Es la orden de compra del cliente?» de un archivo de la conversación: no se vuelve a preguntar.
ALTER TABLE mensaje_adjuntos ADD COLUMN no_es_oc INTEGER NOT NULL DEFAULT 0;
