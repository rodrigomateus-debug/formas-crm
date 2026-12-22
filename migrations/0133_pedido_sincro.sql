-- «Sincronizar ahora» de un pedido (src/worker/sincroPedido.ts): cuándo se sincronizó cada pedido a pedido de una persona,
-- quién y qué dio. Sirve de límite (un pedido, una vez cada 5 minutos; todos juntos, hasta 30 por hora) porque Finnegans
-- cobra por consulta, y para mostrar «Sincronizado hace…».
CREATE TABLE IF NOT EXISTS pedido_sincro (
  record_id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER,
  resultado TEXT
);
CREATE INDEX IF NOT EXISTS pedido_sincro_at ON pedido_sincro(at);
