-- En Pedidos, el dueño del pedido se llama «Comercial», como en Producción (pedido de Rodrigo del 10/12/2026). Solo la
-- etiqueta: el nombre interno sigue siendo owner_id (lo usan el conector y las integraciones).
UPDATE properties SET label = 'Comercial' WHERE object_type = 'order' AND name = 'owner_id';
