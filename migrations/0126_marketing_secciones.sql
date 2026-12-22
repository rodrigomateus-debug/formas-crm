-- Email marketing, parte 4.5 (docs/EMAIL-MARKETING.md): secciones guardadas del equipo. Un encabezado, una vidriera o un
-- cierre armado una vez y reusado en las plantillas. «sincronizada»: las plantillas que la usan guardan qué versión
-- copiaron, y el editor avisa cuando hay una nueva para revisarla y actualizar.
CREATE TABLE mk_secciones (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  seccion TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  sincronizada INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archivado_at TEXT
);
