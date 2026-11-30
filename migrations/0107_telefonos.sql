-- Buscar al cliente por su número de WhatsApp en el buscador de arriba (records.ts: telefonosDe, telefonoBuscado).
-- `telefonos`: todos los teléfonos del registro normalizados y entre espacios (« 1155551234 3515551234 »), no solo el
-- primero como `phone`. `telefonos_v`: con qué versión de las reglas se calcularon; el cron completa los que tienen una
-- versión vieja (completarTelefonos), así que los que ya estaban se llenan solos en las primeras corridas.
ALTER TABLE records ADD COLUMN telefonos TEXT;
ALTER TABLE records ADD COLUMN telefonos_v INTEGER NOT NULL DEFAULT 0;
-- Los negocios no tienen teléfonos: no hace falta que el cron pase por ellos.
UPDATE records SET telefonos_v = 1 WHERE object_type = 'deal';
CREATE INDEX IF NOT EXISTS records_telefonos_v ON records(telefonos_v);
