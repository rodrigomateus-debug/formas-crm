-- La marca del cliente en contactos y negocios (parte 2 de docs/MARCAS.md, Ro 30/12/2026; src/worker/marcasRegistros.ts).
CREATE TABLE marca_registros (
  record_id INTEGER NOT NULL,             -- un contacto o un negocio
  marca_id INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'si',      -- si: es de esa marca; no: alguien dijo que no, y no se sugiere más
  user_id INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (record_id, marca_id)
);
CREATE INDEX marca_registros_marca ON marca_registros(marca_id, estado);

-- El mismo dato escrito en la ficha: sirve para la columna, los filtros, el buscador y los reportes, como en la empresa (0247).
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only)
  SELECT object_type, 'marcas', 'Marca del cliente', 'string', '[]', group_name,
    'De qué marcas de su empresa es, separadas por coma. Se elige arriba, en la ficha. El buscador también lo encuentra por ellas.', display_order, 1, 1
  FROM properties WHERE name = 'owner_id' AND object_type IN ('contact', 'deal');
