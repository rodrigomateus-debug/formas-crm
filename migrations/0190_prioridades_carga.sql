-- El mismo índice de Tareas sirve si ya está instalada la migración de la lista del Hub.
CREATE INDEX IF NOT EXISTS activities_tareas_abiertas ON activities(owner_id, due_at)
  WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED';

-- Solo las conversaciones asignadas donde todavía espera el cliente, en orden de espera.
CREATE INDEX IF NOT EXISTS darwin_pendientes_respuesta ON darwin_conversaciones(ultima_respuesta_cliente)
  WHERE (asignada_at IS NOT NULL OR asignada_a IS NOT NULL)
    AND ultima_respuesta_cliente IS NOT NULL AND ultima_respuesta_cliente != ''
    AND ultima_respuesta_cliente > MAX(COALESCE(ultima_actividad_equipo, ''), COALESCE(asignada_at, ''))
    AND (cerrada_at IS NULL OR cerrada_at < ultima_respuesta_cliente);

CREATE INDEX IF NOT EXISTS darwin_eventos_recientes ON darwin_eventos(conversation_id, ocurrido_at DESC, id DESC);
