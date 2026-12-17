-- La foto propia de un subartículo de Producción (Rodrigo 17/12/2026: «también deberían poder agregarse foto»). Los
-- subartículos que Producción crea desde otro artículo (piezas de un kit, produccion.kit_task) no tienen producto en el
-- pedido y por eso no tenían foto. La foto va a R2 (binding DOCUMENTOS, carpeta produccion/fotos/) y se sirve en
-- /api/produccion/:task/foto. Una por subartículo: subir otra la reemplaza.
CREATE TABLE produccion_foto (
  task_id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  user_id INTEGER,
  at TEXT NOT NULL
);
