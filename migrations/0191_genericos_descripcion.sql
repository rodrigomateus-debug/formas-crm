-- Artículos genéricos de Finnegans (21/12/2026, genericos.ts): los que el Hub armó con el nombre de la ficha genérica
-- («PRODUCCION SIMPLE … GENERICO») pasan a llamarse como la descripción de su renglón, donde la vendedora escribió el
-- producto. Solo los que todavía tienen el nombre genérico (nadie los renombró) y cuyo renglón dice algo útil.
UPDATE produccion SET nombre = (
    SELECT substr(TRIM(li.description), 1, 120) FROM line_items li
    WHERE li.clickup_task = produccion.task_id
      AND (instr(UPPER(li.code), '_GE_') > 0 OR substr(UPPER(TRIM(li.code)), -3) = '_GE')
      AND length(TRIM(COALESCE(li.description, ''))) >= 4 AND instr(UPPER(li.description), 'GENERIC') = 0
    ORDER BY li.id LIMIT 1)
  WHERE es_pdv = 0 AND instr(UPPER(nombre), 'GENERIC') > 0
    AND EXISTS (SELECT 1 FROM line_items li WHERE li.clickup_task = produccion.task_id
      AND (instr(UPPER(li.code), '_GE_') > 0 OR substr(UPPER(TRIM(li.code)), -3) = '_GE')
      AND length(TRIM(COALESCE(li.description, ''))) >= 4 AND instr(UPPER(li.description), 'GENERIC') = 0);
