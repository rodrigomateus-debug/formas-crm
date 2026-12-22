-- Prioridades «Activar» (docs/PRIORIDADES.md, pedido de Ro del 22/12/2026): quien lo prende, el Hub le hace las pasadas
-- cada hora (mails nuevos y reuniones → avisos privados). Una fila por persona; solo la prende o la apaga ella.
CREATE TABLE IF NOT EXISTS prioridades_hub (
  user_id INTEGER PRIMARY KEY,
  activo INTEGER NOT NULL DEFAULT 1,
  activado_at TEXT,
  pasada_at TEXT,
  desde INTEGER,              -- segundos: los mails desde acá ya se miraron
  error TEXT,
  vistos TEXT,                -- JSON {hilo: último mail}: lo que Claude ya miró y no dejó aviso no se vuelve a mandar
  avisos INTEGER NOT NULL DEFAULT 0
);
-- Un aviso de un mail que espera respuesta: a quién y en qué hilo se contesta (JSON). Sin el texto del mail.
ALTER TABLE bandeja_avisos ADD COLUMN responder TEXT;
