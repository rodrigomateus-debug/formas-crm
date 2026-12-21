-- Prioridades, «Plata» (docs/PRIORIDADES.md): la venta de cada unidad por día según Finnegans, para comparar con el año
-- anterior (pedido de Ro del 20/12/2026). La carga scripts/pedidos-totales.mjs (/hooks/pedidos/totales): cada corrida
-- reemplaza los días que trae. Solo totales por unidad y día, sin clientes.
CREATE TABLE IF NOT EXISTS ventas_dia (
  unidad TEXT NOT NULL,
  dia TEXT NOT NULL,
  monto REAL NOT NULL DEFAULT 0,
  pedidos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (unidad, dia)
);
