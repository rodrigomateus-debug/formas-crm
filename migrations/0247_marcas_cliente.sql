-- Marcas del cliente (idea de Mili, pedido de Ro del 30/12/2026; docs/MARCAS.md, src/worker/marcas.ts): las unidades de negocio de una misma
-- empresa. No son las razones sociales (administrativas) ni las marcas de los productos de formas.shop.
CREATE TABLE marcas_cliente (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  clave TEXT NOT NULL,                    -- el nombre sin mayúsculas, tildes ni signos: no se repite en la empresa
  estado TEXT NOT NULL DEFAULT 'activa',  -- activa, propuesta (falta confirmarla) o descartada (no se vuelve a proponer)
  origen TEXT,                            -- de las propuestas: de dónde salió, en palabras
  imagen_key TEXT,                        -- la imagen que se muestra en lugar del nombre (R2)
  imagen_mime TEXT,
  imagen_at TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX marcas_cliente_clave ON marcas_cliente(company_id, clave);
CREATE INDEX marcas_cliente_propuestas ON marcas_cliente(estado, company_id) WHERE estado = 'propuesta';

-- De qué marca es cada logo (vacío: de la empresa en general). El principal pasa a ser uno por marca.
ALTER TABLE logos ADD COLUMN marca_id INTEGER;
CREATE INDEX logos_marca ON logos(marca_id) WHERE marca_id IS NOT NULL;

-- Lo que ya se hubiera escrito en el campo «Marcas», cada una con su ficha.
WITH RECURSIVE partes(company_id, nombre, resto) AS (
  SELECT id, '', replace(json_extract(props, '$.marcas'), ';', ',') || ',' FROM records
    WHERE object_type = 'company' AND archived = 0 AND json_valid(props) AND COALESCE(json_extract(props, '$.marcas'), '') != ''
  UNION ALL
  SELECT company_id, trim(substr(resto, 1, instr(resto, ',') - 1)), substr(resto, instr(resto, ',') + 1) FROM partes WHERE resto != ''
)
INSERT OR IGNORE INTO marcas_cliente (company_id, nombre, clave, estado, created_at, updated_at)
  SELECT company_id, nombre, replace(replace(replace(replace(replace(replace(lower(nombre), 'á', 'a'), 'é', 'e'), 'í', 'i'), 'ó', 'o'), 'ú', 'u'), 'ñ', 'n'), 'activa',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM partes WHERE nombre != '';

-- El campo se arma solo con las fichas (sirve para la lista, los filtros y el buscador).
UPDATE properties SET read_only = 1, description = 'Las marcas de esta empresa, separadas por coma. Se cargan en la pestaña «Marcas» de la ficha. El buscador la encuentra también por ellas.'
  WHERE object_type = 'company' AND name = 'marcas';

-- Las marcas que encontró «Información» y falta confirmar, sin recorrer todo lo investigado.
CREATE INDEX empresa_info_marcas ON empresa_info(company_id) WHERE tipo = 'marca' AND estado = 'activo';
