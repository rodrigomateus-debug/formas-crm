-- La bandeja recorre solo las solicitudes en curso y los errores, de más nueva a más vieja.
CREATE INDEX IF NOT EXISTS facturaciones_bandeja ON facturaciones(id DESC)
  WHERE estado NOT IN ('emitida', 'cancelada');
-- Buscar la solicitud siguiente del mismo pedido y su historial sin leer las demás facturas.
CREATE INDEX IF NOT EXISTS facturaciones_pedido_id ON facturaciones(record_id, id);
