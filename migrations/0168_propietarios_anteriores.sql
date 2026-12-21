-- «Propietarios anteriores» en contactos y empresas (pedido de Rodrigo del 17/12/2026; src/worker/propietarios.ts).
-- Quiénes tuvieron el registro antes que el propietario de hoy, al menos un mes sumando todas sus veces, sacado del
-- historial de «Propietario». Propiedad de solo lectura (ids separados por «;»), justo después de «Propietario».
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only)
  SELECT object_type, 'propietarios_anteriores', 'Propietarios anteriores', 'multienum', '[]', group_name,
    'Quiénes lo tuvieron antes que el propietario de hoy, al menos un mes (sumando todas sus veces), según el historial de «Propietario». Se calcula sola. No cuenta como propietario: no entra en el filtro «Propietario» ni da permiso para verlo.',
    display_order, 1, 1
  FROM properties WHERE name = 'owner_id' AND object_type IN ('contact', 'company');

-- Cola de registros para recalcular (la vacía el cron de a tandas: drenarCola). Arranca con los que ya tienen algún cambio
-- de propietario anotado; los demás no tienen anteriores que mostrar.
CREATE TABLE IF NOT EXISTS propietarios_cola (record_id INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO propietarios_cola (record_id)
  SELECT DISTINCT c.record_id FROM changes c JOIN records r ON r.id = c.record_id AND r.object_type IN ('contact', 'company')
  WHERE c.prop = 'owner_id' AND c.old_value IS NOT NULL;

-- En «Acerca de» de la ficha (y la vista previa), justo después de «Propietario», también si un administrador ya eligió los
-- datos («Elegir datos», settings.key_props). Se puede sacar de ahí como cualquier otro.
UPDATE settings SET value = json_set(value, '$.contact', json((SELECT json_group_array(v) FROM (
    SELECT value AS v, CAST(key AS INTEGER) * 2 AS o FROM json_each(settings.value, '$.contact')
    UNION ALL SELECT 'propietarios_anteriores', CAST(key AS INTEGER) * 2 + 1 FROM json_each(settings.value, '$.contact') WHERE value = 'owner_id'
    ORDER BY o))))
  WHERE key = 'key_props' AND json_valid(value) AND json_type(value, '$.contact') = 'array'
    AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.contact') WHERE value = 'propietarios_anteriores');
UPDATE settings SET value = json_set(value, '$.company', json((SELECT json_group_array(v) FROM (
    SELECT value AS v, CAST(key AS INTEGER) * 2 AS o FROM json_each(settings.value, '$.company')
    UNION ALL SELECT 'propietarios_anteriores', CAST(key AS INTEGER) * 2 + 1 FROM json_each(settings.value, '$.company') WHERE value = 'owner_id'
    ORDER BY o))))
  WHERE key = 'key_props' AND json_valid(value) AND json_type(value, '$.company') = 'array'
    AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.company') WHERE value = 'propietarios_anteriores');
