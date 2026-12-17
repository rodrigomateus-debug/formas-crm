-- Charla semanal como gerente comercial (pedido de Rodrigo del 17/12/2026, docs/CHARLAS.md): lo que se habló en bullets y en qué
-- pidió ayuda (los arma Claude), y a quiénes ya les llegó el resumen por mail (una vez por charla).
ALTER TABLE charlas ADD COLUMN puntos TEXT;              -- JSON: ["…", …] lo que se habló, en bullets
ALTER TABLE charlas ADD COLUMN ayuda TEXT;               -- JSON: ["…", …] en qué pidió ayuda o qué le frena ventas
ALTER TABLE charlas ADD COLUMN resumen_enviado_a TEXT;   -- JSON: los mails a los que ya salió el resumen
