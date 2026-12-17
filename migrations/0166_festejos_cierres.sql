-- La venta y su festejo se guardan juntos. El id da el orden incluso para cierres en el mismo segundo.
CREATE TABLE festejos_cierres (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  record_id INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  monto REAL,
  moneda TEXT NOT NULL,
  reserva TEXT,
  hasta INTEGER
);
CREATE INDEX festejos_cierres_usuario ON festejos_cierres (user_id, id);
