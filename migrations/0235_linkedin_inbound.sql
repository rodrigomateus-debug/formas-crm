-- LinkedIn en el Hub (pedido del 28/12/2026; src/worker/inbound.ts, docs/LINKEDIN.md): si cada persona permite que el Hub lea lo suyo
-- de Inbound Tools. NULL: todavía no contestó (vale como no). Lo cambia solo ella.
ALTER TABLE users ADD COLUMN linkedin_permiso INTEGER;
ALTER TABLE users ADD COLUMN linkedin_permiso_at TEXT;
-- La conexión con Inbound Tools: una sola (id 1). `credencial`: los tokens cifrados (AES-GCM, con una clave que sale de SESSION_SECRET).
CREATE TABLE inbound_conexion (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  client_id TEXT NOT NULL,
  credencial TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,   -- sube cada vez que se renueva: dos pedidos a la vez no se pisan
  vence_at TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  conectada_at TEXT NOT NULL,
  error TEXT,                           -- por qué hay que volver a conectar
  probada_at TEXT
);
-- Los permisos pedidos que todavía no volvieron. Duran diez minutos y se usan una vez.
CREATE TABLE inbound_pedidos (
  estado_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  verificador TEXT NOT NULL,            -- cifrado, como los tokens
  vuelta TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  vence_at TEXT NOT NULL
);
