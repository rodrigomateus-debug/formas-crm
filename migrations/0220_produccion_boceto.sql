-- Lo que Producción dice del boceto de cada artículo (src/worker/bocetoProduccion.ts), cuando el archivo no está cargado en el
-- Hub: falta, aprobado o no_lleva. El estado del artículo dice solo dónde está; esto lo acompaña en cualquier estado.
-- `avisado_at`: cuándo se le avisó a la comercial que falta (una sola vez por artículo).
CREATE TABLE produccion_boceto (
  task_id TEXT PRIMARY KEY,
  marca TEXT NOT NULL CHECK (marca IN ('falta', 'aprobado', 'no_lleva')),
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL,
  avisado_at TEXT
);
CREATE INDEX produccion_boceto_falta ON produccion_boceto(at) WHERE marca = 'falta' AND avisado_at IS NULL;
