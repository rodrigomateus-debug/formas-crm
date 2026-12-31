-- Tipo de cliente de cada pedido (docs/TIPO-DE-CLIENTE.md, Ro 31/12/2026): nuevo, recuperado o ya activo, mirando todo su grupo.
-- Cada compra de Finnegans (y la historia anterior a abril de 2023), para saber quién ya compraba. Sin importes. La carga cada mañana
-- scripts/clientes.mjs.
CREATE TABLE compras_cliente (
  clave TEXT PRIMARY KEY,        -- el pedido de Finnegans («PEDVTASTP - 123») o «H …» en lo anterior
  fecha TEXT NOT NULL,
  cuit TEXT,                     -- solo números
  nombre TEXT NOT NULL,          -- la razón social para comparar (companyKey)
  cliente TEXT NOT NULL,
  vendedor TEXT,
  unidad TEXT
) WITHOUT ROWID;
CREATE INDEX compras_cliente_cuit ON compras_cliente(cuit, fecha);
CREATE INDEX compras_cliente_nombre ON compras_cliente(nombre, fecha);
CREATE INDEX compras_cliente_fecha ON compras_cliente(fecha);

-- Cómo salió la marca de cada pedido y, si alguien la corrigió, qué puso y por qué.
CREATE TABLE pedido_tipo_cliente (
  record_id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,            -- el automático: Nuevo | Recuperado | Ya activo | No se sabe
  desde TEXT NOT NULL,           -- el día que se mira: el del pedido o, si vino de Darwin, el de la consulta
  de_darwin INTEGER NOT NULL DEFAULT 0,
  ant_clave TEXT,                -- la última compra anterior de la empresa o su grupo
  ant_fecha TEXT,
  ant_cliente TEXT,
  ant_company_id INTEGER,
  ant_vendedor TEXT,
  ant_unidad TEXT,
  ant_record_id INTEGER,         -- ese pedido, si está en el Hub
  mano TEXT,                     -- lo que puso una persona; gana sobre el automático
  mano_motivo TEXT,
  mano_company_id INTEGER,       -- la empresa que ya compraba, si la dijo
  mano_user_id INTEGER,
  mano_at TEXT
);

INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required) VALUES
  ('order', 'tipo_de_cliente', 'Tipo de cliente', 'enum', '[{"value":"Nuevo","label":"Nuevo"},{"value":"Recuperado","label":"Recuperado"},{"value":"Ya activo","label":"Ya activo"},{"value":"No se sabe","label":"No se sabe"}]', 'Tipo de cliente', 'Nuevo: ni la empresa ni su grupo habían comprado. Ya activo: compraron en los 12 meses anteriores. Recuperado: compraron antes de eso. Se calcula solo y se corrige en la ficha.', 950, 1, 1, 0, 0),
  ('order', 'tipo_de_cliente_a_mano', 'Tipo de cliente corregido a mano', 'bool', '[]', 'Tipo de cliente', 'Una persona corrigió el tipo de cliente que había calculado el Hub.', 950, 1, 1, 0, 0),
  ('order', 'compra_anterior', 'Compra anterior', 'date', '[]', 'Tipo de cliente', 'La última compra de la empresa o de su grupo antes de este pedido.', 951, 1, 1, 0, 0),
  ('order', 'compra_anterior_de', 'Quién compró antes', 'string', '[]', 'Tipo de cliente', 'La empresa o razón social de la compra anterior, si no es la misma del pedido.', 952, 1, 1, 0, 0),
  ('order', 'lo_atendia', 'Lo atendía', 'string', '[]', 'Tipo de cliente', 'Quién hizo la compra anterior y en qué unidad, según Finnegans.', 953, 1, 1, 0, 0),
  ('order', 'vino_de_darwin', 'Vino de Darwin', 'bool', '[]', 'Tipo de cliente', 'Su negocio tiene una conversación de Darwin.', 954, 1, 1, 0, 0);

-- Quien guardó su «Todos» o «Míos» de Pedidos ve la columna al lado de la etapa (administradores y lado comercial). Si la saca y guarda, no vuelve.
UPDATE view_defaults SET config = json_set(config, '$.columns', json(replace(json_extract(config, '$.columns'), '"hs_pipeline_stage"', '"hs_pipeline_stage","tipo_de_cliente"')))
WHERE object_type = 'order' AND json_valid(config) AND user_id IN (SELECT id FROM users WHERE role = 'admin' OR profile IN ('comercial', 'backoffice'))
  AND EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.columns') WHERE value = 'hs_pipeline_stage')
  AND NOT EXISTS (SELECT 1 FROM json_each(view_defaults.config, '$.columns') WHERE value = 'tipo_de_cliente')
  AND EXISTS (SELECT 1 FROM records WHERE object_type = 'deal');   -- en Soutex no se calcula
