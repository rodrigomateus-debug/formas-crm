-- Solidez de la base (guardia del 23/12/2026). Buscar un contacto por su mail sin distinguir mayúsculas (Documentos, al ver
-- quién abrió un enlace) no podía usar records_email, que sí las distingue: leía los contactos uno por uno, unas 10.000
-- filas por vez y 341 veces en 24 h. Parcial: solo ocupa por los contactos activos con mail.
-- Solo un índice: no cambia datos.
CREATE INDEX IF NOT EXISTS records_contacto_email ON records(email COLLATE NOCASE)
  WHERE object_type = 'contact' AND archived = 0 AND email IS NOT NULL;
