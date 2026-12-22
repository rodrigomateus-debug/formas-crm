-- «La base del CRM está con mucha carga» (07/12/2026, 12:31): el recálculo de «Última actividad» de una empresa con muchas
-- actividades tardó 5 segundos y frenó toda la base. Sus subconsultas leen tipo, estado y fechas de cada actividad, pero en la
-- tabla esas columnas van después del cuerpo del mail (hasta 30.000 caracteres), así que SQLite leía cada cuerpo entero para
-- llegar a ellas. Con este índice esas consultas leen solo el índice (en una prueba con 25.000 mails: 390 MB → 5 MB leídos).
-- Lo usan ultimaActividadSql y refreshActivityDates (records.ts) y el recálculo de la importación (migrate.ts) con INDEXED BY.
CREATE INDEX IF NOT EXISTS activities_fechas ON activities(id, archived, type, status, direction, occurred_at, completed_at, due_at);
