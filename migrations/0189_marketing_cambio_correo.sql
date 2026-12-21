-- El permiso y su evidencia corresponden a la casilla que los recibió.
-- Se aplica también a los cambios de correo que llegan por sincronización.
CREATE TRIGGER IF NOT EXISTS mk_cambio_correo
AFTER UPDATE OF email ON records
WHEN NEW.object_type = 'contact'
  AND lower(trim(coalesce(OLD.email, ''))) <> lower(trim(coalesce(NEW.email, '')))
  AND EXISTS (SELECT 1 FROM mk_estado WHERE contact_id = NEW.id)
BEGIN
  INSERT INTO mk_historial (contact_id, email, campo, antes, despues, motivo, origen)
    SELECT NEW.id, lower(trim(OLD.email)), 'estado', estado, 'sin_permiso', 'Cambió la dirección de correo', 'crm'
    FROM mk_estado WHERE contact_id = NEW.id AND estado = 'puede_recibir';
  UPDATE mk_estado SET estado = CASE WHEN estado = 'pausa' THEN 'pausa' ELSE 'sin_permiso' END,
    base = NULL, base_at = NULL, evidencia = NULL, temas = '[]', user_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE contact_id = NEW.id;
END;
