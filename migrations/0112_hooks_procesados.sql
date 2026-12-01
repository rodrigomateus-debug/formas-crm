-- Lo que ya procesaron las integraciones, para que un reenvío no cree nada de nuevo (hooks.ts, docs/DARWIN.md).
-- Darwin: la sesión y el tipo de pase (calificada / escalada). `resultado` es lo que se contestó la primera vez.
CREATE TABLE IF NOT EXISTS hooks_procesados (
  source TEXT NOT NULL,
  clave TEXT NOT NULL,
  resultado TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (source, clave)
);
