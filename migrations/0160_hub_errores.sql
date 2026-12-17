-- Salud del Hub, parte 1: registro de errores (pedido de Rodrigo del 17/12/2026: «¿hacemos un sistema de chequeo de bugs
-- que se autosolucionen?»). Cada error del servidor, de la pantalla, de las tareas programadas o del conector queda acá,
-- agrupado por firma (dónde + mensaje, sin números), con cuántas veces pasó, a quiénes y cuándo. Lo mira un administrador en
-- Configuración → Salud del Hub y Claude con salud_errores (errores.ts, docs/SALUD.md).
CREATE TABLE hub_errores (
  firma TEXT PRIMARY KEY,
  origen TEXT NOT NULL,              -- servidor | pantalla | tarea | conector
  mensaje TEXT NOT NULL,
  detalle TEXT,                      -- el stack o lo que sirva para encontrarlo (el último)
  ruta TEXT,                         -- la ruta de la API o de la pantalla, la herramienta o la tarea
  metodo TEXT,
  veces INTEGER NOT NULL DEFAULT 1,
  primera TEXT NOT NULL,
  ultima TEXT NOT NULL,
  usuario_id INTEGER,                -- el último que lo tuvo
  usuarios TEXT NOT NULL DEFAULT '[]', -- ids de quienes lo tuvieron (hasta 20)
  navegador TEXT,                    -- el último (solo pantalla)
  resuelto_at TEXT,
  resuelto_por INTEGER,
  nota TEXT,
  reabierto_at TEXT                  -- volvió a pasar después de marcarlo resuelto
);
CREATE INDEX hub_errores_ultima ON hub_errores(resuelto_at, ultima DESC);
