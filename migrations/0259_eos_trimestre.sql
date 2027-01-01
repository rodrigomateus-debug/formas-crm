-- EOS, sexta parte: el cierre del trimestre (docs/EOS.md, src/worker/eosTrimestre.ts).

-- Cómo sigue una roca que no se hizo: pasa al trimestre que viene, se achica o se baja. La que sigue sabe de cuál viene.
ALTER TABLE eos_rocas ADD COLUMN sigue TEXT;          -- pasa | achica | baja; vacío, sin decidir
ALTER TABLE eos_rocas ADD COLUMN viene_de INTEGER;    -- la roca del trimestre anterior
CREATE INDEX eos_rocas_viene ON eos_rocas(viene_de) WHERE viene_de IS NOT NULL;
