-- Correcciones del chequeo de datos (guardia del 23/12/2026; docs/SALUD.md, parte 4).
--
-- La carga desde HubSpot volvió a asociar negocios con registros que en el Hub ya se habían combinado en otro: esas
-- asociaciones no se veían en el que quedó. Pasan al que quedó (el último, si hubo combinaciones encadenadas) y se sacan las
-- viejas; la principal sigue siendo la principal. Es el mismo arreglo de «Asociaciones a registros combinados» de Salud
-- del Hub (src/worker/combinados.ts;
-- test/asociaciones-combinados.test.mjs controla que sean iguales).
WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)
  INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
  SELECT a.from_type, q.ult, a.to_type, COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.to_id), a.to_id), a.label, a.is_primary AND NOT EXISTS (SELECT 1 FROM associations z WHERE z.from_id = q.ult
    AND z.to_type = a.to_type AND z.is_primary = 1 AND z.to_id NOT IN (SELECT id FROM queda)), a.created_at
  FROM queda q CROSS JOIN associations a ON a.from_id = q.id WHERE q.ult != COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.to_id), a.to_id);

WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)
  INSERT OR IGNORE INTO associations (from_type, from_id, to_type, to_id, label, is_primary, created_at)
  SELECT a.from_type, COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.from_id), a.from_id), a.to_type, q.ult, a.label, a.is_primary AND NOT EXISTS (SELECT 1 FROM associations z WHERE z.from_id = COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.from_id), a.from_id)
    AND z.to_type = a.to_type AND z.is_primary = 1 AND z.to_id NOT IN (SELECT id FROM queda)), a.created_at
  FROM queda q CROSS JOIN associations a ON a.to_id = q.id WHERE q.ult != COALESCE((SELECT o.ult FROM queda o WHERE o.id = a.from_id), a.from_id);

WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)
  DELETE FROM associations WHERE from_id IN (SELECT id FROM queda) OR to_id IN (SELECT id FROM queda);

-- Lo mismo con las actividades (notas, mails, tareas) que esa carga dejó en un registro combinado.
WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)
  INSERT OR IGNORE INTO activity_links (activity_id, record_id, object_type)
  SELECT l.activity_id, q.ult, l.object_type FROM queda q CROSS JOIN activity_links l ON l.record_id = q.id;

WITH RECURSIVE camino(id, ult) AS (
    SELECT id, merged_into FROM records WHERE merged_into IS NOT NULL
    UNION SELECT c.id, r.merged_into FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NOT NULL
  ), queda(id, ult) AS MATERIALIZED (SELECT c.id, c.ult FROM camino c JOIN records r ON r.id = c.ult WHERE r.merged_into IS NULL)
  DELETE FROM activity_links WHERE record_id IN (SELECT id FROM queda);
