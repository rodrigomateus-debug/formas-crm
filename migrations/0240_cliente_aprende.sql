-- El Hub aprende cómo trabaja cada cliente (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md, etapa 2).
-- Lo que se contestó a cada pregunta del Hub: quién y cuándo. Un «sí» además queda como regla en cliente_pide. Quitar una respuesta
-- hace que se vuelva a preguntar. Sin cliente (company_id y clave vacíos): vale para el lugar, de quien sea.
CREATE TABLE IF NOT EXISTS cliente_respuestas (
  id INTEGER PRIMARY KEY,
  pregunta TEXT NOT NULL,                     -- lugar | repite | sigue
  tipo TEXT NOT NULL,                         -- el de cliente_pide
  company_id INTEGER REFERENCES records(id),
  clave TEXT,
  lugar TEXT,
  lugar_texto TEXT,
  regla INTEGER,                              -- «sigue»: de qué regla se preguntó
  respuesta TEXT NOT NULL CHECK (respuesta IN ('si', 'no', 'no_se')),
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL,
  borrada_at TEXT
);
CREATE INDEX IF NOT EXISTS cliente_respuestas_empresa ON cliente_respuestas(company_id) WHERE borrada_at IS NULL;

-- Lo que pasó al imprimir, una vez por pedido, para notar lo que se repite: `rotulo_oc` y `rotulo_codigo` (se cargaron a mano) y
-- `sin:<regla>` (se imprimió sin algo que esa regla pide).
CREATE TABLE IF NOT EXISTS cliente_senales (
  record_id INTEGER NOT NULL REFERENCES records(id),
  senal TEXT NOT NULL,
  company_id INTEGER REFERENCES records(id),
  clave TEXT,
  motivo TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (record_id, senal)
);
CREATE INDEX IF NOT EXISTS cliente_senales_empresa ON cliente_senales(company_id);
CREATE INDEX IF NOT EXISTS cliente_senales_clave ON cliente_senales(clave);
CREATE INDEX IF NOT EXISTS cliente_senales_senal ON cliente_senales(senal);

-- Los códigos que Claude leyó en la orden de compra y los mails de un pedido, para no volver a leer lo mismo. `huella`: de qué salió.
CREATE TABLE IF NOT EXISTS cliente_lecturas (
  record_id INTEGER PRIMARY KEY REFERENCES records(id),
  huella TEXT NOT NULL,
  lectura TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL
);

-- Cada lectura que se le pagó a Claude: para el tope del día y para saber cuánto se gasta.
CREATE TABLE IF NOT EXISTS cliente_lecturas_usos (
  id INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL REFERENCES records(id),
  user_id INTEGER REFERENCES users(id),
  dia TEXT NOT NULL,                          -- hora de Buenos Aires
  tokens_in INTEGER,
  tokens_out INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cliente_lecturas_usos_dia ON cliente_lecturas_usos(dia, record_id);
