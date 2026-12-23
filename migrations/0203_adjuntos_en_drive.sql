-- «Usados antes» (Ro, 21/12/2026): un logo o un boceto anterior de la empresa, elegido en la conversación de un pedido
-- nuevo, entra al chat como adjunto que apunta al mismo archivo de Drive (drive_id), sin copiar los bytes a la base.
-- origen: de dónde sale («logo:12», «boceto:34» o «adjunto:56», usadosAntes.ts). Los adjuntos subidos quedan sin ninguno.
ALTER TABLE mensaje_adjuntos ADD COLUMN drive_id TEXT;
ALTER TABLE mensaje_adjuntos ADD COLUMN origen TEXT;
CREATE INDEX IF NOT EXISTS producto_logos_logo ON producto_logos(logo_id, updated_at);
