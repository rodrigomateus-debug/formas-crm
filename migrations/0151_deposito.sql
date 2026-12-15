-- Perfil Depósito (15/12/2026, src/worker/deposito.ts y docs/DEPOSITO.md): la mesa de producción y depósito entra con un
-- código de 8 números por persona, como la app del chofer, sin necesitar mail de Formas (login.ts, «Entrar con código»).
-- Del código se guarda solo su firma (HMAC con SESSION_SECRET), nunca el número; `codigo_at`, cuándo se dio.
ALTER TABLE users ADD COLUMN codigo_hash TEXT;
ALTER TABLE users ADD COLUMN codigo_at TEXT;
CREATE UNIQUE INDEX users_codigo_hash ON users(codigo_hash) WHERE codigo_hash IS NOT NULL;

-- Intentos de entrar con código, para frenar a quien prueba números: por IP, los de los últimos 15 minutos.
CREATE TABLE login_codigo_intentos (
  id INTEGER PRIMARY KEY,
  ip TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);
CREATE INDEX login_codigo_intentos_ip ON login_codigo_intentos(ip, at);
