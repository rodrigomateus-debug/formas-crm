-- Salud del Hub, parte 2: chequeos de datos de madrugada (pedido de Rodrigo del 17/12/2026; chequeos.ts, docs/SALUD.md).
-- Un renglón por chequeo con lo que encontró la última vez: cuántos y unos ejemplos. Si se arregla desde el Hub (solo los
-- que tienen arreglo seguro y siempre con el OK de un administrador), queda quién, cuándo y cuántos.
CREATE TABLE salud_chequeos (
  clave TEXT PRIMARY KEY,
  cantidad INTEGER NOT NULL DEFAULT 0,
  muestra TEXT NOT NULL DEFAULT '[]',   -- hasta 10 ejemplos (JSON)
  corrido_at TEXT NOT NULL,
  desde TEXT,                           -- desde cuándo encuentra algo (NULL si está en cero)
  arreglado_at TEXT,
  arreglado_por INTEGER,
  arreglados INTEGER
);
