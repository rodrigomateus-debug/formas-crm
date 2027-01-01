-- EOS, cuarta parte: lo que se vincula a un asunto, un to-do, un uno a uno, un titular o una roca (docs/EOS.md, src/worker/eosVinculos.ts).
CREATE TABLE eos_vinculos (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL,
  cosa TEXT NOT NULL,          -- asunto, todo, uno, titular o roca
  cosa_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,          -- registro, documento, link o archivo
  record_id INTEGER,           -- registro: un contacto, una empresa, un negocio o un pedido
  document_id INTEGER,         -- documento: uno de la sección Documentos
  url TEXT,                    -- link
  nombre TEXT,                 -- link y archivo; lo demás usa el nombre que tenga hoy
  mime TEXT,                   -- archivo, en R2 (eos/<equipo>/…)
  size INTEGER,
  r2_key TEXT,                 -- el mismo archivo puede estar en un titular y en el asunto que salió de ahí
  user_id INTEGER,
  created_at TEXT NOT NULL
);
-- Lo mismo no se vincula dos veces a la misma cosa.
CREATE UNIQUE INDEX eos_vinculos_record ON eos_vinculos(cosa, cosa_id, record_id) WHERE record_id IS NOT NULL;
CREATE UNIQUE INDEX eos_vinculos_document ON eos_vinculos(cosa, cosa_id, document_id) WHERE document_id IS NOT NULL;
CREATE UNIQUE INDEX eos_vinculos_url ON eos_vinculos(cosa, cosa_id, url) WHERE url IS NOT NULL;
CREATE UNIQUE INDEX eos_vinculos_archivo ON eos_vinculos(cosa, cosa_id, r2_key) WHERE r2_key IS NOT NULL;
CREATE INDEX eos_vinculos_cosa ON eos_vinculos(cosa, cosa_id, id);
CREATE INDEX eos_vinculos_de_record ON eos_vinculos(record_id) WHERE record_id IS NOT NULL;
CREATE INDEX eos_vinculos_de_archivo ON eos_vinculos(r2_key) WHERE r2_key IS NOT NULL;
