-- «Referido» separado de «Ejecutiva de cuentas» (30/12/2026; docs/REFERIDOS.md).
--
-- En «Medio de origen» (negocios) y «Canal de contacto» (contactos), el valor `Ejecutiva de cuentas` se leía «Referido», y
-- los reportes contaban como recomendación a clientes que ya atendía la ejecutiva. Ese valor pasa a leerse como lo que es
-- y «Referido» es una opción propia, para cuando alguien recomendó de verdad.
-- Solo cambia la etiqueta de esa opción: si alguien la agregó o la renombró a mano, o tiene otras, no se pisan.
UPDATE properties SET options = (
  SELECT json_group_array(json(o.v)) FROM (
    SELECT j.key * 2 AS n, CASE WHEN json_extract(j.value, '$.value') = 'Ejecutiva de cuentas' AND json_extract(j.value, '$.label') = 'Referido'
      THEN json_set(j.value, '$.label', 'Ejecutiva de cuentas') ELSE j.value END AS v FROM json_each(properties.options) j
    UNION ALL
    SELECT j.key * 2 + 1, json_object('value', 'Referido', 'label', 'Referido') FROM json_each(properties.options) j
      WHERE json_extract(j.value, '$.value') = 'Ejecutiva de cuentas'
    ORDER BY 1) o)
WHERE ((object_type = 'deal' AND name = 'origen_del_negocio') OR (object_type = 'contact' AND name = 'origen_del_contacto'))
  AND EXISTS (SELECT 1 FROM json_each(properties.options) j WHERE json_extract(j.value, '$.value') = 'Ejecutiva de cuentas')
  AND NOT EXISTS (SELECT 1 FROM json_each(properties.options) j WHERE json_extract(j.value, '$.value') = 'Referido');

UPDATE properties SET description = trim(description || ' «Referido» solo si alguien lo recomendó; si ya es cliente de la ejecutiva, «Ejecutiva de cuentas».')
WHERE ((object_type = 'deal' AND name = 'origen_del_negocio') OR (object_type = 'contact' AND name = 'origen_del_contacto'))
  AND description NOT LIKE '%solo si alguien lo recomendó%';

-- Los referidos de verdad pasan a la opción nueva: los que tienen «Tipo de origen» Referido y, fuera de Corporate, los
-- negocios de un contacto con ese tipo. Primero el historial: es también la lista para volver atrás.
INSERT INTO changes (record_id, prop, old_value, new_value, source)
SELECT r.id, 'origen_del_contacto', 'Ejecutiva de cuentas', 'Referido', 'referido-0249' FROM records r
WHERE r.object_type = 'contact' AND json_extract(r.props, '$.origen_del_contacto') = 'Ejecutiva de cuentas'
  AND json_extract(r.props, '$.tipo_de_origen') = 'Referido';

INSERT INTO changes (record_id, prop, old_value, new_value, source)
SELECT r.id, 'origen_del_negocio', 'Ejecutiva de cuentas', 'Referido', 'referido-0249' FROM records r
WHERE r.object_type = 'deal' AND json_extract(r.props, '$.origen_del_negocio') = 'Ejecutiva de cuentas'
  AND (json_extract(r.props, '$.tipo_de_origen') = 'Referido'
    OR (COALESCE(r.pipeline_id, '') <> '674405796' AND EXISTS (SELECT 1 FROM associations a JOIN records c ON c.id = a.to_id
      WHERE a.from_id = r.id AND a.to_type = 'contact' AND json_extract(c.props, '$.tipo_de_origen') = 'Referido')));

UPDATE records SET props = json_set(props, '$.origen_del_contacto', 'Referido')
WHERE id IN (SELECT record_id FROM changes WHERE source = 'referido-0249' AND prop = 'origen_del_contacto');
UPDATE records SET props = json_set(props, '$.origen_del_negocio', 'Referido')
WHERE id IN (SELECT record_id FROM changes WHERE source = 'referido-0249' AND prop = 'origen_del_negocio');
