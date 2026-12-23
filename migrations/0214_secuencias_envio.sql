-- Secuencias, parte 1 (docs/SECUENCIAS.md, src/worker/secuencias.ts): tandas de un mail personalizado que cada comercial
-- manda desde su propia casilla de Gmail, de a poco y en horario de trabajo. Todo arranca apagado (settings 'secuencias').
CREATE TABLE sec_tandas (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),   -- de quién es: sale de su casilla
  asunto TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  document_id INTEGER REFERENCES documents(id),    -- el catálogo: a cada persona, su propio enlace
  -- borrador, programada, enviando, pausada, enviada, cancelada
  estado TEXT NOT NULL DEFAULT 'borrador',
  programada_para TEXT,                            -- UTC
  iniciada_at TEXT,
  terminada_at TEXT,
  avance_at TEXT,                                  -- la última vez que le tocó mandar (para repartir entre tandas)
  frenos_desde TEXT,                               -- los rebotes de lo mandado antes ya se revisaron (se reanudó a mano)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archivado_at TEXT
);
CREATE INDEX sec_tandas_estado ON sec_tandas(estado, programada_para);
CREATE INDEX sec_tandas_user ON sec_tandas(user_id, created_at);

-- Un renglón por casilla y tanda: la clave única hace que no le llegue dos veces aunque esté en dos contactos.
-- estado: pendiente, enviando (reservado, saliendo), enviado, dudoso (Gmail no confirmó: se busca en Enviados), error,
-- salteado (con motivo), cancelado.
CREATE TABLE sec_envios (
  id INTEGER PRIMARY KEY,
  tanda_id INTEGER NOT NULL REFERENCES sec_tandas(id),
  contact_id INTEGER,
  email TEXT NOT NULL,
  aunque_reciente INTEGER NOT NULL DEFAULT 0,      -- sumado a mano aunque recibió otra tanda hace poco
  estado TEXT NOT NULL DEFAULT 'pendiente',
  motivo TEXT,
  message_id TEXT,                                 -- fijo desde que se reserva: con eso se lo reconoce en Enviados
  reservado_at TEXT,
  enviado_at TEXT,
  gmail_id TEXT,
  thread_id TEXT,
  enlace TEXT,                                     -- token de su enlace al catálogo (document_links)
  activity_id INTEGER,                             -- el mail en la ficha
  error TEXT,
  rebote_at TEXT,
  rebote TEXT,                                     -- duro (la casilla no existe) | blando
  rebote_detalle TEXT,
  baja_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tanda_id, email)
);
CREATE INDEX sec_envios_estado ON sec_envios(tanda_id, estado);
CREATE INDEX sec_envios_email ON sec_envios(email, reservado_at);
CREATE INDEX sec_envios_contacto ON sec_envios(contact_id);
CREATE INDEX sec_envios_saliendo ON sec_envios(estado, reservado_at) WHERE estado IN ('enviando', 'dudoso');
CREATE INDEX sec_envios_sin_ficha ON sec_envios(enviado_at) WHERE estado = 'enviado' AND activity_id IS NULL;

-- Quién hizo qué y cuándo con cada tanda. No se borra.
CREATE TABLE sec_eventos (
  id INTEGER PRIMARY KEY,
  tanda_id INTEGER NOT NULL REFERENCES sec_tandas(id),
  accion TEXT NOT NULL,
  detalle TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX sec_eventos_tanda ON sec_eventos(tanda_id, id);

-- La casilla de cada uno: su firma (la API de Gmail no la agrega sola) y cuándo se buscaron rebotes.
CREATE TABLE sec_casillas (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  firma TEXT NOT NULL DEFAULT '',
  rebotes_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Los avisos de rebote ya leídos de cada casilla (del aviso se guarda solo su id de Gmail).
CREATE TABLE sec_avisos_rebote (
  user_id INTEGER NOT NULL,
  gmail_id TEXT NOT NULL,
  envio_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, gmail_id)
);
