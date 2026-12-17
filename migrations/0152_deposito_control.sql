-- Perfil Depósito, parte 2 (docs/DEPOSITO.md): el control de la mesa por producto. Una fila por movimiento del Cronograma
-- (el id «tarea:tipo» o «tarea:tipo@dir»; una prenda en talles tiene una por talle). OK o Problema (con motivo; la foto va
-- en el aviso del chat interno, mensaje_id) y, en lo que entra, cuántos llegaron. Parte 3: Logística lo verifica o lo devuelve.
CREATE TABLE deposito_control (
  mov_id TEXT PRIMARY KEY,
  pedido_id INTEGER,
  estado TEXT NOT NULL CHECK (estado IN ('ok', 'problema')),
  motivo TEXT,
  nota TEXT,
  recibido INTEGER,
  esperado INTEGER,
  mensaje_id INTEGER,
  user_id INTEGER,
  at TEXT NOT NULL,
  verificado TEXT CHECK (verificado IN ('ok', 'devuelto')),
  verif_motivo TEXT,
  verif_user INTEGER,
  verif_at TEXT
);
CREATE INDEX deposito_control_pedido ON deposito_control(pedido_id);
CREATE INDEX deposito_control_verificar ON deposito_control(verificado, at);
