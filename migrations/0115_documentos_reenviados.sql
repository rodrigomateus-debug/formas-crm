-- Documentos: un enlace personal que abrió otra persona («Me lo reenviaron» en el visor). La visita queda a nombre de
-- quien lo abrió; reenviado = 1 marca que no era el destinatario original (el del enlace).
ALTER TABLE document_sessions ADD COLUMN reenviado INTEGER NOT NULL DEFAULT 0;
