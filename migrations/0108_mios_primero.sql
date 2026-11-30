-- «Míos» antes que «Todos» para los comerciales (pedido de Rodrigo del 30/11/2026: «para todos los usuarios comerciales, que
-- por defecto en negocios, pedidos, contactos y empresas venga primero los míos; segunda opción todos, y que puedan agregar
-- las vistas con los filtros que quieran como está ahora»).
-- Sin orden guardado ya lo resuelve la pantalla (pages/ObjectIndex.tsx: fijasDe). A quien ya tenía un orden guardado (casi
-- siempre el de antes, con Todos primero, porque se guarda al mover cualquier pestaña) se le intercambian solo Todos y Míos
-- cuando Todos estaba antes: sus vistas guardadas quedan donde las dejó. Comerciales: perfil Comercial o Back office, no
-- administradores (la misma regla que ladoComercial en src/worker/alcance.ts).
UPDATE view_order
SET ids = (
      SELECT json_group_array(CASE j.value WHEN 'all' THEN 'mine' WHEN 'mine' THEN 'all' ELSE j.value END)
      FROM (SELECT key, value FROM json_each(view_order.ids) ORDER BY key) j
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE object_type IN ('contact', 'company', 'deal', 'order')
  AND json_valid(ids)
  AND (SELECT key FROM json_each(view_order.ids) WHERE value = 'all') < (SELECT key FROM json_each(view_order.ids) WHERE value = 'mine')
  AND user_id IN (
    SELECT id FROM users WHERE role != 'admin' AND (CASE
      WHEN json_valid(perfiles) AND json_array_length(perfiles) > 0 AND profile != 'admin'
        THEN EXISTS (SELECT 1 FROM json_each(perfiles) WHERE value IN ('comercial', 'backoffice'))
      ELSE profile = 'comercial' END)
  );
