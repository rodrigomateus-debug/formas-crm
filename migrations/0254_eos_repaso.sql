-- EOS (docs/EOS.md, «Grabación y repaso»): la grabación de la reunión, su texto y lo que propone Claude al final.
-- Ni el audio ni el texto están acá: van a R2, porque la base se copia todos los días y esas copias duran más que el texto (90 días).

-- La grabación de una reunión. Graba una sola pantalla a la vez: `graba` es su clave, y `ultimo_at`, cuándo llegó lo último.
CREATE TABLE eos_grabaciones (
  reunion_id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  estado TEXT NOT NULL,                   -- grabando, pausada, procesando, lista, vacia (no se habló nada) o error
  graba TEXT,
  graba_por INTEGER,
  meet INTEGER NOT NULL DEFAULT 0,        -- suma el sonido de la pestaña del Meet
  ultimo_at TEXT NOT NULL,
  iniciada_at TEXT NOT NULL,
  voces TEXT,                             -- quién es cada voz, si quedó claro: {"tramo:voz": usuario}
  quedo TEXT,                             -- lo que se habló y ya estaba cargado igual: [{texto, lineas}]
  detalle TEXT,                           -- por qué quedó en error
  intentos INTEGER NOT NULL DEFAULT 0,
  intento_at TEXT,                        -- alguien la está procesando desde entonces
  repaso_at TEXT,
  borrado_at TEXT                         -- cuándo se borró el texto
);
CREATE INDEX eos_grabaciones_estado ON eos_grabaciones(estado, ultimo_at);
CREATE INDEX eos_grabaciones_borrar ON eos_grabaciones(borrado_at, iniciada_at);

-- Un tramo es una grabación de corrido: cada pausa y cada 20 minutos empieza otro. Se pasa a texto apenas se cierra.
CREATE TABLE eos_tramos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reunion_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  desde TEXT NOT NULL,
  partes INTEGER NOT NULL DEFAULT 0,      -- cuántos pedazos llegaron
  cerrado_at TEXT,
  texto_at TEXT,                          -- pasado a texto; el audio se borra en ese momento
  palabras INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX eos_tramos_reunion ON eos_tramos(reunion_id, id);

-- Lo que Claude propone. Nada se carga sin que alguien de la reunión lo acepte.
CREATE TABLE eos_propuestas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reunion_id INTEGER NOT NULL,
  equipo_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,                     -- todo, asunto, uno o titular (no quedó definido); corregir (no coincide con lo cargado)
  titulo TEXT NOT NULL,
  detalle TEXT,
  datos TEXT NOT NULL DEFAULT '{}',       -- todo: duenio_id y vence; uno: a_id y b_id; corregir: cosa, id, campo, antes y valor
  lineas TEXT NOT NULL DEFAULT '[]',      -- qué se dijo: números de línea del texto, que está en R2
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente, guardando, agregada o descartada
  cosa_id INTEGER,                        -- lo que se creó al aceptarla
  user_id INTEGER,
  at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX eos_propuestas_reunion ON eos_propuestas(reunion_id, id);

-- Un uno a uno cargado por error se saca sin darlo por hablado.
ALTER TABLE eos_uno ADD COLUMN archivado_at TEXT;
