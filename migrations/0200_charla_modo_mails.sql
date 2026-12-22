-- Charla semanal (pedido de Rodrigo del 21/12/2026, docs/CHARLAS.md): cada uno elige si al terminar revisa los cambios
-- («validacion», por defecto) o se guardan solos («automatico»), y queda el último que eligió. Y los mails que pide en la charla.
ALTER TABLE users ADD COLUMN charla_modo TEXT;                         -- NULL: con validación
ALTER TABLE charlas ADD COLUMN modo TEXT;                              -- con el que se hizo esa charla
ALTER TABLE charlas ADD COLUMN auto_pend INTEGER NOT NULL DEFAULT 0;   -- 1: automático, todavía guardando los cambios

-- La tabla de propuestas suma el tipo «mail» y el estado «aplicando» (tomada por quien la está guardando: así un doble clic
-- o dos corridas a la vez no mandan el mismo mail dos veces). SQLite no cambia un CHECK: se rehace la tabla.
-- seguro: la tabla nueva queda con el mismo nombre, las mismas columnas y todas las filas, y acepta todo lo que escribe el código
-- anterior (solo suma un tipo y un estado que ese código no usa).
CREATE TABLE charla_propuestas_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  charla_id INTEGER NOT NULL REFERENCES charlas(id),
  orden INTEGER NOT NULL DEFAULT 0,
  tipo TEXT NOT NULL CHECK (tipo IN ('etapa', 'cierre', 'monto', 'proximo_paso', 'tarea', 'tarea_hecha', 'nota', 'mail')),
  record_id INTEGER,
  datos TEXT NOT NULL DEFAULT '{}',  -- JSON según el tipo; mail: { email, nombre, contacto_id, asunto, texto, opciones, revisar }
  motivo TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aplicando', 'aprobada', 'descartada', 'error')),
  resultado TEXT,
  revisada_por INTEGER,
  revisada_at TEXT
);
INSERT INTO charla_propuestas_n (id, charla_id, orden, tipo, record_id, datos, motivo, estado, resultado, revisada_por, revisada_at)
  SELECT id, charla_id, orden, tipo, record_id, datos, motivo, estado, resultado, revisada_por, revisada_at FROM charla_propuestas;
DROP TABLE charla_propuestas;
ALTER TABLE charla_propuestas_n RENAME TO charla_propuestas;
CREATE INDEX charla_propuestas_charla ON charla_propuestas(charla_id, orden);
