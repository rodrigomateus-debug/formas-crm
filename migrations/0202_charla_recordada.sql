-- Charla semanal (rediseño del 21/12/2026, docs/CHARLAS.md): cuándo se le recordó por última vez que le falta hacerla, para no
-- mandarle dos recordatorios el mismo día.
ALTER TABLE charlas ADD COLUMN recordada_at TEXT;
