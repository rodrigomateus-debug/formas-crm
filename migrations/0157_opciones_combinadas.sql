-- Combinar proveedores e impresores repetidos de Producción (pedido de Rodrigo del 17/12/2026: «esos que identificaste
-- combinalos, así no hay duplicados»). La opción repetida no se borra: queda apuntando a la que sigue (combinada_en),
-- sale de los desplegables y los productos que la tenían pasan a la que sigue. Así se puede ver qué se juntó y cuándo.
ALTER TABLE produccion_opciones ADD COLUMN combinada_en TEXT;      -- option_id de la que sigue
ALTER TABLE produccion_opciones ADD COLUMN combinada_at TEXT;
ALTER TABLE produccion_opciones ADD COLUMN combinada_por INTEGER;  -- usuario
