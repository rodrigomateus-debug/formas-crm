-- «Proveedor de» vale para cualquier empresa, también para un cliente que además le provee a Formas (pedido de Rodrigo
-- del 17/12/2026: «puede haber clientes, proveedores, impresores o una combinación»). La empresa con algo acá cuenta
-- como proveedor o impresor en Empresas, Producción, Recorridos y el conector, sin dejar de ser cliente.
UPDATE properties SET description = 'Si le provee a Formas: artículos (proveedor), impresión (impresor) o las dos cosas. Vale también para un cliente: sigue siendo cliente y además aparece como proveedor o impresor.'
WHERE object_type = 'company' AND name = 'proveedor_de';
