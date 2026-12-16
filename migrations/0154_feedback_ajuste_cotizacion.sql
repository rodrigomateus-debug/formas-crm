-- «Feedback del cliente» al pasar a «Ajuste de Cotización» en Corporate (pedido del 16/12/2026), como en HubSpot.
--
-- 1. En HubSpot es de selección múltiple (casillas) y los negocios traen varios valores juntos («Pedido de boceto;Pedido de
--    muestras»), pero la carga inicial la creó como lista desplegable de una sola opción. Pasa a selección múltiple; los
--    valores guardados ya vienen separados por «;», que es como se guarda la selección múltiple en el Hub.
UPDATE properties SET type = 'multienum' WHERE object_type = 'deal' AND name = 'feedback_del_cliente' AND type = 'enum';

-- 2. La etapa «Ajuste de Cotización» de Corporate (Grandes Cuentas) lo pide obligatorio, igual que HubSpot. Se suma a lo que
--    la etapa ya pida (se configura en Configuración → Pipelines).
UPDATE stages SET config = json_set(CASE WHEN json_valid(config) THEN config ELSE '{}' END, '$.required_props', json('[]'))
  WHERE id = '989921334' AND (NOT json_valid(config) OR json_type(config, '$.required_props') IS NOT 'array');
UPDATE stages SET config = json_insert(config, '$.required_props[#]', 'feedback_del_cliente')
  WHERE id = '989921334' AND NOT EXISTS (SELECT 1 FROM json_each(stages.config, '$.required_props') WHERE value = 'feedback_del_cliente');
