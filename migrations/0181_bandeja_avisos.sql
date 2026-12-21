-- Prioridades (docs/PRIORIDADES.md): avisos que el Claude de cada uno carga desde sus conectores (Calendar, mails que no son
-- de clientes, suscripciones, oportunidades) con la herramienta bandeja_cargar. Son privados: solo los ve su dueño.
-- `clave` es la del origen (id del evento o del mail) para no repetir; vencen solos a los 14 días. `deduccion` es lo que Claude
-- sacó en limpio y `opciones` (JSON, hasta 3) las decisiones para elegir con un toque: la elegida queda en `eleccion` y el
-- Claude de la persona la ejecuta en su próxima pasada (la lee con `bandeja`).
CREATE TABLE IF NOT EXISTS bandeja_avisos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  origen TEXT NOT NULL,
  clave TEXT NOT NULL,
  titulo TEXT NOT NULL,
  detalle TEXT,
  link TEXT,
  semaforo TEXT NOT NULL DEFAULT 'amarillo',
  deduccion TEXT,
  recomendacion TEXT,
  opciones TEXT,
  eleccion TEXT,
  decidido_at TEXT,
  vence_at TEXT,
  estado TEXT NOT NULL DEFAULT 'abierto',
  pospuesto_hasta TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expira_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS bandeja_avisos_clave ON bandeja_avisos (user_id, origen, clave);
CREATE INDEX IF NOT EXISTS bandeja_avisos_abiertos ON bandeja_avisos (user_id, estado, expira_at);
