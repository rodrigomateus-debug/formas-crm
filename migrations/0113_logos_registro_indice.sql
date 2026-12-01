-- «Última actividad» (records.ts, ultimaActividadSql) busca los logos de cada pedido o negocio por record_id, que no tenía
-- índice: cada recálculo recorría la tabla entera (01/12/2026, carga de D1).
CREATE INDEX IF NOT EXISTS logos_record ON logos(record_id);
