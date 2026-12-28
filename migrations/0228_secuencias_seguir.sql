-- Secuencias, parte 4 (docs/SECUENCIAS.md, src/worker/secuenciasSeguir.ts): el seguimiento de quien miró el catálogo o abrió
-- varias veces y no contestó. Un renglón por mail de la secuencia: su tarea y el mail que Claude deja escrito.
CREATE TABLE sec_seguimientos (
  envio_id INTEGER PRIMARY KEY REFERENCES sec_envios(id),
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),   -- de quién es la secuencia: sale de su casilla
  senal TEXT NOT NULL,                             -- catalogo | aperturas
  dia TEXT NOT NULL,                               -- el día en que se creó (Argentina), para el tope por día
  texto TEXT,                                      -- el mail, con la firma. Se puede cambiar antes de mandarlo
  intentos INTEGER NOT NULL DEFAULT 0,             -- las veces que Claude no lo pudo escribir en la corrida
  reservado_at TEXT,                               -- saliendo; si Gmail no confirma, se busca en Enviados
  message_id TEXT,
  enviado_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX sec_seguimientos_tarea ON sec_seguimientos(task_id);
CREATE INDEX sec_seguimientos_dia ON sec_seguimientos(user_id, dia);
-- La corrida de cada 5 minutos: los que faltan escribir y los que Gmail no confirmó. Son pocos, aunque la tabla crezca.
CREATE INDEX sec_seguimientos_sin_texto ON sec_seguimientos(created_at) WHERE texto IS NULL;
CREATE INDEX sec_seguimientos_saliendo ON sec_seguimientos(reservado_at) WHERE reservado_at IS NOT NULL AND enviado_at IS NULL;
