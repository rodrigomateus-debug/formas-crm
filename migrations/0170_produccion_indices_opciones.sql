-- Lista de proveedores e impresores (listaOpciones en src/worker/produccion.ts): cuántos productos usan cada opción.
-- Sin estos índices recorría la tabla produccion entera por cada opción (13 s por vez, Salud del Hub 18/12/2026).
-- Solo índices: no cambia datos.
CREATE INDEX IF NOT EXISTS idx_produccion_proveedor ON produccion(proveedor, es_pdv, estado);
CREATE INDEX IF NOT EXISTS idx_produccion_impresor ON produccion(impresor, es_pdv, estado);
