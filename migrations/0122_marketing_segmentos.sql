-- Email marketing, parte 3 (docs/EMAIL-MARKETING.md): segmentos y listas de contactos.
-- Un segmento dinámico es una regla (los mismos filtros Y/O de las listas del CRM, sobre el contacto, su empresa y sus
-- etiquetas) y se recalcula cada vez; una lista fija guarda a mano quiénes están. Las exclusiones obligatorias (supresión,
-- sin permiso, sin el tema) no se guardan: se aplican siempre al contar y al mandar.
CREATE TABLE mk_segmentos (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL CHECK (tipo IN ('dinamico', 'fijo')),
  regla TEXT NOT NULL DEFAULT '{"groups":[]}',
  exclusiones TEXT NOT NULL DEFAULT '{}',
  sistema INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archivado_at TEXT
);

CREATE TABLE mk_segmento_contactos (
  segmento_id INTEGER NOT NULL REFERENCES mk_segmentos(id),
  contact_id INTEGER NOT NULL,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (segmento_id, contact_id)
);
CREATE INDEX mk_segmento_contactos_contacto ON mk_segmento_contactos(contact_id);

-- «Activos» (SEG-06): para calentar el dominio y para los envíos delicados. Al principio, los contactos de empresas que
-- compraron en el último año y los que hablaron con un comercial en los últimos 90 días. Los clics en las newsletters de
-- DataCrush se suman cuando llegue ese export.
INSERT INTO mk_segmentos (nombre, descripcion, tipo, regla, exclusiones, sistema) VALUES (
  'Activos',
  'Empresas que compraron en el último año y contactos que hablaron con un comercial en los últimos 90 días. Para calentar el dominio y para los envíos delicados.',
  'dinamico',
  '{"groups":[[{"prop":"company.fecha_ultima_compra","op":"within_last","value":365}],[{"prop":"notes_last_contacted","op":"within_last","value":90}]]}',
  '{"internos":true}',
  1
);
