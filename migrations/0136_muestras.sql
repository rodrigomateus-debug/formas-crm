-- Muestras (pedido de Rodrigo del 09/12/2026, src/worker/muestras.ts, docs/MUESTRAS.md): el seguimiento de las muestras
-- que se compran a los proveedores, que venía de Formas Studio. Una muestra es una orden de compra activa de Finnegans que
-- dice «muestra» y no tiene pedido de venta (la trae sola la tarea de cada hora), o una cargada a mano (de stock, del
-- showroom). Se ata a una empresa y a un negocio; si el negocio termina en pedido, la muestra queda «Terminó en pedido».
CREATE TABLE IF NOT EXISTS muestras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  oc_id TEXT UNIQUE,                 -- «EMPRE01:12345» (empresa de Finnegans : TRANSACCIONID); vacío en las cargadas a mano
  oc TEXT,                           -- el número de la OC como se ve («OC 11744»)
  oc_tx INTEGER,                     -- TRANSACCIONID, para el link a Finnegans GO
  fecha TEXT NOT NULL,               -- AAAA-MM-DD
  proveedor TEXT,
  descripcion TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',  -- [{nombre, cantidad}]
  costo REAL,
  owner_id INTEGER,                  -- la vendedora dueña de la muestra
  duena_nombre TEXT,                 -- el nombre con que figura en Finnegans, si no es usuaria del Hub
  owner_manual INTEGER NOT NULL DEFAULT 0,   -- 1: la dueña se eligió a mano y la lectura de Finnegans no la cambia
  cargo_id INTEGER,                  -- quien la cargó en Finnegans, si es usuario del Hub
  cargo_nombre TEXT,
  company_id INTEGER,
  deal_id INTEGER,
  order_id INTEGER,                  -- el pedido en que terminó (por su negocio)
  estado TEXT NOT NULL DEFAULT 'pedida' CHECK (estado IN ('pedida', 'en_formas', 'en_cliente', 'devuelta', 'regalada', 'pedido')),
  desde TEXT NOT NULL,               -- desde cuándo está en ese estado
  nota TEXT,
  origen TEXT NOT NULL DEFAULT 'finnegans',  -- finnegans, manual o studio (importada)
  anulada INTEGER NOT NULL DEFAULT 0,        -- 1: la OC dejó de ser una muestra (anulada o con pedido) sin que nadie la moviera
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS muestras_owner ON muestras(owner_id, estado);
CREATE INDEX IF NOT EXISTS muestras_company ON muestras(company_id);
CREATE INDEX IF NOT EXISTS muestras_deal ON muestras(deal_id);
CREATE INDEX IF NOT EXISTS muestras_fecha ON muestras(fecha DESC);

-- Qué le pasó a cada muestra: cambios de estado, de dueña, de cliente o negocio, notas. `origen`: crm (pantalla), mcp
-- (Claude), auto (el Hub solo: llegó de Finnegans, terminó en pedido) o studio (lo que traía Formas Studio).
CREATE TABLE IF NOT EXISTS muestras_historial (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  muestra_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  user_id INTEGER,
  por TEXT,
  origen TEXT NOT NULL DEFAULT 'crm',
  que TEXT NOT NULL,
  de TEXT,
  a TEXT
);
CREATE INDEX IF NOT EXISTS muestras_historial_muestra ON muestras_historial(muestra_id, at);
