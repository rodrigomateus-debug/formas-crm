-- Charla semanal con la IA (pedido de Rodrigo del 08/12/2026, docs/CHARLAS.md): una vez por semana cada vendedora habla 5 a 10
-- minutos con un agente de voz (ElevenLabs) que le pregunta por lo suyo que está trabado (negocios quietos o vencidos, tareas
-- vencidas, pedidos entregados sin facturar). Con lo que responde, Claude arma propuestas de cambios que ella aprueba antes de
-- que se guarden. Ver src/worker/charlas.ts.
CREATE TABLE charlas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,          -- la vendedora
  semana TEXT NOT NULL,              -- el lunes de la semana (AAAA-MM-DD, Buenos Aires)
  estado TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'en_curso', 'procesando', 'para_revisar', 'revisada', 'sin_datos', 'error')),
  agenda TEXT NOT NULL DEFAULT '[]', -- JSON: los temas que se le preguntan (charlas.ts, Tema)
  conversation_id TEXT,              -- la conversación en ElevenLabs
  transcripcion TEXT,                -- JSON: [{ rol: 'ia' | 'vendedora', texto, seg }]
  resumen TEXT,                      -- lo que se habló, en pocas líneas (lo arma Claude)
  duracion_seg INTEGER,
  intentos INTEGER NOT NULL DEFAULT 0,   -- veces que se trató de bajar la transcripción o de armar las propuestas
  intento_at TEXT,                   -- el último intento (uno a la vez: la pantalla que espera y la corrida de cada 10 minutos)
  detalle TEXT,                      -- el último error, si hubo
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  iniciada_at TEXT,
  terminada_at TEXT,
  procesada_at TEXT,
  UNIQUE (user_id, semana)
);
CREATE INDEX charlas_estado ON charlas(estado);

-- Lo que la IA propone cambiar en el Hub con lo que dijo la vendedora. Nada se guarda hasta que alguien lo aprueba.
CREATE TABLE charla_propuestas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  charla_id INTEGER NOT NULL REFERENCES charlas(id),
  orden INTEGER NOT NULL DEFAULT 0,
  tipo TEXT NOT NULL CHECK (tipo IN ('etapa', 'cierre', 'monto', 'proximo_paso', 'tarea', 'tarea_hecha', 'nota')),
  record_id INTEGER,                 -- el negocio, pedido, empresa o contacto (la tarea puede no tener)
  datos TEXT NOT NULL DEFAULT '{}',  -- JSON según el tipo: { stage_id } { fecha } { monto } { texto } { titulo, vence } { tarea_id }
  motivo TEXT,                       -- qué dijo la vendedora que lo justifica
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'descartada', 'error')),
  resultado TEXT,                    -- el id de la tarea o nota creada, o el error al aplicarla
  revisada_por INTEGER,
  revisada_at TEXT
);
CREATE INDEX charla_propuestas_charla ON charla_propuestas(charla_id, orden);
