-- Salud del Hub, parte 5: solidez de la base (pedido de Rodrigo del 17/12/2026; saludBase.ts, docs/SALUD.md).
-- Un renglón por corrida de las tareas programadas (index.ts): cuándo empezó y terminó y los pasos que más tardaron. Sirve
-- para ver las corridas que se pisan o que tardan de más. Se borran solas a los 7 días (con la limpieza de las 4:10).
CREATE TABLE salud_corridas (
  id INTEGER PRIMARY KEY,
  cron TEXT NOT NULL,
  inicio TEXT NOT NULL,
  fin TEXT NOT NULL,
  ms INTEGER NOT NULL,
  pasos TEXT NOT NULL DEFAULT '[]'   -- los 5 pasos que más tardaron: [{ "paso": "syncAll", "ms": 1234 }]
);
CREATE INDEX salud_corridas_inicio ON salud_corridas (inicio);
