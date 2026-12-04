-- Email marketing, parte 5 (docs/EMAIL-MARKETING.md): campañas. Una campaña es un mail (copiado de una plantilla, para que
-- cambiar la plantilla no cambie lo que ya se aprobó), a un segmento o lista, de un tema, con su remitente, su aprobación
-- por otra persona y su fecha. Hasta la parte 6 corren en modo prueba: se arma y se cuenta todo, pero no sale ningún mail
-- (salvo los de prueba, a casillas de Formas).
CREATE TABLE mk_campanas (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  plantilla_id INTEGER REFERENCES mk_plantillas(id),
  asunto TEXT NOT NULL DEFAULT '',
  preheader TEXT NOT NULL DEFAULT '',
  bloques TEXT NOT NULL DEFAULT '[]',
  segmento_id INTEGER REFERENCES mk_segmentos(id),
  tema TEXT,
  remitente_user_id INTEGER REFERENCES users(id),   -- NULL: sale como «Formas»; si no, «<nombre> de Formas»
  utm_campaign TEXT NOT NULL DEFAULT '',
  modo TEXT NOT NULL DEFAULT 'prueba',               -- prueba | real (parte 6)
  -- borrador, en_revision, aprobada, programada, enviando, enviada, pausada, cancelada
  estado TEXT NOT NULL DEFAULT 'borrador',
  revision_por INTEGER REFERENCES users(id),
  revision_at TEXT,
  aprobada_por INTEGER REFERENCES users(id),
  aprobada_at TEXT,
  programada_para TEXT,                               -- UTC
  programada_por INTEGER REFERENCES users(id),
  iniciada_at TEXT,
  terminada_at TEXT,
  resumen TEXT,                                       -- JSON: lo que dio el conteo al arrancar
  user_id INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archivado_at TEXT
);
CREATE INDEX mk_campanas_estado ON mk_campanas(estado, programada_para);

-- Quién hizo qué y cuándo con cada campaña (CAM-03, PER-02): crear, cambiar, pedir revisión, aprobar, devolver, programar,
-- pausar, cancelar, mandar pruebas. No se borra.
CREATE TABLE mk_campana_eventos (
  id INTEGER PRIMARY KEY,
  campana_id INTEGER NOT NULL REFERENCES mk_campanas(id),
  accion TEXT NOT NULL,
  detalle TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_campana_eventos_campana ON mk_campana_eventos(campana_id, created_at);

-- Un mail por contacto y campaña (CAM-05): la clave única hace que, aunque esté en dos listas o el envío se corte y se
-- reintente, no le llegue dos veces. estado: pendiente, simulado (modo prueba), enviado, salteado (con motivo), cancelado.
CREATE TABLE mk_envios (
  id INTEGER PRIMARY KEY,
  campana_id INTEGER NOT NULL REFERENCES mk_campanas(id),
  email TEXT NOT NULL,
  contact_id INTEGER,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  motivo TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  procesado_at TEXT,
  UNIQUE (campana_id, email)
);
CREATE INDEX mk_envios_pendientes ON mk_envios(campana_id, estado);
CREATE INDEX mk_envios_email ON mk_envios(email, procesado_at);
