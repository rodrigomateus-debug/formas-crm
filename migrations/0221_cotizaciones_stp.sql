-- Cotizaciones de formas.shop (STP) en los negocios del Hub (docs/STP-API.md; src/worker/cotizaciones.ts y stp.ts).
-- Solo agrega tablas: el código anterior no las usa.

-- Las claves con las que entra STP. No son tokens del Hub (api_tokens): abren solo /hooks/stp/*. Se guarda solo el hash.
CREATE TABLE IF NOT EXISTS stp_claves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  clave_hash TEXT NOT NULL UNIQUE,
  prueba INTEGER NOT NULL DEFAULT 0,        -- 1: contesta con negocios inventados y no guarda nada
  activa INTEGER NOT NULL DEFAULT 1,
  creada_por INTEGER REFERENCES users(id),
  creada_at TEXT NOT NULL
);

-- Cuánto usó cada clave por día (sin datos de clientes).
CREATE TABLE IF NOT EXISTS stp_uso (
  dia TEXT NOT NULL,
  clave_id INTEGER NOT NULL REFERENCES stp_claves(id),
  consultas INTEGER NOT NULL DEFAULT 0,     -- pidió negocios
  cotizaciones INTEGER NOT NULL DEFAULT 0,  -- mandó una cotización y se recibió
  pdfs INTEGER NOT NULL DEFAULT 0,          -- mandó el PDF de una cotización
  rechazos INTEGER NOT NULL DEFAULT 0,      -- le faltaba algo o no se pudo
  ultimo_at TEXT NOT NULL,
  PRIMARY KEY (dia, clave_id)
);

CREATE TABLE IF NOT EXISTS cotizaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stp_id TEXT NOT NULL UNIQUE,              -- el id de la cotización en STP: es lo que evita duplicarla
  numero TEXT NOT NULL,
  deal_id INTEGER REFERENCES records(id),
  negocio_stp INTEGER,                      -- el último número de negocio que mandó STP (lo que se cambia en el Hub no lo pisa)
  owner_id INTEGER REFERENCES users(id),    -- la comercial; NULL: todavía no se sabe de quién es ese mail
  comercial_mail TEXT NOT NULL,
  cliente TEXT,
  link TEXT NOT NULL,
  link_pdf TEXT,
  moneda TEXT NOT NULL DEFAULT 'ARS',
  productos TEXT NOT NULL DEFAULT '[]',
  estado TEXT NOT NULL DEFAULT 'vigente',   -- vigente | anulada
  version INTEGER NOT NULL DEFAULT 1,
  aplicada INTEGER NOT NULL DEFAULT 0,      -- última versión que ya se pasó al negocio (nota): si se corta, se retoma
  elegido TEXT,                             -- qué cantidad de qué productos marcó la comercial como el monto del negocio
  huella TEXT NOT NULL,
  stp_at TEXT,                              -- cuándo la cambió STP: una más vieja no pisa a una más nueva
  descartada INTEGER NOT NULL DEFAULT 0,    -- «No corresponde a un negocio»
  recibida_at TEXT NOT NULL,
  actualizada_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cotizaciones_deal ON cotizaciones (deal_id);
CREATE INDEX IF NOT EXISTS cotizaciones_owner ON cotizaciones (owner_id, deal_id);
CREATE INDEX IF NOT EXISTS cotizaciones_mail ON cotizaciones (comercial_mail);

CREATE TABLE IF NOT EXISTS cotizacion_versiones (
  cotizacion_id INTEGER NOT NULL REFERENCES cotizaciones(id),
  version INTEGER NOT NULL,
  link TEXT NOT NULL,
  productos TEXT NOT NULL,
  recibida_at TEXT NOT NULL,
  PRIMARY KEY (cotizacion_id, version)
);

-- El PDF que se generó en la tienda, en R2 (DOCUMENTOS, cotizaciones/…). Uno por versión: si se genera otra vez, queda el último.
CREATE TABLE IF NOT EXISTS cotizacion_pdfs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cotizacion_id INTEGER NOT NULL REFERENCES cotizaciones(id),
  version INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  size INTEGER NOT NULL,
  hash TEXT NOT NULL,
  recibido_at TEXT NOT NULL,
  UNIQUE (cotizacion_id, version)
);

-- De quién es cada mail de STP, cuando no coincide con el del Hub (lo elige un administrador).
CREATE TABLE IF NOT EXISTS stp_mails (
  mail TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  creado_por INTEGER REFERENCES users(id),
  creado_at TEXT NOT NULL
);
