-- Facturar sin aprobación los casos normales (pedido de Rodrigo del 10/12/2026; src/worker/facturacion.ts, docs/FACTURACION.md).
-- «Facturar» emite directo cuando el agente no tiene dudas y el Hub confirma que el pedido tiene saldo; si el agente encuentra
-- una traba que no conoce, frena y pide aprobación. Las trabas que ya se resolvieron quedan en una lista para las próximas.

-- 1 = el Hub la dio por aprobada sola (caso normal), sin una persona.
ALTER TABLE facturaciones ADD COLUMN directa INTEGER;

-- Trabas conocidas: qué encontró el agente alguna vez y cómo se resuelve. El agente las recibe al tomar una solicitud.
CREATE TABLE facturacion_trabas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  como_resolver TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  facturacion_id INTEGER,          -- la solicitud donde apareció por primera vez (si salió de una aprobación)
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT
);
