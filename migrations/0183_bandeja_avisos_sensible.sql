-- Prioridades (docs/PRIORIDADES.md): «Que lo haga Claude» (pedido de Ro del 21/12/2026). Un aviso `sensible` (pagos, datos de
-- tarjetas, algo que no se puede deshacer) no ofrece delegarlo: queda como sugerencia con un paso claro. Las tareas del Hub que
-- se delegan quedan como aviso de origen «tarea» con la clave «tarea:<id>».
ALTER TABLE bandeja_avisos ADD COLUMN sensible INTEGER NOT NULL DEFAULT 0;
-- Los avisos de pagos que ya están cargados quedan como sensibles.
UPDATE bandeja_avisos SET sensible = 1 WHERE lower(titulo) LIKE 'pagar%' OR lower(titulo) LIKE 'abonar%' OR lower(titulo) LIKE 'transferir%';
