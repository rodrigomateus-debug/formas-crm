-- Solidez de la base (guardia del 25/12/2026). Dos búsquedas leían todas las fichas del tipo en cada vuelta:
-- el contacto de un mail de campaña (comparado sin espacios ni mayúsculas) y las fichas creadas en un rango de fechas
-- (la búsqueda de la API y los tableros). Solo índices: no cambia datos.
CREATE INDEX IF NOT EXISTS records_contacto_mail_limpio ON records(lower(trim(email)))
  WHERE object_type = 'contact' AND archived = 0;
-- Parcial y sin «archived» como columna a propósito: con las tres columnas, SQLite lo elegía para muchas otras consultas que
-- ya iban por un índice mejor (el del comercial, el del mail).
CREATE INDEX IF NOT EXISTS records_type_created ON records(object_type, created_at) WHERE archived = 0;
