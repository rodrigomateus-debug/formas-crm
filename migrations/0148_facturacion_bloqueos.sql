-- Facturación «en espera» (15/12/2026, facturacion.ts): cuando falta algo de afuera que frena una o varias facturas (por
-- ejemplo, una factura anterior del mismo talonario sin CAE, que lo tiene que pedir administración), la solicitud no termina
-- en error: queda esperando ese bloqueo, con su aprobación, y sigue sola cuando alguien lo marca resuelto.
CREATE TABLE facturacion_bloqueos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,            -- «Falta el CAE de la A-00006-00010213»
  detalle TEXT,
  responsable TEXT,                -- quién lo resuelve («Administración (Adaly)»)
  clave TEXT,                      -- para no duplicarlo: el comprobante que frena («A-00006-00010213»)
  facturacion_id INTEGER,          -- la solicitud en la que apareció
  created_by INTEGER,              -- NULL = el agente
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resuelto_at TEXT,
  resuelto_por INTEGER,
  como_se_resolvio TEXT
);
CREATE INDEX facturacion_bloqueos_abiertos ON facturacion_bloqueos(resuelto_at);

-- La solicitud que espera un bloqueo (NULL = no espera nada). Al resolverse, vuelve a NULL y el agente la retoma.
ALTER TABLE facturaciones ADD COLUMN bloqueo_id INTEGER REFERENCES facturacion_bloqueos(id);
