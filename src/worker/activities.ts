import { ownersOfUnitsSql, UNIDADES, type RecordRow } from './records';
import { actividadPropiaSql, actividadVisibleSql, mailVisibleSql, restringido, sinHistorial, visibleSql } from './alcance';
import { avisarAsignacion } from './avisos';
import type { Ctx, User } from './env';
import { HttpError, now } from './env';
import { refreshActivityDates } from './records';
import { guardarColaboradores, resumenTareas, sacarPrincipalDeColaboradores } from './tareas';
import { likeContiene } from './like';
import { campanaCoincide, campanasEnActividad } from './campanasActividad';
import { tareaEnEos } from './eosTareas';

export type ActivityType = 'note' | 'email' | 'call' | 'meeting' | 'task' | 'whatsapp';
export const ACTIVITY_TYPES: ActivityType[] = ['note', 'email', 'call', 'meeting', 'task', 'whatsapp'];

export interface ActivityInput {
  type: ActivityType;
  subject?: string;
  body?: string;
  occurred_at?: string;
  owner_id?: number | null;
  direction?: 'in' | 'out' | null;
  status?: string | null;
  outcome?: string | null;
  due_at?: string | null;
  priority?: 'none' | 'low' | 'medium' | 'high' | null;
  task_type?: string | null;
  meta?: Record<string, unknown>;
  thread_id?: string | null;
  external_id?: string | null;
  links?: number[];
  // Si es false, no se asocia sola a la empresa principal del contacto.
  link_primary_company?: boolean;
  // Tareas: los que la trabajan además del responsable principal (tareas.ts).
  colaboradores?: number[];
}

export interface ActivityRow {
  id: number;
  type: ActivityType;
  occurred_at: string;
  owner_id: number | null;
  subject: string;
  body: string;
  direction: string | null;
  status: string | null;
  outcome: string | null;
  due_at: string | null;
  completed_at: string | null;
  priority: string | null;
  task_type: string | null;
  meta: string;
  thread_id: string | null;
  external_id: string | null;
  created_at: string;
  updated_at: string;
  created_by: number | null;
  source: string;
  archived: number;
}

export const TASK_STATUS = ['NOT_STARTED', 'IN_PROGRESS', 'WAITING', 'STANDBY', 'COMPLETED'];

// «Stand by» (pedido de Rodrigo del 21/12/2026): el cliente no contestó. La tarea se guarda por STANDBY_DIAS: vence de nuevo
// ese día a las 9 de Buenos Aires (12 UTC), no cuenta como vencida mientras tanto y la revisión de cada hora
// (tareasAuto.ts, volverDeStandby) la pasa otra vez a «Por hacer» para reintentar. meta.standby lleva desde cuándo, hasta
// cuándo y cuántas veces quedó en stand by.
export const STANDBY_DIAS = 7;
export function standbyHasta(desde = new Date()) {
  return new Date(Date.parse(`${desde.toISOString().slice(0, 10)}T12:00:00Z`) + STANDBY_DIAS * 86_400_000).toISOString();
}
function entraEnStandby(antes: { status: string | null; meta: Record<string, unknown> | null } | null, dueAt: string | undefined | null) {
  const prev = (antes?.meta?.standby ?? null) as { veces?: number } | null;
  const hasta = dueAt ?? standbyHasta();
  return { due_at: hasta, standby: { desde: now(), hasta, veces: (prev?.veces ?? 0) + 1 } };
}
export const CALL_OUTCOMES = ['Conectada', 'Ocupado', 'No atendió', 'Dejó mensaje', 'Número equivocado'];

const NATIVE_ACTIVITY_START = 900_000_000_001;

function iso(v: unknown, field: string) {
  if (v == null || v === '') return null;
  const d = new Date(typeof v === 'number' ? v : String(v));
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `"${field}" no es una fecha válida.`);
  return d.toISOString();
}

function shape(a: ActivityRow & { links?: string | null }) {
  const links = a.links ? (JSON.parse(`[${a.links}]`) as Array<{ id: number; type: string; name: string }>) : [];
  return { ...a, meta: JSON.parse(a.meta || '{}'), links, archived: !!a.archived };
}

async function linksWithCompanies(db: D1Database, links: number[], linkCompany: boolean) {
  const out = new Set(links.filter(Boolean));
  if (linkCompany && links.length) {
    // Una búsqueda por clave primaria y por associations_from para todo el grupo.
    // LEFT JOIN conserva los inexistentes para devolver el mismo error que al consultarlos de a uno.
    const { results } = await db.prepare(`SELECT j.value AS id, r.object_type,
      CASE WHEN r.object_type = 'contact' THEN (
        SELECT to_id FROM associations WHERE from_id = r.id AND to_type = 'company'
        ORDER BY is_primary DESC, created_at LIMIT 1
      ) END AS empresa
      FROM json_each(?) j LEFT JOIN records r ON r.id = j.value`)
      .bind(JSON.stringify([...new Set(links)])).all<{ id: number; object_type: string | null; empresa: number | null }>();
    for (const r of results) {
      if (!r.object_type) throw new HttpError(404, `No existe el registro ${r.id} para asociar la actividad.`);
      if (r.empresa) out.add(r.empresa);
    }
  }
  return [...out];
}

export async function createActivity(db: D1Database, ctx: Ctx, input: ActivityInput) {
  if (!ACTIVITY_TYPES.includes(input.type)) throw new HttpError(400, `Tipo de actividad desconocido: ${input.type}. Opciones: ${ACTIVITY_TYPES.join(', ')}`);
  if (input.type === 'task' && !input.subject?.trim()) throw new HttpError(400, 'La tarea necesita un título.');
  const ts = now();
  const occurred = iso(input.occurred_at, 'occurred_at') ?? ts;
  let due = input.type === 'task' ? (iso(input.due_at, 'due_at') ?? occurred) : iso(input.due_at, 'due_at');
  const status = input.type === 'task' ? (input.status && TASK_STATUS.includes(input.status) ? input.status : 'NOT_STARTED') : input.status ?? null;
  if (input.type === 'task' && status === 'STANDBY') {
    const sb = entraEnStandby(null, iso(input.due_at, 'due_at'));
    due = sb.due_at;
    input = { ...input, meta: { ...(input.meta ?? {}), standby: sb.standby } };
  }
  const links = await linksWithCompanies(db, input.links ?? [], input.link_primary_company !== false);
  // Mails y mensajes sincronizados: si ya está (mismo external_id), solo se suman los vínculos nuevos.
  if (input.external_id) {
    const existing = await db.prepare('SELECT id FROM activities WHERE type = ? AND external_id = ?').bind(input.type, input.external_id).first<{ id: number }>();
    if (existing) {
      await linkActivity(db, existing.id, links);
      return getActivity(db, existing.id);
    }
  }
  const row = await db.prepare(
    `INSERT INTO activities (id, type, occurred_at, owner_id, subject, body, direction, status, outcome, due_at, completed_at, priority,
       task_type, meta, thread_id, external_id, created_at, updated_at, created_by, source)
     VALUES ((SELECT MAX(COALESCE(MAX(id) + 1, 0), ${NATIVE_ACTIVITY_START}) FROM activities), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id`,
  ).bind(input.type, occurred, input.owner_id ?? ctx.user.id, input.subject?.trim() ?? '', input.body ?? '', input.direction ?? null, status,
    input.outcome ?? null, due, status === 'COMPLETED' ? ts : null, input.priority ?? (input.type === 'task' ? 'none' : null),
    input.task_type ?? null, JSON.stringify(input.meta ?? {}), input.thread_id ?? null, input.external_id ?? null, ts, ts, ctx.user.id,
    ctx.source).first<{ id: number }>();
  await linkActivity(db, row!.id, links);
  if (input.type === 'task') {
    await avisarAsignacion(db, ctx, input.owner_id ?? ctx.user.id, { activityId: row!.id });
    if (input.colaboradores?.length) await guardarColaboradores(db, ctx, row!.id, input.colaboradores);
  }
  return getActivity(db, row!.id);
}

export async function linkActivity(db: D1Database, activityId: number, recordIds: number[]) {
  if (!recordIds.length) return;
  const { results } = await db.prepare(`INSERT OR IGNORE INTO activity_links (activity_id, record_id, object_type)
    SELECT ?, r.id, r.object_type FROM json_each(?) j CROSS JOIN records r ON r.id = j.value
    RETURNING record_id`).bind(activityId, JSON.stringify(recordIds)).all<{ record_id: number }>();
  // Solo los registros con un vínculo nuevo: si ya estaban vinculados, sus fechas no cambian. La sincronización de Calendar y
  // Gmail vuelve a pasar cada 10 minutos por las mismas reuniones y mails, y recalcular todo cada vez era la consulta que
  // más cargaba la base (01/12/2026: «D1 DB is overloaded» en los leads de Darwin).
  await refreshActivityDates(db, results.map((r) => r.record_id));
}

export async function unlinkActivity(db: D1Database, activityId: number, recordId: number) {
  await db.prepare('DELETE FROM activity_links WHERE activity_id = ? AND record_id = ?').bind(activityId, recordId).run();
  await refreshActivityDates(db, [recordId]);
}

const VINCULOS = `(SELECT group_concat(json_object('id', r.id, 'type', r.object_type, 'name', r.name))
  FROM activity_links l JOIN records r ON r.id = l.record_id WHERE l.activity_id = a.id) AS links`;
const SELECT_ACTIVITY = `SELECT a.*, ${VINCULOS} FROM activities a`;

// Una página de actividades: primero se eligen los ids (con el orden y el límite) y recién ahí se leen enteras y con sus
// fichas. En un solo paso, SQLite arma las fichas de miles que después quedan afuera del límite: para mostrar 25 de
// una empresa grande leía decenas de miles de filas. `orden` termina en a.id para que el empate salga siempre igual.
const paginaSql = (where: string, orden: string, limite: string) => `WITH pagina AS MATERIALIZED (
    SELECT a.id FROM activities a WHERE ${where} ORDER BY ${orden} LIMIT ${limite}
  ) SELECT a.*, ${VINCULOS} FROM pagina p CROSS JOIN activities a ON a.id = p.id ORDER BY ${orden}`;

export async function getActivity(db: D1Database, id: number) {
  const row = await db.prepare(`${SELECT_ACTIVITY} WHERE a.id = ?`).bind(id).first<ActivityRow & { links: string | null }>();
  if (!row) throw new HttpError(404, `No existe la actividad ${id}.`);
  return shape(row);
}

export async function updateActivity(db: D1Database, ctx: Ctx, id: number, input: Partial<ActivityInput> & { archived?: boolean }) {
  const cur = await getActivity(db, id);
  const ts = now();
  const status = input.status ?? cur.status;
  // Pasa a «Stand by»: vence de nuevo en STANDBY_DIAS (o en la fecha que manden) y se anota en meta.standby.
  if (cur.type === 'task' && status === 'STANDBY' && cur.status !== 'STANDBY') {
    const sb = entraEnStandby(cur, input.due_at === undefined || input.due_at === null ? null : iso(input.due_at, 'due_at'));
    input = { ...input, due_at: sb.due_at, meta: { ...(input.meta ?? {}), standby: sb.standby } };
  }
  const fields: Record<string, unknown> = {
    subject: input.subject ?? cur.subject,
    body: input.body ?? cur.body,
    occurred_at: input.occurred_at ? iso(input.occurred_at, 'occurred_at') : cur.occurred_at,
    owner_id: input.owner_id === undefined ? cur.owner_id : input.owner_id,
    direction: input.direction === undefined ? cur.direction : input.direction,
    status,
    outcome: input.outcome === undefined ? cur.outcome : input.outcome,
    due_at: input.due_at === undefined ? cur.due_at : iso(input.due_at, 'due_at'),
    completed_at: status === 'COMPLETED' ? (cur.completed_at ?? ts) : null,
    priority: input.priority === undefined ? cur.priority : input.priority,
    task_type: input.task_type === undefined ? cur.task_type : input.task_type,
    meta: JSON.stringify(input.meta ? { ...cur.meta, ...input.meta } : cur.meta),
    archived: input.archived === undefined ? (cur.archived ? 1 : 0) : input.archived ? 1 : 0,
    updated_at: ts,
  };
  const keys = Object.keys(fields);
  await db.prepare(`UPDATE activities SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => fields[k]), id).run();
  if (input.links) await linkActivity(db, id, input.links);
  await refreshActivityDates(db, cur.links.map((l) => l.id));
  if (cur.type === 'task' && fields.owner_id !== cur.owner_id) {
    await avisarAsignacion(db, ctx, fields.owner_id as number | null, { activityId: id });
    await sacarPrincipalDeColaboradores(db, id, fields.owner_id as number | null);
  }
  if (cur.type === 'task' && input.colaboradores !== undefined) await guardarColaboradores(db, ctx, id, input.colaboradores);
  // Un to-do o un hito de EOS que está en sus recordatorios: se tilda también allá.
  if (cur.type === 'task' && (status === 'COMPLETED') !== (cur.status === 'COMPLETED')) await tareaEnEos(db, ctx, cur, status === 'COMPLETED').catch((e) => console.error('eos: tarea', (e as Error).message));
  return getActivity(db, id);
}

// Línea de tiempo de un registro. En empresas y negocios suma la actividad de los contactos asociados
// (y en empresas, la de sus negocios), que es lo que el equipo espera ver en la ficha.
// `user`: quien mira; en el perfil Ventas, lo que se suma de los contactos y negocios asociados es solo de los que ve (alcance.ts).
export async function timeline(db: D1Database, registro: number | Pick<RecordRow, 'id' | 'object_type' | 'owner_id'>, opts: { types?: string[]; rollup?: boolean; limit?: number; before?: string; hiddenPipelines?: string[]; q?: string; owner?: number; user?: User } = {}) {
  // Reutilizar el tipo leído de la base por quien ya abrió la ficha. Si solo tenemos el id,
  // consultarlo aquí. Las asociaciones y los correos siempre se filtran para el usuario actual.
  const recordId = typeof registro === 'number' ? registro : registro.id;
  const rec = typeof registro === 'number'
    ? await db.prepare('SELECT object_type, owner_id FROM records WHERE id = ?').bind(recordId).first<Pick<RecordRow, 'object_type' | 'owner_id'>>()
    : registro;
  if (!rec) throw new HttpError(404, `No existe el registro ${recordId}.`);
  const rollup = opts.rollup !== false && rec.object_type !== 'contact';
  const scope = rollup
    ? `l.record_id = ?1 OR l.record_id IN (SELECT a.to_id FROM associations a JOIN records x ON x.id = a.to_id WHERE a.from_id = ?1
        AND a.to_type IN (${rec.object_type === 'company' ? "'contact', 'deal'" : "'contact'"}) AND (x.pipeline_id IS NULL OR x.pipeline_id NOT IN (SELECT value FROM json_each(?3)))
        AND ${opts.user ? visibleSql('x', opts.user) : '1'})`
    : '(l.record_id = ?1 AND ?3 IS NOT NULL)';
  // Los mails, solo los de quienes ve quien mira (alcance.ts, `mailVisibleSql`).
  // Una empresa asignada a otra comercial: solo lo que hizo quien mira o es de sus registros (alcance.ts, sinHistorial).
  const limitada = !!opts.user && sinHistorial(opts.user, rec);
  const mails = opts.user ? `AND ${mailVisibleSql('a', opts.user)}${limitada ? ` AND ${actividadPropiaSql('a', opts.user)}` : ''}` : '';
  // «linkedin»: los resúmenes del día (linkedinResumen.ts), que son notas con su marca y van en su propia pestaña.
  const tipo = "CASE WHEN a.type = 'note' AND json_extract(a.meta, '$.linkedin') THEN 'linkedin' ELSE a.type END";
  const types = (opts.types ?? []).filter((t) => t === 'linkedin' || ACTIVITY_TYPES.includes(t as ActivityType));
  // «campana»: los mails de campaña, que no son actividades (campanasActividad.ts). Pedir solo eso no trae actividades.
  const pideCampanas = !opts.types?.length || opts.types.includes('campana');
  const typeSql = types.length ? `AND ${types.some((t) => t === 'note' || t === 'linkedin') ? tipo : 'a.type'} IN (${types.map((t) => `'${t}'`).join(', ')})` : opts.types?.includes('campana') ? 'AND 0' : '';
  const before = opts.before ?? '9999';
  const limit = Math.min(opts.limit ?? 50, 200);
  const { results } = await db.prepare(paginaSql(
    `a.archived = 0 ${typeSql} ${mails} AND COALESCE(a.due_at, a.occurred_at) < ?2
     AND a.id IN (SELECT l.activity_id FROM activity_links l WHERE ${scope})
     AND (?4 IS NULL OR a.subject LIKE ?4 OR a.body LIKE ?4) AND (?5 IS NULL OR a.owner_id = ?5)`,
    `COALESCE(json_extract(a.meta, '$.pinned'), 0) DESC, CASE WHEN a.type = 'task' AND a.status != 'COMPLETED' THEN 0 ELSE 1 END,
       COALESCE(CASE WHEN a.type = 'task' THEN a.due_at END, a.occurred_at) DESC, a.id`,
    String(limit),
  )).bind(recordId, before, JSON.stringify(opts.hiddenPipelines ?? []), opts.q?.trim() ? likeContiene(opts.q.trim()) : null, opts.owner ?? null).all<ActivityRow & { links: string | null }>();
  const changes = limitada ? { results: [] } : await db.prepare(
    `SELECT c.*, COALESCE(c.actor, u.name) AS user_name FROM changes c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.record_id = ? AND c.prop IN ('dealstage', 'pipeline', 'owner_id', 'lifecyclestage', 'archived', 'merged', 'amount', 'hs_pipeline_stage', 'factura_numero', 'direccion_entrega')
     ORDER BY c.changed_at DESC LIMIT 100`,
  ).bind(recordId).all();
  const counts = await db.prepare(
    `SELECT ${tipo} AS type, COUNT(*) AS n FROM activities a WHERE a.archived = 0 ${mails} AND a.id IN (SELECT l.activity_id FROM activity_links l WHERE ${scope}) GROUP BY 1`,
  ).bind(recordId, '', JSON.stringify(opts.hiddenPipelines ?? [])).all<{ type: string; n: number }>();
  const acts = results.map(shape);
  // Se cuentan siempre (la pestaña «Campañas»), y se listan si no se filtró por otro tipo ni por responsable (no tienen).
  const todas = limitada ? [] : await campanasEnActividad(db, recordId, rec.object_type, { rollup, user: opts.user });
  // Si las actividades vinieron cortadas por el límite, las campañas llegan hasta la misma fecha y las demás salen con «Ver más».
  const fechas = acts.filter((x) => x.type !== 'task' && !x.meta?.pinned).map((x) => x.occurred_at);
  const desde = acts.length >= limit && fechas.length ? fechas.reduce((a, b) => (a < b ? a : b)) : '';
  const campanas = !pideCampanas || opts.owner ? [] : todas.filter((x) => x.occurred_at < before && x.occurred_at >= desde && (!opts.q?.trim() || campanaCoincide(x, opts.q.trim())));
  const tareas = await resumenTareas(db, opts.user?.id ?? 0, acts.filter((x) => x.type === 'task').map((x) => x.id));
  return {
    activities: acts.map((x) => (tareas.has(x.id) ? { ...x, ...tareas.get(x.id)! } : x)),
    campanas,
    ...(limitada ? { limitada: true } : {}),
    changes: changes.results,
    counts: { ...Object.fromEntries(counts.results.map((c) => [c.type, c.n])), ...(todas.length ? { campana: todas.length } : {}) } as Record<string, number>,
  };
}

// Prioridades solo necesita las tarjetas propias y compartidas de esta semana. Separar las dos
// búsquedas permite usar el índice de responsable y el de colaboradores sin recorrer todas las tareas.
// Se mantiene el mismo filtro de visibilidad de listTasks, sin contar ni leer comentarios.
export async function tareasDeBandeja(db: D1Database, ctx: Ctx, hoy: string) {
  const hasta = new Date(Date.parse(hoy + 'T03:00:00Z') + 7 * 86400_000).toISOString();
  const abiertas = `a.type = 'task' AND a.archived = 0 AND a.status != 'COMPLETED' AND a.due_at < ?2`;
  const { results } = await db.prepare(`WITH propias AS (
      SELECT a.id FROM activities a WHERE a.owner_id = ?1 AND ${abiertas}
      UNION
      SELECT a.id FROM tarea_colaboradores c CROSS JOIN activities a ON a.id = c.activity_id
        WHERE c.user_id = ?1 AND ${abiertas}
    )
    SELECT a.id, a.subject, a.due_at, a.priority, a.meta, ${VINCULOS}
    FROM propias p CROSS JOIN activities a ON a.id = p.id
    WHERE ${actividadVisibleSql('a', ctx.user)}
    ORDER BY a.due_at, a.id LIMIT 500`).bind(ctx.user.id, hasta)
    .all<Pick<ActivityRow, 'id' | 'subject' | 'due_at' | 'priority' | 'meta'> & { links: string | null }>();
  return results.map((t) => ({ ...t, meta: JSON.parse(t.meta || '{}'),
    links: JSON.parse(`[${t.links ?? ''}]`) as Array<{ id: number; type: string; name: string }> }));
}

export interface TaskQuery {
  owner?: number | 'all';
  // Con `participa`, las de `owner` son también aquellas en las que colabora (la pantalla de Tareas).
  participa?: boolean;
  // 'board': las abiertas y las completadas en los últimos 14 días (la columna «Hecha» del tablero).
  status?: 'open' | 'done' | 'all' | 'board';
  // Relacionadas con algún registro de ese tipo, o 'none' (sin relacionar).
  objeto?: 'contact' | 'company' | 'deal' | 'order' | 'none';
  due?: 'overdue' | 'today' | 'week' | 'upcoming' | 'none' | 'all';
  q?: string;
  record?: number;
  unidades?: string[];   // por el equipo de quien tiene la tarea
  limit?: number;
  offset?: number;
  // Orden por columna (regla de tablas del 17/12/2026, docs/TABLAS.md). Sin orden: por vencimiento, como siempre.
  orden?: string;
  dir?: 'asc' | 'desc';
}

// Columnas de la lista de Tareas que se ordenan en el servidor. Lo vacío va siempre al final.
export const ORDEN_TAREAS: Record<string, string> = {
  tarea: 'a.subject COLLATE NOCASE',
  asociada: '(SELECT MIN(r.name) FROM activity_links l JOIN records r ON r.id = l.record_id WHERE l.activity_id = a.id) COLLATE NOCASE',
  vence: 'a.due_at',
  estado: "CASE a.status WHEN 'NOT_STARTED' THEN 1 WHEN 'IN_PROGRESS' THEN 2 WHEN 'WAITING' THEN 3 WHEN 'STANDBY' THEN 4 WHEN 'COMPLETED' THEN 5 END",
  prioridad: "CASE a.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 END",
  equipo: '(SELECT u.name FROM users u WHERE u.id = a.owner_id) COLLATE NOCASE',
  creada: 'a.created_at',
};

function ordenTareas(orden: string | undefined, dir: string | undefined) {
  const expr = orden ? ORDEN_TAREAS[orden] : undefined;
  if (!expr) return 'a.due_at IS NULL, a.due_at ASC, a.id ASC';
  const d = dir === 'desc' ? 'DESC' : 'ASC';
  const valor = expr.replace(/ COLLATE NOCASE$/, '');
  return `(${valor}) IS NULL, ${expr} ${d}, a.id ASC`;
}

export async function listTasks(db: D1Database, ctx: Ctx, q: TaskQuery) {
  const where = ["a.type = 'task'", 'a.archived = 0'];
  const binds: unknown[] = [];
  const owner = q.owner ?? ctx.user.id;
  if (owner !== 'all') {
    // Las suyas y en las que colabora, cada una por su índice: con un OR, SQLite recorría todas las tareas del Hub. El estado
    // va también adentro porque el índice por responsable es solo de las abiertas (0187).
    if (q.participa) {
      const estado = (q.status ?? 'open') === 'open' ? "AND o.status != 'COMPLETED'" : q.status === 'done' ? "AND o.status = 'COMPLETED'" : '';
      where.push(`a.id IN (SELECT o.id FROM activities o WHERE o.type = 'task' AND o.archived = 0 ${estado} AND o.owner_id = ?
        UNION SELECT c.activity_id FROM tarea_colaboradores c WHERE c.user_id = ?)`);
      binds.push(owner, owner);
    }
    else { where.push('a.owner_id = ?'); binds.push(owner); }
  }
  // Perfil Ventas: sus tareas y las de los registros que ve (alcance.ts).
  if (restringido(ctx.user)) where.push(actividadVisibleSql('a', ctx.user));
  const unidades = (q.unidades ?? []).filter((k) => UNIDADES[k]);
  if (unidades.length) where.push(ownersOfUnitsSql(unidades, binds, 'a.owner_id'));
  if ((q.status ?? 'open') === 'open') where.push("a.status != 'COMPLETED'");
  if (q.status === 'done') where.push("a.status = 'COMPLETED'");
  if (q.status === 'board') { where.push("(a.status != 'COMPLETED' OR a.completed_at >= ?)"); binds.push(new Date(Date.now() - 14 * 86_400_000).toISOString()); }
  if (q.objeto === 'none') where.push('NOT EXISTS (SELECT 1 FROM activity_links ol WHERE ol.activity_id = a.id)');
  else if (q.objeto && ['contact', 'company', 'deal', 'order'].includes(q.objeto)) {
    where.push('EXISTS (SELECT 1 FROM activity_links ol WHERE ol.activity_id = a.id AND ol.object_type = ?)'); binds.push(q.objeto);
  }
  const start = new Date(); start.setUTCHours(3, 0, 0, 0); // medianoche en Argentina (UTC-3)
  if (start.getTime() > Date.now()) start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(start.getTime() + 86_400_000);
  if (q.due === 'overdue') { where.push('a.due_at < ?'); binds.push(start.toISOString()); }
  if (q.due === 'today') { where.push('a.due_at < ?'); binds.push(end.toISOString()); }
  if (q.due === 'week') { where.push('a.due_at < ?'); binds.push(new Date(start.getTime() + 7 * 86_400_000).toISOString()); }
  if (q.due === 'none') where.push('a.due_at IS NULL');
  if (q.due === 'upcoming') { where.push('a.due_at >= ?'); binds.push(end.toISOString()); }
  if (q.q) { where.push('(a.subject LIKE ? OR a.body LIKE ?)'); binds.push(likeContiene(q.q), likeContiene(q.q)); }
  if (q.record) { where.push('a.id IN (SELECT activity_id FROM activity_links WHERE record_id = ?)'); binds.push(q.record); }
  const limit = Math.min(q.limit ?? 100, 500);
  const contar = db.prepare(`SELECT COUNT(*) AS n FROM activities a WHERE ${where.join(' AND ')}`).bind(...binds);
  // El contador del menú pide limit=0. No ordenar ni armar las tareas, sus vínculos y sus conversaciones.
  if (limit === 0) {
    const total = await contar.first<number>('n');
    return { results: [], total: total ?? 0, today_end: end.toISOString(), today_start: start.toISOString() };
  }
  const [list, count] = await db.batch([
    db.prepare(paginaSql(where.join(' AND '), ordenTareas(q.orden, q.dir), `${limit} OFFSET ${q.offset ?? 0}`)).bind(...binds),
    contar,
  ]);
  const rows = (list.results as unknown as Array<ActivityRow & { links: string | null }>).map(shape);
  const extra = await resumenTareas(db, ctx.user.id, rows.map((r) => r.id));
  return {
    results: rows.map((r) => ({ ...r, ...extra.get(r.id)! })),
    total: (count.results[0] as { n: number }).n,
    today_end: end.toISOString(),
    today_start: start.toISOString(),
  };
}
