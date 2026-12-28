-- La actividad de LinkedIn por comercial y día (src/worker/linkedin.ts, docs/LINKEDIN.md), solo de quienes lo permiten.
CREATE TABLE linkedin_dias (
  user_id INTEGER NOT NULL REFERENCES users(id),
  dia TEXT NOT NULL,
  invitaciones INTEGER NOT NULL DEFAULT 0,
  aceptadas INTEGER NOT NULL DEFAULT 0,
  contactadas INTEGER NOT NULL DEFAULT 0,
  respuestas INTEGER NOT NULL DEFAULT 0,
  comentarios INTEGER NOT NULL DEFAULT 0,
  reacciones INTEGER NOT NULL DEFAULT 0,
  visitas INTEGER NOT NULL DEFAULT 0,
  leido_at TEXT NOT NULL,
  PRIMARY KEY (user_id, dia)
) WITHOUT ROWID;
-- Las personas de Inbound Tools y quién es cada una en el Hub. No traen mail: se vinculan por nombre o a mano.
CREATE TABLE inbound_personas (
  inbound_id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  user_id INTEGER UNIQUE REFERENCES users(id),
  visto_at TEXT NOT NULL
) WITHOUT ROWID;
