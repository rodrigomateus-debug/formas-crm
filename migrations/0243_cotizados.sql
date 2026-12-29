-- Productos cotizados en el negocio (pedido de Rodrigo del 29/12/2026). Los productos no se guardan aparte: salen de las
-- cotizaciones vigentes del negocio. Acá queda solo lo que la comercial contestó cuando el pedido no alcanza para saber si
-- ese producto se vendió. `clave` identifica al producto en el negocio (cotizadosCalc.ts).
CREATE TABLE IF NOT EXISTS cotizado_resultados (
  deal_id INTEGER NOT NULL REFERENCES records(id),
  clave TEXT NOT NULL,
  resultado TEXT NOT NULL CHECK (resultado IN ('ganado', 'perdido')),
  user_id INTEGER,
  at TEXT NOT NULL,
  PRIMARY KEY (deal_id, clave)
);
