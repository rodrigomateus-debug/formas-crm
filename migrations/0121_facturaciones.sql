-- Facturar un pedido desde el Hub con un agente (pedido de Rodrigo del 02/12/2026, plan aprobado el 03/12/2026; ver
-- src/worker/facturacion.ts y docs/FACTURACION.md). El botón «Facturar» del pedido deja una solicitud; un agente (Claude con
-- el skill facturar-en-finnegans) la toma, pregunta lo que es de criterio y propone la tabla de validación; la factura se
-- emite recién cuando alguien con «Aprueba facturas» toca «Aprobar y emitir» sobre esa propuesta exacta (su huella).
CREATE TABLE facturaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES records(id),   -- el pedido
  estado TEXT NOT NULL DEFAULT 'solicitada' CHECK (estado IN
    ('solicitada', 'en_revision', 'con_preguntas', 'para_aprobar', 'aprobada', 'emitiendo', 'emitida', 'cancelada', 'error')),
  nota TEXT,                       -- lo que pidió quien la solicitó («parcial: 200 unidades», «con fecha del mes anterior»)
  pedido_finnegans TEXT,           -- el pedido de Finnegans al momento de pedirla
  solicitada_por INTEGER NOT NULL,
  pregunta TEXT,                   -- JSON {texto, opciones} de la pregunta abierta del agente
  propuesta TEXT,                  -- JSON: la tabla de validación y el body que el agente va a mandar a Finnegans
  huella TEXT,                     -- SHA-256 del body propuesto
  aprobada_por INTEGER,
  aprobada_at TEXT,
  aprobada_huella TEXT,            -- la huella de lo que se aprobó: el agente solo emite eso
  enviar_mail INTEGER,             -- el tilde «mandar la factura por mail» de la aprobación
  tomada_at TEXT,                  -- la última vez que un agente la tomó (para no trabajarla dos a la vez)
  agente_sesion TEXT,              -- link a la sesión de Claude que la trabajó
  factura_ie TEXT,                 -- IdentificacionExterna de la factura en Finnegans (se anota antes de grabarla)
  factura_numero TEXT,
  cae TEXT,
  cae_vto TEXT,
  total REAL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  cerrada_at TEXT
);
-- Una sola solicitud abierta por pedido.
CREATE UNIQUE INDEX facturaciones_abierta ON facturaciones(record_id) WHERE estado NOT IN ('emitida', 'cancelada', 'error');
CREATE INDEX facturaciones_estado ON facturaciones(estado);

-- Lo que va pasando: mensajes del agente, preguntas y respuestas, propuesta, aprobación, cambios de estado.
-- user_id NULL = el agente.
CREATE TABLE facturacion_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  facturacion_id INTEGER NOT NULL REFERENCES facturaciones(id),
  tipo TEXT NOT NULL,              -- solicitud, mensaje, pregunta, respuesta, propuesta, aprobacion, cambios, cancelacion, emitida, error
  texto TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX facturacion_eventos_f ON facturacion_eventos(facturacion_id, id);

-- Quién aprueba la emisión (Configuración → Usuarios, lo dan los superadmins). El administrador principal (ADMIN_EMAIL)
-- aprueba siempre. Y el usuario del agente (el token con que Claude toma las solicitudes).
ALTER TABLE users ADD COLUMN aprueba_facturas INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN agente_facturacion INTEGER NOT NULL DEFAULT 0;
