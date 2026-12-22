-- Email marketing, parte 4 (docs/EMAIL-MARKETING.md): plantillas de mail por bloques.
-- La marca (encabezado con el logo, colores, tipografía) y el pie legal no se guardan acá: los arma el Hub y nadie los
-- edita (EDI-02, LEG-01). Una plantilla es el contenido: asunto, preheader y bloques.
CREATE TABLE mk_plantillas (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  asunto TEXT NOT NULL DEFAULT '',
  preheader TEXT NOT NULL DEFAULT '',
  bloques TEXT NOT NULL DEFAULT '[]',
  user_id INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archivado_at TEXT
);

-- Los datos del pie legal (razón social, domicilio, por qué le llega según la base del permiso) los cambia solo un
-- administrador, y cada cambio queda acá (LEG-01).
CREATE TABLE mk_config_cambios (
  id INTEGER PRIMARY KEY,
  clave TEXT NOT NULL,
  antes TEXT,
  despues TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_config_cambios_clave ON mk_config_cambios(clave, created_at);
