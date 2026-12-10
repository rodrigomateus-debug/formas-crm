-- Chat interno de cada pedido (pedido de Producción, Rodrigo 10/12/2026): Producción y Logística hablan de un pedido sin
-- que lo vean los comerciales ni Back office («a veces son problemas que se solucionan y no quieren preocupar de más»).
-- Admin ve todo. Son mensajes de la misma conversación (conversacion.ts) marcados `interno`, que solo se leen, se cuentan
-- y se avisan a quien es del equipo (alcance.ts, equipoInterno). En la pantalla van en la pestaña «🔒 Interno».
ALTER TABLE mensajes ADD COLUMN interno INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS mensajes_interno ON mensajes(record_id, id) WHERE interno = 1;
-- Hasta qué mensaje interno leyó cada uno (la pestaña «Interno» se lee aparte de la de todos).
ALTER TABLE conversacion_participantes ADD COLUMN leido_interno_hasta INTEGER NOT NULL DEFAULT 0;
