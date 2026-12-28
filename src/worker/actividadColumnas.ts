// Con qué columna de `activities` (alias a) se filtra y ordena cada propiedad de HubSpot en la API compatible (compat.ts).
// Sin imports, para que test/consultas-guardia-indice.test.mjs pueda mirar el plan de la consulta de verdad.

const ACT_COL: Record<string, string> = {
  hs_timestamp: "COALESCE(CASE WHEN a.type = 'task' THEN a.due_at END, a.occurred_at)", hubspot_owner_id: 'a.owner_id', hs_object_id: 'a.id',
  hs_createdate: 'a.created_at', hs_lastmodifieddate: 'a.updated_at', hs_task_status: 'a.status', hs_task_subject: 'a.subject', hs_task_body: 'a.body',
  hs_task_priority: 'UPPER(a.priority)', hs_task_type: 'UPPER(a.task_type)', hs_email_subject: 'a.subject', hs_email_text: 'a.body', hs_note_body: 'a.body',
  hs_call_title: 'a.subject', hs_call_body: 'a.body', hs_meeting_title: 'a.subject', hs_meeting_body: 'a.body', hs_meeting_start_time: 'a.occurred_at',
  hs_email_direction: "CASE a.direction WHEN 'in' THEN 'INCOMING_EMAIL' ELSE 'EMAIL' END",
};

// La fecha: en las tareas, el vencimiento; en el resto, cuándo pasó. Fuera de las tareas va la columna sola, que da lo mismo
// y deja usar el índice por tipo y fecha (activities_type_time): con la expresión, cada búsqueda de mails por fecha leía todos.
export function columnaActividad(type: string, prop: string): string | undefined {
  return prop === 'hs_timestamp' && type !== 'task' ? 'a.occurred_at' : ACT_COL[prop];
}
