-- El índice (type, status, owner_id, due_at) no permite buscar por responsable y fecha con status != 'COMPLETED'.
CREATE INDEX IF NOT EXISTS activities_tareas_abiertas ON activities(owner_id, due_at)
  WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED';
