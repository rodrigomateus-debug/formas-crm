-- Prioridades: el texto del botón con el que su Claude lo hace («Facturar», «Aceptar la invitación»), en vez de mandar a la
-- persona a hacerlo (pedido de Ro del 21/12/2026).
ALTER TABLE bandeja_avisos ADD COLUMN boton TEXT;
