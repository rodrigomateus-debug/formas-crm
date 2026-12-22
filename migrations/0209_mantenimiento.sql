-- La corrida de mantenimiento puede esperar si las sincronizaciones siguen en curso o D1 estuvo ocupada.
-- Las corridas anteriores siguen visibles pero no pueden habilitar un turno.
ALTER TABLE salud_corridas ADD COLUMN programada INTEGER;
ALTER TABLE salud_corridas ADD COLUMN ocupada INTEGER NOT NULL DEFAULT 0;
-- Solo mantenimiento. NULL en las otras corridas y en el historial anterior.
ALTER TABLE salud_corridas ADD COLUMN postergada INTEGER;
CREATE INDEX IF NOT EXISTS salud_corridas_fin ON salud_corridas(fin);

-- Recorrer sólo los pedidos que todavía tienen renglones sin su artículo de Producción.
CREATE INDEX IF NOT EXISTS line_items_sin_articulo ON line_items(record_id) WHERE clickup_task IS NULL;
