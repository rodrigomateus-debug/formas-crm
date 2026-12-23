-- Los mails de campaña en la línea de tiempo (campanasActividad.ts): buscar los envíos de un contacto sin recorrer la tabla.
CREATE INDEX IF NOT EXISTS mk_envios_contacto ON mk_envios(contact_id, enviado_at);
