-- No conformidades, parte 4 (pedido de Rodrigo del 09/12/2026; docs/NO-CONFORMIDADES.md): el tratamiento como lo piden
-- ISO 9001 10.2 y el 8D (doc de mejoras del 02/11, P7, P8, P10, P1 y P12).
-- P7: qué frenamos ya (contención), qué hicimos con este pedido (corrección: la columna `accion` de antes) y qué
-- cambiamos para que no vuelva a pasar (acción correctiva), o por qué no hace falta.
ALTER TABLE no_conformidades ADD COLUMN contencion TEXT;
ALTER TABLE no_conformidades ADD COLUMN correctiva TEXT;
ALTER TABLE no_conformidades ADD COLUMN correctiva_motivo TEXT;
-- P8: dónde se originó, los porqués (JSON, de 3 a 5 para Grave y Crítica) y por qué no lo vimos antes de entregar.
ALTER TABLE no_conformidades ADD COLUMN origen_falla TEXT;
ALTER TABLE no_conformidades ADD COLUMN porques TEXT;
ALTER TABLE no_conformidades ADD COLUMN no_detectado TEXT;
-- P10: resuelta para el cliente pasa a «En verificación» con un criterio y una fecha para revisarla.
ALTER TABLE no_conformidades ADD COLUMN verif_criterio TEXT;
ALTER TABLE no_conformidades ADD COLUMN verif_fecha TEXT;
ALTER TABLE no_conformidades ADD COLUMN resuelta_at TEXT;
-- P12: el costo desglosado; `costo` queda como el total (la suma menos lo recuperado del proveedor).
ALTER TABLE no_conformidades ADD COLUMN costo_reposicion REAL;
ALTER TABLE no_conformidades ADD COLUMN costo_flete REAL;
ALTER TABLE no_conformidades ADD COLUMN costo_descuento REAL;
ALTER TABLE no_conformidades ADD COLUMN costo_horas REAL;
ALTER TABLE no_conformidades ADD COLUMN costo_otros REAL;
ALTER TABLE no_conformidades ADD COLUMN recupero REAL;
-- P1: la bitácora son mensajes de la conversación del pedido marcados con la no conformidad (menciones y avisos de siempre).
ALTER TABLE mensajes ADD COLUMN nc_id INTEGER REFERENCES no_conformidades(id);
CREATE INDEX IF NOT EXISTS mensajes_nc ON mensajes(nc_id) WHERE nc_id IS NOT NULL;
