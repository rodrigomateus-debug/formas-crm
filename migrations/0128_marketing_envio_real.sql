-- Email marketing, parte 6 (docs/EMAIL-MARKETING.md): envío real por Amazon SES.
-- Cada renglón de mk_envios guarda ahora lo que pasó de verdad con ese mail: el id que le dio SES, cuándo salió, si se
-- entregó, si rebotó o si marcaron spam. Estados nuevos: «enviando» (tomado por una corrida, mientras sale), «error»
-- (SES no lo aceptó, con el motivo) y «dudoso» (la corrida se cortó en el medio y no se sabe si salió: no se reintenta,
-- para no mandarlo dos veces).
ALTER TABLE mk_envios ADD COLUMN mensaje_id TEXT;
ALTER TABLE mk_envios ADD COLUMN enviado_at TEXT;
ALTER TABLE mk_envios ADD COLUMN entregado_at TEXT;
ALTER TABLE mk_envios ADD COLUMN rebote TEXT;        -- Permanent | Transient | Undetermined (el último que llegó)
ALTER TABLE mk_envios ADD COLUMN queja_at TEXT;
ALTER TABLE mk_envios ADD COLUMN error TEXT;
CREATE INDEX mk_envios_mensaje ON mk_envios(mensaje_id);
CREATE INDEX mk_envios_enviados ON mk_envios(estado, enviado_at);

-- Lo que avisa SES (por SNS): entregas, rebotes, quejas y lo demás, tal cual llega, para las métricas (parte 7) y para
-- poder revisar qué pasó con un mail. Rebotes duros y quejas además van a la supresión.
CREATE TABLE mk_ses_eventos (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,
  email TEXT,
  mensaje_id TEXT,
  envio_id INTEGER,
  detalle TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_ses_eventos_envio ON mk_ses_eventos(envio_id);
CREATE INDEX mk_ses_eventos_tipo ON mk_ses_eventos(tipo, created_at);
