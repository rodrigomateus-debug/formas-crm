-- Boceteador adentro del Hub (Ro, 21/12/2026). Un boceto hecho acá guarda también sus datos (logo, foto, medidas y textos), en
-- un .json al lado del PDF en Drive, para volver a abrirlo o repetirlo. nota: qué cambió respecto del que repite (origen_id).
ALTER TABLE bocetos ADD COLUMN datos_drive_id TEXT;
ALTER TABLE bocetos ADD COLUMN nota TEXT;
