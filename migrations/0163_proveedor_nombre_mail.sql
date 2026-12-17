-- Proveedores e impresores (pedido de Rodrigo del 17/12/2026):
-- 1) «El nombre en producción debería ser el mismo que la empresa, no hagamos que haya doble»: la opción atada a una
--    empresa del CRM pasa a llamarse como la empresa (después se mantiene sola: produccion.ts, nombresDeEmpresa).
-- 2) «Agreguemos un mail de contacto para que el mail automático vaya dirigido a ese proveedor o impresor»: «Mail para
--    Producción» en la empresa.

-- El nombre que tenía (el de ClickUp o el que se escribió) queda en nombre_origen: sirve para reconocerlo si alguien lo
-- vuelve a escribir así («Dimilito» es «Mad Serigrafía (Dimilito)»).
ALTER TABLE produccion_opciones ADD COLUMN nombre_origen TEXT;
UPDATE produccion_opciones SET nombre_origen = nombre;
UPDATE produccion_opciones SET nombre = (SELECT r.name FROM records r WHERE r.id = produccion_opciones.company_id)
WHERE company_id IS NOT NULL AND EXISTS (SELECT 1 FROM records r WHERE r.id = produccion_opciones.company_id AND r.archived = 0
  AND TRIM(COALESCE(r.name, '')) != '' AND r.name != produccion_opciones.nombre);

INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
VALUES ('company', 'mail_produccion', 'Mail para Producción', 'email', '[]', 'Información de la empresa',
  'Si es proveedor o impresor: a dónde le llega el mail de Producción con lo que tiene que hacer. Si queda vacío, va al primer contacto con mail de la empresa.', 14, 1, 0, 0, 0);
