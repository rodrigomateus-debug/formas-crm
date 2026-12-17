-- «Relación» es una sola propiedad de varias opciones (decisión de Rodrigo del 17/12/2026): «Tipo de relación» y
-- «Proveedor de» se pisaban. Una empresa puede ser cliente, proveedor (de artículos), impresor, equipo de Formas u otro,
-- y varias cosas a la vez («cliente;impresor»). Vacío sigue siendo cliente (src/worker/relacion.ts).

UPDATE properties SET label = 'Relación', type = 'multienum',
  options = '[{"value": "cliente", "label": "Cliente / prospecto"}, {"value": "proveedor", "label": "Proveedor"}, {"value": "impresor", "label": "Impresor"}, {"value": "equipo", "label": "Equipo Formas"}, {"value": "otro", "label": "Otro"}]',
  description = 'Puede ser varias a la vez (por ejemplo, cliente e impresor). Vacío = cliente. Sus contactos la heredan. Los que no son clientes no aparecen en las listas por defecto.'
WHERE name = 'tipo_de_relacion' AND object_type IN ('company', 'contact');

-- Las empresas con «Proveedor de»: artículos → Proveedor, impresión → Impresor. Si eran cliente (o vacío, que es cliente)
-- siguen siendo cliente; equipo y otro se conservan. El tipo «Proveedor» sin «Proveedor de» queda como está.
UPDATE records SET props = json_set(props, '$.tipo_de_relacion', trim(
    CASE WHEN COALESCE(json_extract(props, '$.tipo_de_relacion'), '') IN ('', 'cliente') THEN 'cliente;' ELSE '' END
    || CASE WHEN json_extract(props, '$.proveedor_de') LIKE '%articulos%' THEN 'proveedor;' ELSE '' END
    || CASE WHEN json_extract(props, '$.proveedor_de') LIKE '%impresion%' THEN 'impresor;' ELSE '' END
    || CASE WHEN json_extract(props, '$.tipo_de_relacion') = 'equipo' THEN 'equipo;' ELSE '' END
    || CASE WHEN json_extract(props, '$.tipo_de_relacion') = 'otro' THEN 'otro;' ELSE '' END, ';'))
WHERE object_type = 'company' AND COALESCE(json_extract(props, '$.proveedor_de'), '') != '';

-- «Proveedor de» deja de verse (el dato queda guardado en cada empresa, no se borra).
UPDATE properties SET archived = 1 WHERE object_type = 'company' AND name = 'proveedor_de';

-- Antes «Proveedores» del filtro de relación también traía a los impresores (los que tenían «Proveedor de»). Las vistas
-- guardadas (pestañas compartidas como «Proveedores» y las de cada uno, y «Todos»/«Míos» guardadas) que lo tenían elegido
-- suman «Impresores», así siguen mostrando lo mismo.
UPDATE views SET config = json_insert(config, '$.relacion[#]', 'impresor')
WHERE object_type IN ('company', 'contact') AND json_valid(config)
  AND EXISTS (SELECT 1 FROM json_each(views.config, '$.relacion') WHERE value = 'proveedor')
  AND NOT EXISTS (SELECT 1 FROM json_each(views.config, '$.relacion') WHERE value = 'impresor');
UPDATE view_defaults SET config = json_insert(config, '$.relacion[#]', 'impresor')
WHERE object_type IN ('company', 'contact') AND json_valid(config)
  AND EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.relacion') WHERE value = 'proveedor')
  AND NOT EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.relacion') WHERE value = 'impresor');
