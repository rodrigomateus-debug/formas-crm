-- Grupos de empresas (pedido de Rodrigo del 30/11/2026: Gulf y DeltaPatagonia). Dos empresas pueden estar relacionadas de
-- dos maneras, y se elige en la ficha (tarjeta «Empresas del grupo», src/worker/grupos.ts, docs/GRUPOS.md):
--   · Mismo grupo · se mide junto: cada una con su ficha (dominio, contactos, negocios, pedidos, propietaria), pero el
--     estado del cliente y las compras se calculan con las compras de todas (scripts/clientes.mjs).
--   · Relacionada · se mide aparte: solo la asociación entre las dos empresas, como hasta ahora.
-- Un grupo tiene un nombre principal, que se elige (por ejemplo «Gulf»), y es el que se muestra.
CREATE TABLE IF NOT EXISTS grupos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  compras TEXT,                -- totales del grupo (JSON, las mismas claves que las compras de una empresa), del cálculo de cada noche
  compras_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by INTEGER
);
-- Cada empresa está en un solo grupo.
CREATE TABLE IF NOT EXISTS grupo_empresas (
  company_id INTEGER PRIMARY KEY,
  grupo_id INTEGER NOT NULL,
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  added_by INTEGER
);
CREATE INDEX IF NOT EXISTS grupo_empresas_grupo ON grupo_empresas(grupo_id);

-- «Grupo»: el nombre principal del grupo (para la columna y los filtros de la lista). «Estado propio»: el de la empresa sola;
-- en un grupo que se mide junto, «Estado del cliente» es el del grupo.
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('company', 'grupo', 'Grupo', 'string', '[]', 'Compras', 'El grupo de empresas que se mide junto (se arma en la ficha, tarjeta «Empresas del grupo»). Con grupo, el estado del cliente es el del grupo.', 898, 1, 1, 0, 0);
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only, in_create_form, required)
  VALUES ('company', 'estado_propio', 'Estado propio (sin el grupo)', 'enum', '[{"value": "Nuevo", "label": "Nuevo"}, {"value": "Activo", "label": "Activo"}, {"value": "Recuperado", "label": "Recuperado"}, {"value": "En riesgo", "label": "En riesgo"}, {"value": "Perdido", "label": "Perdido"}, {"value": "Dormido", "label": "Dormido"}]', 'Compras', 'El estado con las compras de esta empresa sola (todas sus razones sociales). Sin grupo es igual al estado del cliente.', 899, 1, 1, 0, 0);
UPDATE properties SET description = description || ' En un grupo que se mide junto, es el estado del grupo (el de la empresa sola está en «Estado propio»).'
  WHERE object_type = 'company' AND name = 'estado_cliente' AND description NOT LIKE '%grupo%';

-- El primer grupo (mismo pedido): «Gulf», con GULF OIL ARGENTINA S.A. y DeltaPatagonia, que se miden juntas. Solo si las
-- dos empresas están (en una base nueva o de prueba no hace nada). El estado del grupo lo calcula la corrida de compras.
INSERT INTO grupos (nombre)
  SELECT 'Gulf' WHERE (SELECT COUNT(*) FROM records WHERE id IN (55895735069, 54898883891) AND object_type = 'company' AND archived = 0) = 2
    AND NOT EXISTS (SELECT 1 FROM grupo_empresas WHERE company_id IN (55895735069, 54898883891));
INSERT OR IGNORE INTO grupo_empresas (company_id, grupo_id)
  SELECT r.id, (SELECT MAX(id) FROM grupos WHERE nombre = 'Gulf') FROM records r
  WHERE r.id IN (55895735069, 54898883891) AND r.archived = 0 AND (SELECT MAX(id) FROM grupos WHERE nombre = 'Gulf') IS NOT NULL;
UPDATE records SET props = json_set(props, '$.grupo', 'Gulf')
  WHERE id IN (SELECT company_id FROM grupo_empresas WHERE grupo_id = (SELECT MAX(id) FROM grupos WHERE nombre = 'Gulf'));
