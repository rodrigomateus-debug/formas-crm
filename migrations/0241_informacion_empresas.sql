-- «Información» en la ficha de la empresa (docs/INFORMACION-EMPRESAS.md; investigacion.ts): lo que el Claude de cada ejecutiva, con su
-- propia suscripción, encontró afuera del Hub. El Hub no llama a la IA: solo guarda, controla y no repite.
-- Un renglón por dato, siempre con de dónde salió. `clave` evita repetir: un link por tipo de dato, y uno solo de cada dato fijo.
CREATE TABLE empresa_info (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,                     -- disparador, novedad, base, marca o extra
  campo TEXT,                             -- de los `base`: rubro, tamano, sedes, eventos o quien_compra
  titulo TEXT NOT NULL,
  detalle TEXT,
  ofrecer TEXT,                           -- de los disparadores: qué ofrecerle
  para_fecha TEXT,                        -- de los disparadores: hasta cuándo sirve (AAAA-MM-DD)
  fecha TEXT,                             -- la fecha del dato (AAAA-MM-DD), no la de la carga
  fuente TEXT,
  url TEXT,
  clave TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'activo',  -- activo, descartado, tarea (se creó una) o agregado (la marca pasó a la ficha)
  tarea_id INTEGER,
  user_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  estado_por INTEGER,
  estado_at TEXT
);
CREATE UNIQUE INDEX empresa_info_clave ON empresa_info(company_id, clave);

-- Cada vez que alguien le pide a su Claude que investigue. Mientras está sin terminar, avisa a las demás para no hacerlo dos veces.
CREATE TABLE empresa_investigaciones (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  pedido TEXT,                            -- lo puntual que pidió, además de la lista de siempre
  empezada_at TEXT NOT NULL,
  terminada_at TEXT,
  nuevos INTEGER NOT NULL DEFAULT 0,
  sin_datos TEXT NOT NULL DEFAULT '[]'    -- lo que buscó y no encontró
);
CREATE INDEX empresa_investigaciones_empresa ON empresa_investigaciones(company_id, id);

-- Las marcas de cada empresa: se escriben a mano o se aceptan de lo que encontró Claude, y sirven para buscarla.
INSERT OR IGNORE INTO properties (object_type, name, label, type, options, group_name, description, display_order, system, read_only)
  SELECT 'company', 'marcas', 'Marcas', 'string', '[]', group_name,
    'Las marcas que maneja esta empresa, separadas por coma. El buscador la encuentra también por ellas.', display_order, 1, 0
  FROM properties WHERE object_type = 'company' AND name = 'industry';

-- El buscador también mira las marcas: los mismos dos triggers de la 0146, con un dato más. No hace falta recalcular lo que ya
-- está, porque hoy ninguna empresa tiene marcas cargadas.
DROP TRIGGER IF EXISTS records_busqueda_alta;
CREATE TRIGGER records_busqueda_alta AFTER INSERT ON records BEGIN
  UPDATE records SET busqueda = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(' ' || NEW.name || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.company') END, '') || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.razon_social') END, '') || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.marcas') END, '') || ' '), 'á', 'a'), 'à', 'a'), 'ä', 'a'), 'â', 'a'), 'ã', 'a'), 'Á', 'a'), 'À', 'a'), 'Ä', 'a'), 'Â', 'a'), 'Ã', 'a'), 'é', 'e'), 'è', 'e'), 'ë', 'e'), 'ê', 'e'), 'É', 'e'), 'È', 'e'), 'Ë', 'e'), 'Ê', 'e'), 'í', 'i'), 'ì', 'i'), 'ï', 'i'), 'î', 'i'), 'Í', 'i'), 'Ì', 'i'), 'Ï', 'i'), 'Î', 'i'), 'ó', 'o'), 'ò', 'o'), 'ö', 'o'), 'ô', 'o'), 'õ', 'o'), 'Ó', 'o'), 'Ò', 'o'), 'Ö', 'o'), 'Ô', 'o'), 'Õ', 'o'), 'ú', 'u'), 'ù', 'u'), 'ü', 'u'), 'û', 'u'), 'Ú', 'u'), 'Ù', 'u'), 'Ü', 'u'), 'Û', 'u'), 'ñ', 'n'), 'Ñ', 'n'), 'ç', 'c'), 'Ç', 'c') WHERE id = NEW.id;
END;
DROP TRIGGER IF EXISTS records_busqueda_cambio;
CREATE TRIGGER records_busqueda_cambio AFTER UPDATE OF name, props ON records BEGIN
  UPDATE records SET busqueda = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(' ' || NEW.name || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.company') END, '') || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.razon_social') END, '') || ' ' || COALESCE(CASE WHEN json_valid(NEW.props) THEN json_extract(NEW.props, '$.marcas') END, '') || ' '), 'á', 'a'), 'à', 'a'), 'ä', 'a'), 'â', 'a'), 'ã', 'a'), 'Á', 'a'), 'À', 'a'), 'Ä', 'a'), 'Â', 'a'), 'Ã', 'a'), 'é', 'e'), 'è', 'e'), 'ë', 'e'), 'ê', 'e'), 'É', 'e'), 'È', 'e'), 'Ë', 'e'), 'Ê', 'e'), 'í', 'i'), 'ì', 'i'), 'ï', 'i'), 'î', 'i'), 'Í', 'i'), 'Ì', 'i'), 'Ï', 'i'), 'Î', 'i'), 'ó', 'o'), 'ò', 'o'), 'ö', 'o'), 'ô', 'o'), 'õ', 'o'), 'Ó', 'o'), 'Ò', 'o'), 'Ö', 'o'), 'Ô', 'o'), 'Õ', 'o'), 'ú', 'u'), 'ù', 'u'), 'ü', 'u'), 'û', 'u'), 'Ú', 'u'), 'Ù', 'u'), 'Ü', 'u'), 'Û', 'u'), 'ñ', 'n'), 'Ñ', 'n'), 'ç', 'c'), 'Ç', 'c') WHERE id = NEW.id;
END;
