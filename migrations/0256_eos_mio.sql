-- EOS, tercera parte: lo de cada uno (docs/EOS.md).

-- «A mis recordatorios»: la tarea del Hub de quien lo pasó a su lista (src/worker/eosTareas.ts).
ALTER TABLE eos_todos ADD COLUMN tarea_id INTEGER;
ALTER TABLE eos_hitos ADD COLUMN tarea_id INTEGER;
CREATE INDEX eos_todos_tarea ON eos_todos(tarea_id) WHERE tarea_id IS NOT NULL;
CREATE INDEX eos_hitos_tarea ON eos_hitos(tarea_id) WHERE tarea_id IS NOT NULL;

-- «Agendar» un uno a uno: cuándo quedó y el evento de Google Calendar, que está en el calendario de quien lo agendó.
ALTER TABLE eos_uno ADD COLUMN agendado_at TEXT;
ALTER TABLE eos_uno ADD COLUMN agendado_url TEXT;
ALTER TABLE eos_uno ADD COLUMN agendado_por INTEGER;
ALTER TABLE eos_uno ADD COLUMN agendado_evento TEXT;

-- La pregunta de la semana, que elige quien lidera el equipo. Vacía: no hay.
ALTER TABLE eos_equipos ADD COLUMN pregunta TEXT;

-- El resumen por mail de cada reunión: cuándo terminó de salir y a quiénes ya les salió ([ids]).
ALTER TABLE eos_reuniones ADD COLUMN mail_at TEXT;
ALTER TABLE eos_reuniones ADD COLUMN mail_a TEXT;
-- Las que ya habían terminado no mandan nada.
UPDATE eos_reuniones SET mail_at = terminada_at WHERE terminada_at IS NOT NULL;
