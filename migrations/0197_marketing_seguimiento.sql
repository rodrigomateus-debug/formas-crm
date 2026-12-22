-- Email marketing, parte 7 (docs/EMAIL-MARKETING.md): aperturas y clics propios del Hub.
-- Cada mail real lleva un píxel (/d/mk/o/<envío>.gif) y sus links pasan por /d/mk/l/<envío>/<n>/<firma> antes de ir a
-- destino. Cada apertura o clic queda acá, con de dónde vino: «persona», «apple» (Apple Mail baja las imágenes solo, así
-- que la apertura es estimada) o «escaner» (antivirus y vistas previas que abren y prueban los links solos; no cuentan).
CREATE TABLE mk_interacciones (
  id INTEGER PRIMARY KEY,
  envio_id INTEGER NOT NULL,
  campana_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,          -- apertura | clic
  n INTEGER,                   -- clic: qué link del mail (1, 2, …, en el orden en que aparecen)
  url TEXT,                    -- clic: a dónde iba
  origen TEXT NOT NULL,        -- persona | apple | escaner
  ua TEXT,                     -- navegador o programa, corto (para revisar el filtro de antivirus)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_interacciones_campana ON mk_interacciones(campana_id, tipo, created_at);
CREATE INDEX mk_interacciones_envio ON mk_interacciones(envio_id, tipo, created_at);

-- Lo primero que contó de cada mail (sin antivirus), para sumar rápido en la ficha de la campaña.
ALTER TABLE mk_envios ADD COLUMN abierto_at TEXT;
ALTER TABLE mk_envios ADD COLUMN clic_at TEXT;
