-- Los mails a los impresores que salen desde el Hub (src/worker/mailImpresor.ts): qué se mandó, a quién y quién, para avisar
-- si ya se mandó y no mandarlo dos veces. `clave`: una por ventana abierta. Estado: enviando (saliendo, o Gmail no confirmó) o
-- enviado. Si Gmail lo rechaza, el renglón se borra y se puede volver a mandar.
CREATE TABLE produccion_mails (
  id INTEGER PRIMARY KEY,
  clave TEXT NOT NULL UNIQUE,
  pdv_task TEXT NOT NULL,
  impresor TEXT NOT NULL,
  tareas TEXT NOT NULL,          -- JSON: los artículos que iban
  para TEXT NOT NULL,
  asunto TEXT NOT NULL,
  archivos TEXT NOT NULL,        -- JSON: los nombres de los adjuntos
  estado TEXT NOT NULL DEFAULT 'enviando',
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL
);
CREATE INDEX produccion_mails_pdv ON produccion_mails(pdv_task, impresor, at);

-- El boceto elegido para el mail: es el que va la próxima vez, aunque haya otro aprobado antes.
ALTER TABLE bocetos ADD COLUMN elegido_at TEXT;
