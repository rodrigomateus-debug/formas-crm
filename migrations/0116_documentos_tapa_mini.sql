-- Documentos: la tapa en miniatura (unos 48 px de ancho), ilegible, para el fondo borroso de la pantalla que pide el mail
-- en el visor. Es lo único del documento que se sirve antes del mail.
ALTER TABLE documents ADD COLUMN tapa_mini_key TEXT;
