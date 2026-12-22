-- El cron recorre solo los contactos con correo desde el último id revisado.
-- El panel de permisos cuenta las altas automáticas sin leer el historial de todos los cambios.
CREATE INDEX IF NOT EXISTS records_permiso_auto ON records(id)
  WHERE object_type = 'contact' AND archived = 0 AND email IS NOT NULL AND TRIM(email) != '';
CREATE INDEX IF NOT EXISTS mk_historial_permiso_auto ON mk_historial(created_at)
  WHERE origen = 'automatico' AND campo = 'estado' AND despues = 'puede_recibir';
