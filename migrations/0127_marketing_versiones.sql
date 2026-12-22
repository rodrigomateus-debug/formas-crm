-- Email marketing, parte 4.6 (docs/EMAIL-MARKETING.md): historial de versiones de las plantillas. Cada vez que se guarda
-- una plantilla queda una copia de cómo quedó, con quién y cuándo; se puede ver y volver a una anterior.
CREATE TABLE mk_plantilla_versiones (
  id INTEGER PRIMARY KEY,
  plantilla_id INTEGER NOT NULL REFERENCES mk_plantillas(id),
  nombre TEXT NOT NULL,
  asunto TEXT NOT NULL,
  preheader TEXT NOT NULL,
  bloques TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  nota TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_plantilla_versiones_pl ON mk_plantilla_versiones(plantilla_id, id);
-- Las plantillas que ya existen arrancan con su estado actual como primera versión.
INSERT INTO mk_plantilla_versiones (plantilla_id, nombre, asunto, preheader, bloques, user_id, created_at)
  SELECT id, nombre, asunto, preheader, bloques, COALESCE(updated_by, user_id), updated_at FROM mk_plantillas WHERE archivado_at IS NULL;
