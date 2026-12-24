-- Mandarle los bocetos al cliente por mail y anotar qué contestó (src/worker/bocetosCliente.ts). Solo agrega: el código
-- anterior sigue andando con esta migración aplicada.
CREATE TABLE boceto_envios (
  id INTEGER PRIMARY KEY,
  clave TEXT NOT NULL UNIQUE,                -- una por ventana abierta: el mismo mail no sale dos veces
  record_id INTEGER NOT NULL REFERENCES records(id),
  contact_id INTEGER REFERENCES records(id),
  para TEXT NOT NULL,
  cc TEXT NOT NULL DEFAULT '',               -- separados por «;»
  asunto TEXT NOT NULL,
  texto TEXT NOT NULL,
  pide_aprobar INTEGER NOT NULL DEFAULT 1,
  estado TEXT NOT NULL DEFAULT 'enviando',   -- enviando (saliendo, o Gmail no confirmó) o enviado
  message_id TEXT NOT NULL,
  thread_id TEXT,                            -- el hilo en la casilla de quien lo mandó
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX boceto_envios_record ON boceto_envios(record_id, at);

CREATE TABLE boceto_envio_items (
  envio_id INTEGER NOT NULL REFERENCES boceto_envios(id),
  boceto_id INTEGER NOT NULL REFERENCES bocetos(id),
  respuesta TEXT CHECK (respuesta IN ('aprobado', 'cambios')),   -- vacío: todavía no contestó
  comentario TEXT,
  respondido_at TEXT,
  respondido_por INTEGER REFERENCES users(id),
  mail_id INTEGER,                           -- la actividad con el mail en que lo dijo
  PRIMARY KEY (envio_id, boceto_id)
) WITHOUT ROWID;
CREATE INDEX boceto_envio_items_boceto ON boceto_envio_items(boceto_id);

-- Qué pasa con el cliente, aparte de `estado`. Vacío: no se le mandó para aprobar, y vale lo de siempre (arranca aprobado).
-- espera: se le mandó y no contestó. mandar: versión nueva de algo que ya se le había mandado, falta mandarla.
-- cambios: pidió cambios. aprobado: lo aprobó.
ALTER TABLE bocetos ADD COLUMN cliente TEXT;
CREATE INDEX bocetos_espera ON bocetos(record_id) WHERE cliente = 'espera';
