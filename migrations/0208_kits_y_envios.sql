-- Las tarjetas de Pedidos, los indicadores y las no conformidades buscan las piezas
-- por el id del kit. Sin este índice, cada artículo obliga a recorrer Producción.
CREATE INDEX IF NOT EXISTS produccion_kit_task ON produccion(kit_task)
  WHERE kit_task IS NOT NULL;

-- Marketing cuenta rebotes permanentes y quejas de los últimos 30 días según la fecha
-- de envío. Solo los correos afectados necesitan una entrada en el índice correspondiente.
CREATE INDEX IF NOT EXISTS mk_envios_rebotes_fecha ON mk_envios(enviado_at)
  WHERE rebote = 'Permanent';
CREATE INDEX IF NOT EXISTS mk_envios_quejas_fecha ON mk_envios(enviado_at)
  WHERE queja_at IS NOT NULL;
