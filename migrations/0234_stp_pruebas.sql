-- Lo último que mandó formas.shop con una clave de prueba, para revisar con quien la integra que venga bien (docs/STP-API.md).
-- Solo agrega una tabla: el código anterior no la usa. Se guardan los últimos 100, hasta 7 días (limpiarPruebasStp en src/worker/stp.ts).
CREATE TABLE IF NOT EXISTS stp_pruebas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clave_id INTEGER NOT NULL REFERENCES stp_claves(id),
  at TEXT NOT NULL,
  ruta TEXT NOT NULL,
  estado INTEGER NOT NULL,                  -- el código HTTP con el que contestó el Hub
  cuerpo TEXT,                              -- lo que llegó, tal cual (hasta 20.000 caracteres); de un PDF, solo cuánto pesa
  largo INTEGER,                            -- cuánto medía entero
  respuesta TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stp_pruebas_at ON stp_pruebas (at);
