-- La dirección que trae Finnegans, ubicada en Google Maps (entregasFin.ts, ubicarEntregas): el lugar de Google, cómo lo
-- escribe Google, el punto, el piso/depto que venía en el texto y cuándo se buscó (NULL: falta buscarla).
ALTER TABLE direcciones_finnegans ADD COLUMN place_id TEXT;
ALTER TABLE direcciones_finnegans ADD COLUMN direccion_google TEXT;
ALTER TABLE direcciones_finnegans ADD COLUMN lat REAL;
ALTER TABLE direcciones_finnegans ADD COLUMN lng REAL;
ALTER TABLE direcciones_finnegans ADD COLUMN detalle TEXT;
ALTER TABLE direcciones_finnegans ADD COLUMN geo_at TEXT;
