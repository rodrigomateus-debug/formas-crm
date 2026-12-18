-- Tabla de Producción más rápida (Rodrigo 18/12/2026: «a veces tarda mucho»). Las consultas que miran los artículos de
-- cada PDV («a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.estado …»: la lista de Producción, el Cronograma, el Depósito y
-- «Listos para avanzar») iban por idx_produccion_talles_v (es_pdv) y recorrían todos los artículos por cada PDV: la lista
-- leía unas 840.000 filas por carga (Salud del Hub, 290 ms de base cada vez). Con este índice van directo a los artículos
-- del PDV y no tocan la tabla (índice que cubre). Reemplaza a produccion_pdv (pdv_task), que queda incluido.
-- Solo índices: no cambia datos.
CREATE INDEX IF NOT EXISTS produccion_pdv_estado ON produccion(pdv_task, es_pdv, estado);
DROP INDEX IF EXISTS produccion_pdv;
