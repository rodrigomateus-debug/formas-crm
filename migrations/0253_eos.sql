-- EOS dentro del Hub (pedido de Dirección, 31/12/2026; docs/EOS.md; src/worker/eosEquipos.ts y eosReunion.ts).
-- Lo ve solo quien participa de algún equipo (eos_miembros): ni los administradores que no participan.
-- `version` sube con cada cambio del equipo: las pantallas abiertas preguntan por ella y solo si cambió vuelven a leer todo.
CREATE TABLE eos_equipos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  lider_id INTEGER NOT NULL,
  padre_id INTEGER,                       -- de qué equipo depende; sin padre, es el de Dirección: sus rocas de empresa las ven todos
  dia INTEGER NOT NULL DEFAULT 1,         -- 1 lunes … 7 domingo
  hora TEXT NOT NULL DEFAULT '12:00',     -- hora de Argentina
  minutos TEXT NOT NULL DEFAULT '[5,5,5,5,5,55,10]',   -- cuánto dura cada parte
  anota_id INTEGER,                       -- quién toma nota
  tiempo_id INTEGER,                      -- quién cuida el tiempo
  meet_url TEXT,
  activo INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE eos_miembros (
  equipo_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (equipo_id, user_id)
);
CREATE INDEX eos_miembros_user ON eos_miembros(user_id);

-- El tablero: hasta 15 números por equipo, con meta y responsable. Con `fuente`, lo calcula el Hub (eosNumeros.ts).
CREATE TABLE eos_numeros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  duenio_id INTEGER,
  meta REAL,
  regla TEXT NOT NULL DEFAULT 'min',      -- min: la meta es el piso; max: el techo
  unidad TEXT NOT NULL DEFAULT 'n',       -- n, pesos o pct
  fuente TEXT,                            -- NULL: se carga a mano
  fuente_unidad TEXT,                     -- de qué unidad de negocio; NULL: todas
  orden INTEGER NOT NULL DEFAULT 0,
  archivado_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_numeros_equipo ON eos_numeros(equipo_id, archivado_at);
-- Un valor por semana cerrada (el lunes en que empezó). Uno automático se guarda una vez y ya no cambia.
CREATE TABLE eos_valores (
  numero_id INTEGER NOT NULL,
  semana TEXT NOT NULL,
  valor REAL,                             -- NULL: el Hub no tuvo con qué calcularlo esa semana
  user_id INTEGER,                        -- NULL: lo cargó el Hub
  at TEXT NOT NULL,
  PRIMARY KEY (numero_id, semana)
);

CREATE TABLE eos_rocas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  empresa INTEGER NOT NULL DEFAULT 0,     -- 1: de la empresa, la ven todos los equipos
  titulo TEXT NOT NULL,
  hecha_cuando TEXT,                      -- qué significa «terminada»
  duenio_id INTEGER,
  desde TEXT NOT NULL,
  vence TEXT NOT NULL,
  numero_id INTEGER,                      -- si se mide con un número del tablero: de num_desde a num_meta
  num_desde REAL,
  num_meta REAL,
  estado TEXT NOT NULL DEFAULT 'abierta', -- abierta, hecha, no_hecha o baja
  cerrada_at TEXT,
  riesgo TEXT,                            -- por qué está en riesgo, si alguien avisó
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_rocas_equipo ON eos_rocas(equipo_id, estado);
CREATE INDEX eos_rocas_empresa ON eos_rocas(empresa, estado);
CREATE TABLE eos_hitos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  roca_id INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  vence TEXT NOT NULL,
  hecho_at TEXT,
  hecho_por INTEGER
);
CREATE INDEX eos_hitos_roca ON eos_hitos(roca_id);

CREATE TABLE eos_asuntos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  detalle TEXT,
  plazo TEXT NOT NULL DEFAULT 'semana',   -- semana o trimestre
  de_id INTEGER,                          -- quién lo trajo
  origen TEXT,                            -- numero, roca, titular, uno o nota; NULL: escrito a mano
  origen_id INTEGER,
  votos_sala INTEGER NOT NULL DEFAULT 0,  -- los que se cuentan a mano alzada en la reunión
  solucion TEXT,
  resuelto_at TEXT,
  reunion_id INTEGER,                     -- en cuál se resolvió
  archivado_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_asuntos_equipo ON eos_asuntos(equipo_id, archivado_at, resuelto_at);
CREATE INDEX eos_asuntos_reunion ON eos_asuntos(reunion_id);
CREATE TABLE eos_votos (
  asunto_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (asunto_id, user_id)
);

CREATE TABLE eos_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  duenio_id INTEGER,
  vence TEXT NOT NULL,
  hecho_at TEXT,
  asunto_id INTEGER,
  reunion_id INTEGER,                     -- en cuál se anotó
  archivado_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_todos_equipo ON eos_todos(equipo_id, archivado_at, hecho_at);
CREATE INDEX eos_todos_reunion ON eos_todos(reunion_id);

-- Lo que dos personas quedaron en hablar aparte. A las dos semanas sin resolver, tarjeta amarilla.
CREATE TABLE eos_uno (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  a_id INTEGER NOT NULL,
  b_id INTEGER NOT NULL,
  resuelto_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_uno_equipo ON eos_uno(equipo_id, resuelto_at);

-- Titulares, buenas noticias, reconocimientos y lo que baja de otro equipo (cascada).
CREATE TABLE eos_titulares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'titular',   -- titular, noticia, reconocimiento o cascada
  texto TEXT NOT NULL,
  de_id INTEGER,
  para_id INTEGER,                        -- a quién se reconoce
  de_equipo INTEGER,                      -- cascada: de qué equipo viene
  reunion_id INTEGER,                     -- en cuál se contó; NULL: espera a la próxima
  archivado_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_titulares_equipo ON eos_titulares(equipo_id, reunion_id, archivado_at);

CREATE TABLE eos_reuniones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  fecha TEXT NOT NULL,                    -- día de Argentina
  prevista TEXT,                          -- a qué hora tenía que empezar; NULL: fuera del día de siempre
  inicio TEXT NOT NULL,
  fin TEXT NOT NULL,                      -- a qué hora termina: el tiempo de más o de menos sale de Asuntos
  minutos TEXT NOT NULL,
  modo TEXT NOT NULL DEFAULT 'aca',       -- aca o distancia
  auto INTEGER NOT NULL DEFAULT 1,        -- pasa sola de parte en parte
  sonido INTEGER NOT NULL DEFAULT 1,
  paso INTEGER NOT NULL DEFAULT 0,
  paso_desde TEXT NOT NULL,
  paso_fin TEXT NOT NULL,
  pausada_at TEXT,
  asunto_id INTEGER,                      -- el que se está tratando
  asunto_desde TEXT,
  terminada_at TEXT,
  cascada TEXT,
  nota_clave TEXT NOT NULL,               -- la del link para poner la nota
  notas_at TEXT,                          -- cuándo cargaron todos: recién ahí se ven
  resumen TEXT,                           -- cómo terminó: {numeros: [en meta, con dato], todos: [hechos, los que vencían], resueltos}
  iniciada_por INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_reuniones_equipo ON eos_reuniones(equipo_id, fecha);
CREATE UNIQUE INDEX eos_reuniones_abierta ON eos_reuniones(equipo_id) WHERE terminada_at IS NULL;
CREATE UNIQUE INDEX eos_reuniones_nota ON eos_reuniones(nota_clave);
CREATE TABLE eos_asistencia (
  reunion_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  estado TEXT NOT NULL,                   -- presente, tarde, se_fue o ausente
  PRIMARY KEY (reunion_id, user_id)
);
CREATE TABLE eos_notas (
  reunion_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  nota INTEGER NOT NULL,
  motivo TEXT,                            -- obligatorio si no es un 10
  at TEXT NOT NULL,
  PRIMARY KEY (reunion_id, user_id)
);

-- Qué se cambió, quién y en qué reunión.
CREATE TABLE eos_cambios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  reunion_id INTEGER,
  user_id INTEGER,
  que TEXT NOT NULL,
  cosa TEXT NOT NULL,
  cosa_id INTEGER,
  detalle TEXT,
  source TEXT,
  at TEXT NOT NULL
);
CREATE INDEX eos_cambios_equipo ON eos_cambios(equipo_id, at);
CREATE INDEX eos_cambios_reunion ON eos_cambios(reunion_id);
