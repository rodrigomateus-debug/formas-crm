-- Guardar aunque la base esté ocupada (pedido de Rodrigo del 17/12/2026: «que guarde algo y me dice que la base está
-- ocupada… debería quedar en un queue y hacerse»). La pantalla deja cada cambio en una fila del navegador y lo reintenta
-- solo hasta que entra (web/src/lib.tsx). Cada cambio lleva una clave única (cabecera x-clave-cambio); acá se anota la
-- respuesta de los que ya se hicieron, así un reintento (o la misma fila abierta en otra pestaña) nunca lo hace dos veces.
-- Se borran a los 3 días (cambiosUnicos.ts, limpiarCambios).
CREATE TABLE IF NOT EXISTS cambios_hechos (
  clave TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  estado INTEGER NOT NULL,
  respuesta TEXT NOT NULL,
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cambios_hechos_creado ON cambios_hechos(creado);
