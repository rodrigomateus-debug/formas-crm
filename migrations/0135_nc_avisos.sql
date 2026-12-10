-- No conformidades, parte 2 (docs/NO-CONFORMIDADES.md): avisos al área por mail y en la campanita, con las reglas de Formas
-- Studio, y «La tomo» (quien la toma queda de responsable, con una tarea).

-- Qué ya se avisó, para no repetir: el área avisada, si se avisó que es Grave o Crítica y el cierre.
ALTER TABLE no_conformidades ADD COLUMN avisado_area TEXT;
ALTER TABLE no_conformidades ADD COLUMN avisado_grave INTEGER NOT NULL DEFAULT 0;
ALTER TABLE no_conformidades ADD COLUMN avisado_cierre TEXT;
-- La tarea de quien la tomó.
ALTER TABLE no_conformidades ADD COLUMN tarea_id INTEGER;

-- El aviso de una no conformidad (kind 'nc').
ALTER TABLE avisos ADD COLUMN nc_id INTEGER;
CREATE INDEX avisos_nc ON avisos(nc_id, user_id);
