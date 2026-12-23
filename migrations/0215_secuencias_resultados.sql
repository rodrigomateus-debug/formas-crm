-- Secuencias, parte 3 (docs/SECUENCIAS.md, src/worker/secuenciasResultados.ts): quién respondió, quién miró el catálogo y
-- quién abrió. Solo agrega columnas y una tabla.
ALTER TABLE sec_envios ADD COLUMN abierto_at TEXT;                    -- la primera apertura (estimada: algunos correos cargan las imágenes solos)
ALTER TABLE sec_envios ADD COLUMN apertura_at TEXT;                   -- la última
ALTER TABLE sec_envios ADD COLUMN aperturas INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sec_envios ADD COLUMN miro_at TEXT;                       -- la primera vez que tuvo una página del catálogo a la vista
ALTER TABLE sec_envios ADD COLUMN respondio_at TEXT;                  -- la primera respuesta de una persona
ALTER TABLE sec_envios ADD COLUMN automatica_at TEXT;                 -- una respuesta automática (vacaciones): no cuenta como respuesta
CREATE INDEX sec_envios_enlace ON sec_envios(enlace) WHERE enlace IS NOT NULL;
CREATE INDEX sec_envios_hilo ON sec_envios(thread_id) WHERE thread_id IS NOT NULL;

ALTER TABLE sec_casillas ADD COLUMN respuestas_at TEXT;               -- cuándo se buscaron respuestas por última vez
ALTER TABLE sec_casillas ADD COLUMN respuestas_hasta TEXT;            -- hasta qué momento de la casilla ya se leyó

-- Los mails ya leídos de los hilos de una secuencia. No se guarda el contenido: solo su id de Gmail y qué era.
CREATE TABLE sec_respuestas (
  user_id INTEGER NOT NULL,
  gmail_id TEXT NOT NULL,
  envio_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,                                                 -- persona | automatica | rebote | interna
  recibida_at TEXT,
  PRIMARY KEY (user_id, gmail_id)
);
