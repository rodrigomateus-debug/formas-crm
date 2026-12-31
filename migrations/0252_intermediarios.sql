-- Intermediarios de compra (pedido de Rodrigo del 07/12/2026). Hay agencias que le compran a Formas a nombre de una marca:
-- facturan ellas, pero el producto es para otra empresa (la marca), y pueden comprar para varias marcas de distintas
-- vendedoras. No son un grupo económico: su venta es de la marca. Ver docs/INTERMEDIARIOS.md y src/worker/intermediarios.ts.
--   · Empresa: «Intermediario de compra» (sí/no). En la lista se ve como columna y en la ficha como etiqueta.
--   · Negocio: «Cliente final», la empresa (la marca) para la que compra el intermediario. Se elige en la ficha del negocio
--     (tarjeta «Cliente final»); se guarda el id y el nombre, de solo lectura en el formulario.
--   · Pedido: el cliente final de cada pedido de Finnegans de un intermediario, por N° de PDV (tabla de abajo), para que el
--     tablero sume esa venta a la marca. Va por número y no por registro porque la historia de pedidos de Finnegans no está
--     entera en el Hub. Un pedido sin fila propia toma el cliente final de su negocio.
INSERT INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
VALUES ('company', 'intermediario', 'Intermediario de compra', 'bool', '[]', 'Información de la empresa',
  'Compra a nombre de marcas (por ejemplo una agencia de compras): su venta se suma al cliente final de cada negocio y pedido, no a esta empresa. No es un grupo.', 14, 1, 0, 0, 0)
ON CONFLICT (object_type, name) DO UPDATE SET label = excluded.label, type = excluded.type, group_name = excluded.group_name,
  description = excluded.description, system = 1, read_only = 0, archived = 0;

INSERT INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
VALUES ('deal', 'cliente_final', 'Cliente final', 'string', '[]', 'Información del negocio',
  'En un negocio de un intermediario de compra: la marca para la que compra. Se elige en la tarjeta «Cliente final» de la ficha.', 40, 1, 1, 0, 0)
ON CONFLICT (object_type, name) DO UPDATE SET label = excluded.label, description = excluded.description, system = 1, read_only = 1, archived = 0;
INSERT INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
VALUES ('deal', 'cliente_final_id', 'Cliente final (id de la empresa)', 'number', '[]', 'Información del negocio',
  'El id de la empresa del cliente final (lo completa la tarjeta «Cliente final»).', 41, 1, 1, 0, 0)
ON CONFLICT (object_type, name) DO UPDATE SET label = excluded.label, description = excluded.description, system = 1, read_only = 1, archived = 0;

CREATE TABLE IF NOT EXISTS pedidos_cliente_final (
  pdv TEXT PRIMARY KEY,               -- solo el número («31689»), como pdv_finnegans
  intermediario_id INTEGER,           -- la empresa intermediaria que lo compró
  cliente_final_id INTEGER NOT NULL,  -- la empresa (marca) para la que compró
  importe REAL,                       -- neto sin IVA, para los montos de la ficha (del pedido del Hub o de Finnegans)
  fecha TEXT,
  nota TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by INTEGER
);
CREATE INDEX IF NOT EXISTS pedidos_cliente_final_cf ON pedidos_cliente_final(cliente_final_id);
CREATE INDEX IF NOT EXISTS pedidos_cliente_final_int ON pedidos_cliente_final(intermediario_id);
