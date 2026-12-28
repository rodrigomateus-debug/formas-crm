-- Sonido cuando llega un mensaje (idea del Buzón del 28/12/2026; docs/CONVERSACION.md). Prendido para todos; cada uno lo apaga desde
-- la campanita o desde Claude (sonido_mensajes), y vale en todas sus pantallas.
ALTER TABLE users ADD COLUMN sonido_mensajes INTEGER NOT NULL DEFAULT 1;
