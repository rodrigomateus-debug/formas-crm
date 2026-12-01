-- Documentos (documentos.ts): la tapa (página 1) como imagen, para la vista previa en la biblioteca. La dibuja la pantalla
-- con PDF.js al subirlo (o la primera vez que se ve uno que no la tiene) y se guarda en R2 junto al PDF.
ALTER TABLE documents ADD COLUMN tapa_key TEXT;
