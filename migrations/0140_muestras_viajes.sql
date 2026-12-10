-- Muestras en Recorridos (docs/MUESTRAS.md, «Viajes»): el encargo que pidió el viaje de una muestra (retirarla del proveedor,
-- llevarla al cliente o retirarla del cliente). Cuando el encargo queda hecho, la muestra cambia de estado sola.
ALTER TABLE encargos ADD COLUMN muestra_id INTEGER;
ALTER TABLE encargos ADD COLUMN muestra_viaje TEXT;   -- 'retirar_proveedor' | 'llevar_cliente' | 'retirar_cliente'
CREATE INDEX encargos_muestra ON encargos(muestra_id) WHERE muestra_id IS NOT NULL;
