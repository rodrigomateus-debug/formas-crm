-- Muestras (docs/MUESTRAS.md, «En el cliente y en Inicio»): el aviso de la campanita cuando una muestra lleva más de 30 días
-- en el cliente. `avisada_desde` es el `desde` de la vez que se avisó: se avisa una sola vez por cada vez que va al cliente.
ALTER TABLE avisos ADD COLUMN muestra_id INTEGER;
ALTER TABLE muestras ADD COLUMN avisada_desde TEXT;
