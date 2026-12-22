-- No conformidades, parte 6 (pedido de Rodrigo del 09/12/2026; doc de mejoras del 02/11, P3 y P11; docs/NO-CONFORMIDADES.md).
-- P3: el cliente dentro del registro: cuándo se le habló, qué se le ofreció, si lo aceptó y qué tan conforme quedó (1 a 5).
ALTER TABLE no_conformidades ADD COLUMN cliente_contacto TEXT;
ALTER TABLE no_conformidades ADD COLUMN cliente_oferta TEXT;
ALTER TABLE no_conformidades ADD COLUMN cliente_acepto TEXT;
ALTER TABLE no_conformidades ADD COLUMN satisfaccion INTEGER;
ALTER TABLE no_conformidades ADD COLUMN satisfaccion_obs TEXT;
-- P11: el reclamo al proveedor: a quién, cuándo y qué respondió (lo recuperado ya está en `recupero`, parte 4).
ALTER TABLE no_conformidades ADD COLUMN proveedor TEXT;
ALTER TABLE no_conformidades ADD COLUMN proveedor_reclamo TEXT;
ALTER TABLE no_conformidades ADD COLUMN proveedor_respuesta TEXT;
CREATE INDEX IF NOT EXISTS nc_items_codigo ON no_conformidad_items(codigo);
