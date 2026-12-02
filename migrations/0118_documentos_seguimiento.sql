-- Documentos: reparto y seguimiento de las aperturas (pedido de Rodrigo del 02/12/2026, documentosSeguimiento.ts).
-- Solo en la visita que abrió la tarea (la primera de cada seguimiento); las que vuelven a abrir quedan en NULL.
ALTER TABLE document_sessions ADD COLUMN seguimiento TEXT;      -- 'para_asignar' | 'pendiente' | 'contactado' | 'vencido' | 'cerrado'
ALTER TABLE document_sessions ADD COLUMN seg_desde TEXT;        -- desde cuándo corre el plazo (la apertura o la asignación del jefe)
ALTER TABLE document_sessions ADD COLUMN vence_at TEXT;         -- 48 h hábiles después
ALTER TABLE document_sessions ADD COLUMN equipo TEXT;           -- sin comercial: 'Corporate' o 'Shop' (por tamaño)
ALTER TABLE document_sessions ADD COLUMN jefe_id INTEGER;       -- el jefe que tiene que asignarlo
ALTER TABLE document_sessions ADD COLUMN recordatorio_at TEXT;  -- ya se le recordó al jefe que lo asigne
ALTER TABLE document_sessions ADD COLUMN jefe_avisado_at TEXT;  -- ya se avisó que venció sin contacto
ALTER TABLE document_sessions ADD COLUMN contactado_at TEXT;
CREATE INDEX document_sessions_seguimiento ON document_sessions(seguimiento) WHERE seguimiento IN ('para_asignar', 'pendiente', 'vencido');
