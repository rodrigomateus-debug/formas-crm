-- /api/meta consulta la versión junto con los datos de cada usuario. La versión cambia
-- en la misma transacción que el catálogo, incluso al migrar datos o editar desde otro Worker.
CREATE TABLE IF NOT EXISTS catalogo_inicio (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT NOT NULL
);
INSERT OR IGNORE INTO catalogo_inicio (id, version) VALUES (1, hex(randomblob(16)));

CREATE TRIGGER IF NOT EXISTS catalogo_properties_insert AFTER INSERT ON properties
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_properties_update AFTER UPDATE ON properties
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_properties_delete AFTER DELETE ON properties
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;

CREATE TRIGGER IF NOT EXISTS catalogo_pipelines_insert AFTER INSERT ON pipelines
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_pipelines_update AFTER UPDATE ON pipelines
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_pipelines_delete AFTER DELETE ON pipelines
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;

CREATE TRIGGER IF NOT EXISTS catalogo_stages_insert AFTER INSERT ON stages
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_stages_update AFTER UPDATE ON stages
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_stages_delete AFTER DELETE ON stages
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;

CREATE TRIGGER IF NOT EXISTS catalogo_teams_insert AFTER INSERT ON teams
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_teams_update AFTER UPDATE ON teams
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_teams_delete AFTER DELETE ON teams
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;

CREATE TRIGGER IF NOT EXISTS catalogo_tags_insert AFTER INSERT ON tags
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_tags_update AFTER UPDATE ON tags
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS catalogo_tags_delete AFTER DELETE ON tags
BEGIN UPDATE catalogo_inicio SET version = hex(randomblob(16)) WHERE id = 1; END;

-- Negocios por pipeline del usuario, sin leer las fichas de los negocios al abrir el Hub.
CREATE INDEX IF NOT EXISTS records_negocios_responsable ON records(owner_id, pipeline_id)
  WHERE object_type = 'deal' AND archived = 0;
