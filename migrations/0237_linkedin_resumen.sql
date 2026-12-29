-- LinkedIn: las conversaciones de quienes lo permiten y el resumen de cada día (src/worker/linkedinResumen.ts, docs/LINKEDIN.md).
-- Nunca el texto de los mensajes.
CREATE TABLE linkedin_chats (
  chat_id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  contact_id INTEGER,
  sugerido_id INTEGER,                      -- un contacto con el mismo nombre, para que alguien lo confirme
  descartado INTEGER NOT NULL DEFAULT 0,    -- dijeron que no es ese contacto
  nombre TEXT NOT NULL,
  titular TEXT,
  perfil TEXT,
  ultimo_nuestro INTEGER,
  respondio INTEGER NOT NULL DEFAULT 0,
  ultimo_dia TEXT NOT NULL
);
CREATE INDEX linkedin_chats_contacto ON linkedin_chats(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX linkedin_chats_usuario ON linkedin_chats(user_id);
CREATE TABLE linkedin_resumenes (
  chat_id INTEGER NOT NULL,
  dia TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',  -- pendiente, hecho, sin_novedad, error
  intentos INTEGER NOT NULL DEFAULT 0,
  detalle TEXT,
  activity_id INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, dia)
) WITHOUT ROWID;
CREATE INDEX linkedin_resumenes_pendientes ON linkedin_resumenes(dia) WHERE estado = 'pendiente';
-- Hasta qué día se leyó la bandeja de cada persona, y si Inbound Tools deja leerla.
CREATE TABLE linkedin_bandejas (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  dia TEXT NOT NULL,
  acceso INTEGER NOT NULL
);
-- Los contactos con LinkedIn cargado son pocos: así se cruzan sin recorrer todos.
CREATE INDEX records_linkedin ON records(json_extract(props, '$.linkedin_url')) WHERE object_type = 'contact' AND archived = 0 AND json_extract(props, '$.linkedin_url') IS NOT NULL;
