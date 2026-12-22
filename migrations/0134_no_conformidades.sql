-- No conformidades en el Hub (pedido de Rodrigo del 09/12/2026; src/worker/noConformidades.ts, docs/NO-CONFORMIDADES.md).
-- Reemplazan al registro de Formas Studio: cada reclamo queda atado al pedido (y por él a la empresa y a los artículos de
-- Producción con su proveedor e impresor), en vez de vivir en una sola clave del KV de Studio.

CREATE TABLE no_conformidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  numero INTEGER NOT NULL UNIQUE,         -- NC-0001…
  record_id INTEGER,                      -- el pedido
  company_id INTEGER,                     -- la empresa del pedido, al cargarla
  pdv_task TEXT,                          -- el PDV en Producción
  npdv TEXT,
  cliente TEXT,
  unidad TEXT,                            -- unidad de negocio del pedido
  vendedor_id INTEGER,                    -- la ejecutiva de la cuenta (propietaria del pedido)
  fecha_reclamo TEXT NOT NULL,            -- AAAA-MM-DD
  canal TEXT NOT NULL DEFAULT 'Cliente',  -- por dónde llegó
  canal_otro TEXT,
  destino TEXT NOT NULL,                  -- Administración | Producción
  causa TEXT,
  severidad TEXT,                         -- Leve | Moderada | Grave | Crítica
  evento INTEGER NOT NULL DEFAULT 0,      -- 1: era para un evento con fecha
  fecha_preferida TEXT,
  descripcion TEXT NOT NULL,
  accion TEXT,
  area TEXT,                              -- área responsable
  responsable_id INTEGER,
  responsable_nombre TEXT,                -- las importadas de Studio sin usuario del Hub
  fecha_solucion TEXT,
  costo REAL,
  estado TEXT NOT NULL DEFAULT 'Pendiente de aprobación',
  fecha_cierre TEXT,
  verificacion TEXT,
  obs TEXT,
  todos_productos INTEGER NOT NULL DEFAULT 0,
  origen TEXT NOT NULL DEFAULT 'hub',     -- hub | mcp | studio
  studio_id TEXT UNIQUE,                  -- NC-0001 de Studio (importación)
  created_by INTEGER,
  cargo_nombre TEXT,                      -- quién la cargó, por nombre (las de Studio)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX nc_pedido ON no_conformidades(record_id);
CREATE INDEX nc_empresa ON no_conformidades(company_id);
CREATE INDEX nc_estado ON no_conformidades(estado);
CREATE INDEX nc_responsable ON no_conformidades(responsable_id);
CREATE INDEX nc_cargo ON no_conformidades(created_by);
CREATE INDEX nc_vendedor ON no_conformidades(vendedor_id);

-- Los productos afectados: un artículo de Producción (task_id) o, si el pedido no tiene, un renglón del pedido.
CREATE TABLE no_conformidad_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nc_id INTEGER NOT NULL,
  task_id TEXT,
  codigo TEXT,
  nombre TEXT NOT NULL,
  cantidad REAL,
  afectada REAL,                          -- unidades con el problema
  proveedor TEXT,                         -- nombre, al cargarla
  impresor TEXT
);
CREATE INDEX nc_items ON no_conformidad_items(nc_id);
CREATE INDEX nc_items_tarea ON no_conformidad_items(task_id);

-- Fotos, videos, audios y documentos: en R2 (binding DOCUMENTOS), bajo nc/.
CREATE TABLE no_conformidad_adjuntos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nc_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  nombre TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX nc_adjuntos ON no_conformidad_adjuntos(nc_id);

-- Qué cambió, quién y cuándo (el estado y cada campo).
CREATE TABLE no_conformidad_historial (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nc_id INTEGER NOT NULL,
  campo TEXT NOT NULL,
  de TEXT,
  a TEXT,
  user_id INTEGER,
  nombre TEXT,
  origen TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX nc_historial ON no_conformidad_historial(nc_id, created_at);
