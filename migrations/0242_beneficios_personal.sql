-- Beneficios al personal (Ro, 29/12/2026; docs/BENEFICIOS.md): los pedidos de quienes trabajan en la empresa, que compran a precio
-- diferenciado. Siguen el proceso, sin comercial y fuera de ventas. Las personas se cargan en el Hub: acá no va ningún nombre.
CREATE TABLE IF NOT EXISTS personal (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  doc TEXT,                                   -- el DNI, sin puntos (el del medio del CUIL)
  desde TEXT,                                 -- AAAA-MM-DD
  hasta TEXT,                                 -- cuándo se fue: sus pedidos de antes siguen siendo beneficios
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  borrada_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS personal_doc ON personal(doc) WHERE doc IS NOT NULL AND borrada_at IS NULL;

-- Qué se decidió de cada pedido y cómo estaba antes, para poder volver atrás.
CREATE TABLE IF NOT EXISTS beneficio_pedido (
  record_id INTEGER PRIMARY KEY REFERENCES records(id),
  estado TEXT NOT NULL CHECK (estado IN ('si', 'no', 'dudoso')),
  origen TEXT NOT NULL CHECK (origen IN ('auto', 'mano')),
  motivo TEXT,
  persona_id INTEGER REFERENCES personal(id),
  con_logo INTEGER NOT NULL DEFAULT 0,        -- 1: no se da por hecho que sus productos van sin logo
  owner_antes INTEGER,
  tipo_antes TEXT,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS beneficio_pedido_dudosos ON beneficio_pedido(at) WHERE estado = 'dudoso';

UPDATE properties SET options = json_insert(options, '$[#]', json('{"value":"BENEFICIOS AL PERSONAL","label":"Beneficios al personal"}'))
  WHERE object_type = 'order' AND name = 'tipo_de_pedido' AND options NOT LIKE '%BENEFICIOS AL PERSONAL%';
