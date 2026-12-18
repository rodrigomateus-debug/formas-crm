-- Prioridades (bandeja de cada uno; docs/PRIORIDADES.md, pedido de Rodrigo del 18/12/2026).
-- La bandeja no copia nada: arma los ítems al abrirla desde lo que ya está en el Hub (tareas, WhatsApp sin contestar…).
-- Acá queda solo lo que la persona eligió sobre cada ítem: hasta cuándo lo pospuso, si lo dio por resuelto y cuántas veces
-- lo pospuso. `huella` es el estado de la fuente cuando se eligió (por ejemplo, el último mensaje del cliente): si cambia,
-- el ítem vuelve a aparecer. Solo agrega una tabla (migraciones seguras).
CREATE TABLE IF NOT EXISTS bandeja_elecciones (
  user_id INTEGER NOT NULL,
  clave TEXT NOT NULL,
  hasta TEXT,
  resuelto INTEGER NOT NULL DEFAULT 0,
  huella TEXT,
  veces INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, clave)
);
