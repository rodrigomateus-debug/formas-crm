-- Menú lateral a gusto de cada uno (15/12/2026, src/worker/menu.ts): por grupo (CRM, Operaciones, Recursos, Reportes),
-- el orden de las secciones y cuáles ocultó. {"crm": {"orden": ["orders", "deals"], "ocultos": ["marketing"]}}.
-- Sin fila, el menú como viene.
CREATE TABLE menu_usuario (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  config TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
