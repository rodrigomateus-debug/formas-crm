-- Email marketing, parte 4.4 (docs/EMAIL-MARKETING.md): la IA del editor de mails. Cada pedido a Claude queda acá: sirve
-- para el tope diario por persona y para saber cuánto se usa (tokens de entrada y de salida).
CREATE TABLE mk_ia_usos (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  accion TEXT NOT NULL,
  dia TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_ia_usos_user_dia ON mk_ia_usos(user_id, dia);
