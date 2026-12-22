-- Email marketing, parte 1: estado de marketing por contacto y lista de supresión (pedido de Rodrigo del 03/12/2026, a partir
-- de los requisitos de Eros; docs/EMAIL-MARKETING.md, src/worker/marketing.ts). Todavía no se manda ningún mail: esto guarda
-- quién puede recibir marketing, con qué permiso y quién no quiere más, y lo muestra en la ficha.

-- Lista de supresión: bajas, rebotes duros y quejas de spam. Va por email (no por contacto), así sigue valiendo aunque se
-- borre el contacto, se combine o se vuelva a importar. Nunca se borra: solo sale si la propia persona se vuelve a suscribir
-- y lo confirma desde su casilla (doble opt-in, en una parte posterior).
CREATE TABLE mk_supresion (
  email TEXT PRIMARY KEY,                       -- en minúsculas y sin espacios
  motivo TEXT NOT NULL CHECK (motivo IN ('baja', 'rebote_duro', 'queja')),
  fuente TEXT NOT NULL,                         -- 'crm' (a mano), 'hubspot', 'datacrush', 'importacion' y después el proveedor
  detalle TEXT,                                 -- por qué, en palabras de quien lo cargó
  ocurrio_at TEXT,                              -- cuándo pasó (la fecha de HubSpot, por ejemplo), si se sabe
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Estado de marketing del contacto (sin fila = «sin permiso»). La supresión manda sobre esto.
CREATE TABLE mk_estado (
  contact_id INTEGER PRIMARY KEY REFERENCES records(id),
  estado TEXT NOT NULL DEFAULT 'sin_permiso' CHECK (estado IN ('puede_recibir', 'sin_permiso', 'pausa')),
  base TEXT,                                    -- base del permiso: suscripcion, cliente, presupuesto, evento, manual
  evidencia TEXT,                               -- JSON: detalle, formulario o archivo, ip, texto aceptado, fecha
  base_at TEXT,                                 -- cuándo se dio el permiso
  temas TEXT NOT NULL DEFAULT '[]',             -- JSON: claves de los temas a los que está suscripto
  user_id INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Historial que no se borra: cada cambio de estado, permiso, temas o supresión, con quién o qué lo hizo y por qué.
CREATE TABLE mk_historial (
  id INTEGER PRIMARY KEY,
  email TEXT,
  contact_id INTEGER,
  campo TEXT NOT NULL,                          -- 'estado' | 'base' | 'temas' | 'supresion'
  antes TEXT,
  despues TEXT,
  motivo TEXT,
  origen TEXT NOT NULL,                         -- 'crm', 'mcp', 'hubspot', 'importacion'…
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mk_historial_contacto ON mk_historial(contact_id, created_at);
CREATE INDEX mk_historial_email ON mk_historial(email, created_at);
