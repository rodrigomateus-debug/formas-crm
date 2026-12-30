-- Los rechazos de formas.shop (STP) con la clave de verdad se leen de `inbound_log`, donde está todo lo que entra al Hub:
-- con este índice se miran solo los de la tienda, por fecha.
CREATE INDEX IF NOT EXISTS idx_inbound_stp ON inbound_log(received_at) WHERE source = 'stp';
