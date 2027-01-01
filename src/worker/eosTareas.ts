import type { Ctx } from './env';
import { now } from './env';
import { guardar } from './eosCambios';

// «A mis recordatorios» (docs/EOS.md): cada uno elige qué to-dos e hitos suyos de EOS pasan a sus Tareas del Hub. La tarea y lo de
// EOS van juntos: tildar uno tilda el otro, y si acá cambia el título o el día, cambia allá. Si pasa a otra persona, la roca se
// cierra o se borra, la tarea se saca de la lista de quien la tenía. No le avisa a nadie más.
//
// `cuales` sale siempre del código, nunca del pedido.

const TABLA = { todo: 'eos_todos', hito: 'eos_hitos' } as const;
export type Cosa = keyof typeof TABLA;
export const claveTarea = (cosa: Cosa, id: number, user: number) => `eos-${cosa}:${id}:${user}`;
export const venceTarea = (dia: string) => `${dia}T12:00:00.000Z`;   // a las 9 de Buenos Aires
// La tarea, si sigue en la lista de esa persona: quien la borra desde Tareas la puede volver a sumar.
export const TAREA_VIVA = (t: string) => `(SELECT x.id FROM activities x WHERE x.id = ${t}.tarea_id AND x.archived = 0)`;

// Deja la tarea como lo de EOS: va después del cambio.
export const espejar = (db: D1Database, cosa: Cosa, cuales: string, ...v: unknown[]) => db.prepare(`UPDATE activities SET subject = t.titulo, completed_at = t.hecho_at, updated_at = ?,
  status = CASE WHEN t.hecho_at IS NOT NULL THEN 'COMPLETED' WHEN activities.status = 'COMPLETED' THEN 'NOT_STARTED' ELSE activities.status END
  FROM (SELECT tarea_id, titulo, hecho_at FROM ${TABLA[cosa]} WHERE tarea_id IS NOT NULL AND ${cuales}) t WHERE activities.id = t.tarea_id`).bind(now(), ...v);
// Va antes del cambio, y solo si el día es otro: quien se puso el recordatorio para otro momento no lo pierde por un cambio de título.
export const moverVence = (db: D1Database, cosa: Cosa, cuales: string, vence: string, ...v: unknown[]) => db.prepare(`UPDATE activities SET due_at = ?, updated_at = ?
  WHERE id IN (SELECT tarea_id FROM ${TABLA[cosa]} WHERE tarea_id IS NOT NULL AND vence != ? AND ${cuales})`).bind(venceTarea(vence), now(), vence, ...v);
export const soltar = (db: D1Database, cosa: Cosa, cuales: string, ...v: unknown[]) => [
  db.prepare(`UPDATE activities SET archived = 1, updated_at = ? WHERE id IN (SELECT tarea_id FROM ${TABLA[cosa]} WHERE tarea_id IS NOT NULL AND ${cuales})`).bind(now(), ...v),
  db.prepare(`UPDATE ${TABLA[cosa]} SET tarea_id = NULL WHERE tarea_id IS NOT NULL AND ${cuales}`).bind(...v),
];

// Al revés: se completó o se reabrió la tarea del Hub (activities.ts). Si la completó alguien que no participa de ese equipo (se la
// pasaron, o es quien ve sus tareas), lo de EOS queda como está.
export async function tareaEnEos(db: D1Database, ctx: Ctx, tarea: { id: number; external_id: string | null }, hecha: boolean) {
  const m = /^eos-(todo|hito):(\d+):/.exec(tarea.external_id ?? '');
  if (!m) return;
  const cosa = m[1] as Cosa;
  const f = await db.prepare(cosa === 'todo' ? 'SELECT id, equipo_id, titulo, hecho_at FROM eos_todos WHERE id = ? AND tarea_id = ? AND archivado_at IS NULL'
    : 'SELECT h.id, r.equipo_id, h.titulo, h.hecho_at FROM eos_hitos h JOIN eos_rocas r ON r.id = h.roca_id WHERE h.id = ? AND h.tarea_id = ?')
    .bind(Number(m[2]), tarea.id).first<{ id: number; equipo_id: number; titulo: string; hecho_at: string | null }>();
  if (!f || !!f.hecho_at === hecha || !(await db.prepare('SELECT 1 FROM eos_miembros WHERE equipo_id = ? AND user_id = ?').bind(f.equipo_id, ctx.user.id).first())) return;
  const at = hecha ? now() : null;
  await guardar(db, ctx, f.equipo_id, [cosa === 'todo' ? db.prepare('UPDATE eos_todos SET hecho_at = ? WHERE id = ?').bind(at, f.id)
    : db.prepare('UPDATE eos_hitos SET hecho_at = ?, hecho_por = ? WHERE id = ?').bind(at, hecha ? ctx.user.id : null, f.id)], { que: hecha ? 'hecho' : 'reabrir', cosa, cosa_id: f.id, detalle: f.titulo });
}
