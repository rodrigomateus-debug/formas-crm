-- Cuántos entran por bulto de cada producto en cada caja (Rodrigo 29/12/2026): lo que la mesa dijo en cada entrega, para sugerirlo
-- la próxima vez (docs/DEPOSITO.md). Una fila por producto, caja y artículo de Producción: corregirlo lo pisa, y el mismo PDV que
-- entra y después sale cuenta una sola vez.
-- `producto`: el nombre sin importador, en minúsculas y sin tildes (entran.ts). `caja`: '40x30', '60x40' u 'otra:30x50'.
CREATE TABLE IF NOT EXISTS deposito_entran (
  producto TEXT NOT NULL,
  caja TEXT NOT NULL,
  tarea TEXT NOT NULL,
  por_caja REAL NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL,
  PRIMARY KEY (producto, caja, tarea)
) WITHOUT ROWID;
