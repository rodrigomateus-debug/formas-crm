-- Agenda de expresos (pedido de Rodrigo del 21/12/2026): a qué ciudades y provincias lleva cada expreso de la libreta
-- (lugares de tipo expreso), separadas por coma. Con eso el Cronograma propone el expreso de una entrega al interior.
ALTER TABLE lugares ADD COLUMN destinos TEXT;
