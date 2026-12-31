-- EOS (docs/EOS.md, «Los cuatro roles»): quién dirige, quién es policía, quién toma nota y quién hace housekeeping en cada reunión.
-- Se sortean solos para la próxima (reunion_id vacío) y, al empezar, quedan guardados con esa reunión: de ahí sale que nadie repita.
-- Reemplazan a eos_equipos.anota_id y tiempo_id, que eran fijos y ya no se usan.
CREATE TABLE eos_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL,
  reunion_id INTEGER,                     -- vacío: la próxima
  rol TEXT NOT NULL,                      -- dirige, policia, anota o housekeeping
  user_id INTEGER NOT NULL,
  a_mano INTEGER NOT NULL DEFAULT 0,      -- lo eligió una persona, no el sorteo
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX eos_roles_uno ON eos_roles(equipo_id, COALESCE(reunion_id, 0), rol);
CREATE INDEX eos_roles_reunion ON eos_roles(reunion_id, user_id);
