-- 21/12/2026: la corrida de campañas se cortó después de mandar por SES y antes de anotar los envíos, y 52 quedaron
-- «dudoso» aunque SES avisó que los entregó (o que rebotaron). Lo que SES confirmó, salió: pasa a «enviado».
-- Desde ahora lo hace solo el aviso de SES (envio.ts).
UPDATE mk_envios SET estado = 'enviado', error = NULL
  WHERE estado = 'dudoso' AND (entregado_at IS NOT NULL OR rebote IS NOT NULL OR queja_at IS NOT NULL);
