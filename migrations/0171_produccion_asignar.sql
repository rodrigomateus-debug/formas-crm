-- Responsable de Producción automático al pasar a «Listo para producción» (src/worker/produccionAsignar.ts).
-- Una fila por PDV que la asignación automática ya revisó: nunca lo vuelve a tocar (si después lo reasignan o le sacan la
-- asignación, queda así). Solo agrega: el código anterior no la usa.
CREATE TABLE IF NOT EXISTS produccion_auto_asignado (
  pdv_task TEXT PRIMARY KEY,
  record_id INTEGER,
  user_id INTEGER,          -- a quién se asignó (usuario del Hub); NULL si el PDV ya tenía a alguien
  clickup_id INTEGER,       -- su persona de Producción (clickup_personas)
  resultado TEXT NOT NULL,  -- 'asignado' | 'ya_tenia'
  at TEXT NOT NULL,
  por INTEGER               -- quién lo pidió a mano («Completar los que faltan»); NULL si salió solo
);
CREATE INDEX IF NOT EXISTS idx_produccion_auto_asignado_at ON produccion_auto_asignado(at);
-- La configuración inicial (se cambia en Configuración → Integraciones): Formas Shop, NoEstres y Mercado Libre a la
-- responsable de Producción de esas unidades y Corporate a la de Corporate (ids de usuario del Hub). Desde ahora: lo que
-- ya estaba en Listo antes no se toca solo.
INSERT OR IGNORE INTO settings (key, value) VALUES ('produccion_asignar', json_object(
  'por_unidad', json_object('FORMAS SHOP', 1843606704, 'NO ESTRÉS', 1843606704, 'MERCADO LIBRE', 1843606704, 'CORPORATE', 1843606705),
  'desde', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
