-- Kits desglosados (pedido de Rodrigo del 02/12/2026): la pieza de un kit es una subtarea de ClickUp dentro del artículo
-- del kit (no directo del PDV). `kit_task`: ese artículo; NULL en los artículos comunes y en los PDV.
ALTER TABLE produccion ADD COLUMN kit_task TEXT;
