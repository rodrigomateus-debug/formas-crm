-- Búsqueda diaria de información de las empresas de cada ejecutiva (docs/INFORMACION-EMPRESAS.md; investigacionDiaria.ts). La corre una
-- tarea programada en el Claude de cada una; el Hub elige qué empresas tocan cada día.
CREATE TABLE investigacion_diaria (
  user_id INTEGER PRIMARY KEY,
  activa INTEGER NOT NULL DEFAULT 1,
  por_dia INTEGER NOT NULL DEFAULT 5,
  activada_at TEXT NOT NULL,
  ultima_at TEXT                    -- la última vez que su Claude preguntó qué toca
);

-- Las empresas que tocaron cada día. La clave por día y empresa hace que dos personas no investiguen la misma.
CREATE TABLE investigacion_dia (
  dia TEXT NOT NULL,                -- AAAA-MM-DD, de Argentina
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  motivo TEXT NOT NULL,             -- por qué se eligió, en palabras
  orden INTEGER NOT NULL,
  hecha_at TEXT,
  PRIMARY KEY (dia, company_id)
);
CREATE INDEX investigacion_dia_persona ON investigacion_dia(user_id, dia);
CREATE INDEX investigacion_dia_empresa ON investigacion_dia(company_id);

-- «Me sirvió» (1) o «No me sirvió» (-1): su Claude lo mira antes de buscar, para ir afinando.
ALTER TABLE empresa_info ADD COLUMN voto INTEGER;
CREATE INDEX empresa_info_persona ON empresa_info(user_id, created_at);
