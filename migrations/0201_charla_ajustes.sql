-- Charla semanal (rediseño del 21/12/2026, docs/CHARLAS.md): los temas que la persona sacó o agregó en la charla de la semana.
-- Aparte de la agenda, porque la agenda se vuelve a armar con lo de hoy al empezar.
ALTER TABLE charlas ADD COLUMN ajustes TEXT;   -- JSON: { fuera: [{ id, nombre }], extra: [tema] }
