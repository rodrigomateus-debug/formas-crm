-- «Guardar» en las pestañas «Todos» y «Míos» (pedido de Rodrigo del 10/12/2026): cada uno guarda cómo quiere ver esas
-- pestañas (filtros, búsqueda, columnas, orden, tabla o tablero). Es de cada usuario y no se comparte; si no guardó nada,
-- se abren como vienen (sin filtros).
CREATE TABLE IF NOT EXISTS view_defaults (
  user_id INTEGER NOT NULL,
  object_type TEXT NOT NULL,
  tab TEXT NOT NULL CHECK (tab IN ('all', 'mine')),
  config TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, object_type, tab)
);
