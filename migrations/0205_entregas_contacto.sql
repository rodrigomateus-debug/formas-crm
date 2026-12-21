-- Avisos de entrega con dirección, contacto y horario (pedido de Rodrigo del 21/12/2026; src/worker/avisosEntrega.ts).
-- Quién recibe y en qué horario, en cada dirección de entrega del pedido (tarjeta «Entrega»). Antes iban sueltos en el detalle.
ALTER TABLE entrega_direcciones ADD COLUMN contacto TEXT;
ALTER TABLE entrega_direcciones ADD COLUMN horario TEXT;

-- Lo último que se le avisó al comercial de las entregas ya cerradas de cada pedido (el recorrido se da por cerrado a las
-- 16, dos días hábiles antes). Contra esto se compara el cronograma para avisar solo lo que cambió después.
CREATE TABLE entregas_avisadas (
  record_id INTEGER PRIMARY KEY,   -- el pedido
  estado TEXT NOT NULL,            -- JSON: por día, qué sale, a dónde, por qué expreso y a qué hora
  desde TEXT NOT NULL,             -- desde cuándo es lo último avisado
  aviso_id INTEGER NOT NULL,       -- el último aviso que había entonces (lo que otro aviso ya contó no se repite)
  pendiente TEXT                   -- un cambio visto en la revisión anterior: sale si en la siguiente sigue igual
);
