-- EOS, quinta parte: lo que cambia poco (docs/EOS.md, src/worker/eosFijo.ts). Todo es de un equipo y lo ven solo quienes participan.

-- Responsables: cada función, de quién es y de cuál depende.
CREATE TABLE eos_funciones (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  padre_id INTEGER,            -- la función de la que depende
  nombre TEXT NOT NULL,
  user_id INTEGER,             -- quién la cubre, si usa el Hub (participe o no del equipo)
  persona TEXT,                -- o el nombre, si no usa el Hub
  hace TEXT,                   -- por qué responde, uno por renglón
  area TEXT,                   -- qué números ve primero en su Inicio; vacío, según su perfil
  x INTEGER,                   -- dónde la dejaron en el diagrama; vacío, se acomoda sola
  y INTEGER,
  archivado_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_funciones_equipo ON eos_funciones(equipo_id, id);
CREATE INDEX eos_funciones_user ON eos_funciones(user_id) WHERE user_id IS NOT NULL;

-- Con quién trabaja: una flecha entre dos funciones, con qué le pasa o le pide una a la otra.
CREATE TABLE eos_flechas (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  de_id INTEGER NOT NULL,
  a_id INTEGER NOT NULL,
  texto TEXT
);
CREATE UNIQUE INDEX eos_flechas_par ON eos_flechas(de_id, a_id);
CREATE INDEX eos_flechas_equipo ON eos_flechas(equipo_id, id);

-- La Visión, en una página.
CREATE TABLE eos_vision (
  equipo_id INTEGER PRIMARY KEY,
  valores TEXT,                -- uno por renglón
  foco TEXT,
  meta_10 TEXT,
  marketing TEXT,
  foto_3 TEXT,                 -- uno por renglón
  updated_by INTEGER,
  updated_at TEXT NOT NULL
);
-- El plan de cada año: sus metas. Cada roca puede decir a cuál responde.
CREATE TABLE eos_metas (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  anio INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX eos_metas_equipo ON eos_metas(equipo_id, anio, orden, id);
ALTER TABLE eos_rocas ADD COLUMN meta_id INTEGER;

-- The Formas Way: los procesos clave.
CREATE TABLE eos_procesos (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  duenio_id INTEGER,
  numero_id INTEGER,           -- el número del tablero en el que se ve si se sigue
  pasos TEXT NOT NULL DEFAULT '[]',   -- [{texto, ruta}]: ruta, la pantalla del Hub donde se hace
  detalle_url TEXT,            -- dónde está escrito en detalle
  borrador INTEGER NOT NULL DEFAULT 0,
  orden INTEGER NOT NULL DEFAULT 0,
  archivado_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_procesos_equipo ON eos_procesos(equipo_id, orden, id);
-- Qué proceso falló, en un asunto.
ALTER TABLE eos_asuntos ADD COLUMN proceso_id INTEGER;
CREATE INDEX eos_asuntos_proceso ON eos_asuntos(proceso_id, created_at) WHERE proceso_id IS NOT NULL;

-- Por cuál de los valores de la Visión es un reconocimiento, como estaba escrito ese día.
ALTER TABLE eos_titulares ADD COLUMN valor TEXT;
-- Qué números del tablero ve cada uno en su Inicio, si los eligió: una lista de ids. Vacío: los suyos y los de su función.
ALTER TABLE eos_miembros ADD COLUMN inicio TEXT;
