-- «Listos para entregar» del Cronograma (29/12/2026): lo listo que falta entregar y no está en la semana a la vista. Es una
-- parte chica de los artículos; con este índice parcial la consulta va directo a esos y no recorre toda la tabla. El texto
-- del WHERE tiene que ser igual al de la consulta (LISTOS_SQL en src/worker/cronograma.ts). Solo un índice: no cambia datos.
CREATE INDEX IF NOT EXISTS produccion_listos ON produccion(estado) WHERE estado IN ('listo para entergar', 'listo para entregar', 'parcial entregado');
