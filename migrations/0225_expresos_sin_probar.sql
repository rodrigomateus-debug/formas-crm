-- Expresos «sin probar» (pedido de Rodrigo del 24/12/2026): uno agregado a la libreta que Formas todavía no usó. El
-- Cronograma lo propone después de los conocidos, con la marca a la vista, hasta que alguien lo marca como probado.
ALTER TABLE lugares ADD COLUMN sin_probar INTEGER NOT NULL DEFAULT 0;
