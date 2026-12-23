-- Email marketing: los filtros de correo abren el mail y prueban sus links apenas llega, con un navegador común
-- (docs/BUGS.md 17). Desde qué red vino cada apertura o clic, para afinar el filtro con datos, y la regla nueva
-- (seguimiento.ts, revisarAutomaticos) aplicada a lo ya guardado: no cuenta lo de los primeros 2 minutos desde la entrega
-- ni los clics en dos links distintos del mismo mail con menos de 10 segundos. No se borra nada: cambia `origen`.
ALTER TABLE mk_interacciones ADD COLUMN asn INTEGER;

UPDATE mk_interacciones SET origen = 'escaner' WHERE origen <> 'escaner' AND (
  EXISTS (SELECT 1 FROM mk_envios v WHERE v.id = mk_interacciones.envio_id
    AND julianday(mk_interacciones.created_at) < julianday(COALESCE(v.entregado_at, v.enviado_at)) + 120 / 86400.0)
  OR (tipo = 'clic' AND EXISTS (SELECT 1 FROM mk_interacciones o WHERE o.envio_id = mk_interacciones.envio_id AND o.tipo = 'clic'
    AND o.n <> mk_interacciones.n AND ABS(julianday(o.created_at) - julianday(mk_interacciones.created_at)) < 10 / 86400.0)));

UPDATE mk_envios SET
  abierto_at = (SELECT MIN(i.created_at) FROM mk_interacciones i WHERE i.envio_id = mk_envios.id AND i.origen <> 'escaner'),
  clic_at = (SELECT MIN(i.created_at) FROM mk_interacciones i WHERE i.envio_id = mk_envios.id AND i.tipo = 'clic' AND i.origen = 'persona')
WHERE abierto_at IS NOT NULL OR clic_at IS NOT NULL;
