-- PDV 31537 repetido (18/12/2026): antes del PR que no arma un PDV cuyo número ya está en otro pedido, la corrida de
-- cada 10 minutos le armó un PDV nuevo («ingreso de pedido») al pedido «PDV 31537 · Su Tax SA», cuando el PDV 31537 ya
-- existía y estaba entregado, atado a su gemelo «PDV 31537 · DEMO · Su Tax SA». Rodrigo eligió sacar el repetido (tarjeta
-- del 18/12). Solo esa tarea del Hub (id «hub-…») y su artículo; el entregado no se toca.
DELETE FROM produccion_foto WHERE task_id IN (SELECT task_id FROM produccion WHERE pdv_task = 'hub-97eba4c4ffd14d6f');
UPDATE line_items SET clickup_task = NULL, status = NULL WHERE clickup_task IN (SELECT task_id FROM produccion WHERE pdv_task = 'hub-97eba4c4ffd14d6f');
DELETE FROM produccion WHERE pdv_task = 'hub-97eba4c4ffd14d6f' OR task_id = 'hub-97eba4c4ffd14d6f';
