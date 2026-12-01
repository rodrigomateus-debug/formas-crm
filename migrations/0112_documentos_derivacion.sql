-- Documentos, fase 2 (docs/DOCUMENTOS.md): cada visita identificada termina en un comercial, con una tarea y un aviso.
-- Ver src/worker/documentosDerivar.ts.
ALTER TABLE document_sessions ADD COLUMN company_id INTEGER;     -- la empresa principal del contacto
ALTER TABLE document_sessions ADD COLUMN comercial_id INTEGER;   -- a quién se derivó (dueño del contacto, de la empresa o quien mandó el enlace)
ALTER TABLE document_sessions ADD COLUMN derivada TEXT;          -- 'primera', 'volvio', 'interna' (gente de Formas: no se deriva) o 'sin_comercial'
ALTER TABLE document_sessions ADD COLUMN tarea_id INTEGER;       -- la tarea de seguimiento (nueva o la que seguía abierta)
ALTER TABLE document_sessions ADD COLUMN fuerte INTEGER NOT NULL DEFAULT 0;   -- ya se avisó la señal fuerte
ALTER TABLE document_sessions ADD COLUMN nota_id INTEGER;        -- el evento «vio documento» en la ficha (al cerrarse la visita); -1: no corresponde
CREATE INDEX document_sessions_sin_nota ON document_sessions(cerrada, nota_id);

-- Los avisos de la campanita y del mail (kind 'documento', 'documento_volvio', 'documento_fuerte') llevan el documento.
ALTER TABLE avisos ADD COLUMN document_id INTEGER;
