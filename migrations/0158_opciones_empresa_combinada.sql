-- Opciones de proveedor/impresor que quedaron atadas a una empresa combinada (archivada con merged_into).
-- Antes del 17/12/2026 merge_records del conector no pasaba por la ruta de la API y no las movía.
-- Dos pasadas por si hubo combinaciones encadenadas.
UPDATE produccion_opciones
SET company_id = (SELECT merged_into FROM records WHERE id = produccion_opciones.company_id)
WHERE company_id IN (SELECT id FROM records WHERE merged_into IS NOT NULL);

UPDATE produccion_opciones
SET company_id = (SELECT merged_into FROM records WHERE id = produccion_opciones.company_id)
WHERE company_id IN (SELECT id FROM records WHERE merged_into IS NOT NULL);
