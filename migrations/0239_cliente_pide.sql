-- Cómo trabaja cada cliente (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md): lo que pide sí o sí, para avisar donde se
-- puede resolver. Arranca con los rótulos de las cajas; `tipo` deja lugar para lo que venga (horarios, remito, facturación).
-- Vale para una empresa (o, sin empresa en el Hub, para el nombre del cliente), para un lugar de entrega, o para los dos juntos:
-- hay depósitos que reciben para muchas marcas y piden lo mismo a todas.
CREATE TABLE IF NOT EXISTS cliente_pide (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,                         -- rotulo_oc | rotulo_codigo | rotulo_etiqueta
  company_id INTEGER REFERENCES records(id),
  clave TEXT,                                 -- el nombre del cliente para comparar, si no hay empresa
  nombre TEXT,                                -- cómo se llama el cliente
  grupo INTEGER NOT NULL DEFAULT 0,           -- 1: también las otras empresas de su grupo
  lugar TEXT,                                 -- la calle y altura para comparar (rotuloPide.ts)
  lugar_texto TEXT,
  detalle TEXT,                               -- de dónde salió o qué hay que tener en cuenta
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  borrada_at TEXT
);
CREATE INDEX IF NOT EXISTS cliente_pide_empresa ON cliente_pide(company_id) WHERE borrada_at IS NULL;

-- El nombre y el código que usa el cliente para cada producto: lo último que se usó, para la próxima.
-- `producto`: el nombre nuestro, sin importador, como en deposito_entran; en un genérico, vale solo para su pedido.
CREATE TABLE IF NOT EXISTS cliente_codigos (
  id INTEGER PRIMARY KEY,
  company_id INTEGER REFERENCES records(id),
  clave TEXT,
  producto TEXT NOT NULL,
  nuestro TEXT NOT NULL,
  nombre TEXT,
  codigo TEXT,
  record_id INTEGER REFERENCES records(id),   -- en qué pedido se usó
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cliente_codigos_empresa ON cliente_codigos(company_id, producto);
CREATE INDEX IF NOT EXISTS cliente_codigos_clave ON cliente_codigos(clave, producto);

-- El número de orden de compra del cliente para el rótulo: el que se escribió al imprimir o el que trae Finnegans. El archivo de la
-- orden sigue en oc_cliente. `numero` vacío con origen finnegans: se preguntó y no tiene.
CREATE TABLE IF NOT EXISTS rotulo_oc (
  record_id INTEGER PRIMARY KEY REFERENCES records(id),
  numero TEXT,
  origen TEXT NOT NULL CHECK (origen IN ('mano', 'finnegans')),
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL
);

-- «Imprimir igual»: cuándo se imprimió sin algo que el cliente pide, y por qué.
CREATE TABLE IF NOT EXISTS rotulo_igual (
  id INTEGER PRIMARY KEY,
  record_id INTEGER REFERENCES records(id),
  falta TEXT NOT NULL,
  motivo TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rotulo_igual_pedido ON rotulo_igual(record_id);
