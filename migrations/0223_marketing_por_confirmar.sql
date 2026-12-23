-- Email marketing: los clics «Por confirmar» (seguimiento.ts, revisarAutomaticos; Rodrigo lo eligió el 23/12/2026). Un clic
-- entre los 2 y los 10 minutos de la entrega con otra señal de antivirus no suma en «Clickearon»: queda aparte, con
-- origen «dudoso», y se ve quién es. No se borra nada: cambia `origen`. De lo ya guardado no se sabe la red (`asn`).
ALTER TABLE mk_envios ADD COLUMN clic_dudoso_at TEXT;

-- Las redes que ya actuaron como antivirus en la campaña.
CREATE INDEX mk_interacciones_red ON mk_interacciones(campana_id, asn, envio_id) WHERE origen = 'escaner' AND asn IS NOT NULL;

UPDATE mk_interacciones SET origen = 'dudoso' WHERE tipo = 'clic' AND origen = 'persona'
  AND EXISTS (SELECT 1 FROM mk_envios v WHERE v.id = mk_interacciones.envio_id
    AND julianday(mk_interacciones.created_at) < julianday(COALESCE(v.entregado_at, v.enviado_at)) + 600 / 86400.0)
  AND NOT EXISTS (SELECT 1 FROM mk_interacciones a WHERE a.envio_id = mk_interacciones.envio_id AND a.tipo = 'apertura'
    AND a.origen IN ('persona', 'apple') AND a.created_at <= mk_interacciones.created_at);

UPDATE mk_envios SET
  abierto_at = (SELECT MIN(i.created_at) FROM mk_interacciones i WHERE i.envio_id = mk_envios.id AND i.origen IN ('persona', 'apple')),
  clic_at = (SELECT MIN(i.created_at) FROM mk_interacciones i WHERE i.envio_id = mk_envios.id AND i.tipo = 'clic' AND i.origen = 'persona'),
  clic_dudoso_at = (SELECT MIN(i.created_at) FROM mk_interacciones i WHERE i.envio_id = mk_envios.id AND i.tipo = 'clic' AND i.origen = 'dudoso')
WHERE id IN (SELECT envio_id FROM mk_interacciones WHERE origen = 'dudoso');
