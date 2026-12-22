-- Prioridades (docs/PRIORIDADES.md): qué hizo el Claude de la persona con lo que le delegó, en una línea («Le escribió a
-- Ana; el borrador está en Decisiones»). Lo muestra «En manos de Claude» (pedido de Ro del 21/12/2026). Solo suma.
ALTER TABLE bandeja_avisos ADD COLUMN resultado TEXT;
