-- No conformidades, parte 5 (pedido de Rodrigo del 09/12/2026; docs/NO-CONFORMIDADES.md): el recordatorio de cada mañana
-- y el escalamiento (P5). `escalada` guarda la etapa ya escalada, para escalar una sola vez por etapa.
ALTER TABLE no_conformidades ADD COLUMN escalada TEXT;
