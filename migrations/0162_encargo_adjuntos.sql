-- Fotos y archivos de un encargo de Recorridos (idea de Lara en el Buzón de ideas, 17/12/2026: «posibilidad de adjuntar
-- fotos/archivos en los encargos del recorrido»). El archivo va a R2 (binding DOCUMENTOS, carpeta recorridos/encargos/);
-- acá queda de qué encargo es, cómo se llama y qué es. Se ven en el encargo, en el Cronograma, en la app del chofer y en
-- el conector (recorridos_encargos, recorridos_adjuntar). Ver src/worker/encargoAdjuntos.ts.
CREATE TABLE encargo_adjuntos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  encargo_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  nombre TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  ancho INTEGER,
  alto INTEGER,
  user_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX encargo_adjuntos_encargo ON encargo_adjuntos (encargo_id);
