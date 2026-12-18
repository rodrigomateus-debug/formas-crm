-- La fecha de creación de los pedidos, clara (pedido de Rodrigo del 18/12/2026: «es importante que esté bien clara la fecha
-- de creación de los pedidos, tanto en Producción como en Pedidos»). La fecha real es la del pedido de venta en Finnegans
-- (fecha_pedido): es la que usa Producción en «Creado». El alta del registro en el Hub (createdate = created_at) no sirve
-- como fecha de creación: los de Finnegans quedan a las 12:00 UTC del día del pedido (se ven «09:00») y los de ClickUp se
-- dieron de alta todos juntos el 2/11/2026. Solo etiquetas: los nombres internos no cambian (conector e integraciones).
UPDATE properties SET label = 'Fecha de creación',
  description = 'La fecha del pedido de venta en Finnegans (la misma de «Creado» en Producción).'
  WHERE object_type = 'order' AND name = 'fecha_pedido';
UPDATE properties SET label = 'Alta en el Hub',
  description = 'Cuándo se cargó el registro en el Hub. La fecha de creación del pedido es la de Finnegans («Fecha de creación»).'
  WHERE object_type = 'order' AND name = 'createdate';
