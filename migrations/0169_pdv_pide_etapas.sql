-- El N° de PDV se pide (sin obligar) al pasar a «Pasos operativos» en Formas Shop y NoEstrés (Inbound y Outbound) y, en
-- Corporate, al pasar a «Cierre Ganado» (pedido de Rodrigo del 17/12/2026, al sumar elegirlo de la lista de pedidos). Ya lo
-- dejó así la migración 0060, pero solo donde la etapa no pedía nada: si a alguna etapa se le cambió lo que pide desde
-- Configuración, acá se le vuelve a sumar el N° de PDV sin sacarle lo demás.
UPDATE stages SET config = json_set(COALESCE(NULLIF(config, ''), '{}'), '$.ask_props',
    json_insert(COALESCE(json_extract(config, '$.ask_props'), '[]'), '$[#]', 'pdv_finnegans'))
  WHERE id IN ('990934411', '1086856840', '1087443028', '1087337889', '989921336')
    AND NOT EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(config, '$.ask_props'), '[]')) WHERE value = 'pdv_finnegans');
