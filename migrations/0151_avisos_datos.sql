-- Avisos de entregas al comercial (15/12/2026): lo que hace falta para armar un mail claro (de qué día a qué día, qué sale
-- y qué falta), en JSON. Solo lo usan los avisos de entregas (entrega_fecha, entrega_parte); los demás lo dejan vacío.
ALTER TABLE avisos ADD COLUMN datos TEXT;
