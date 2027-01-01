import type { Ctx } from './env';
import { now } from './env';

// Cómo se guarda todo cambio de EOS (docs/EOS.md). Va aparte de eosEquipos.ts para que lo usen también las tareas del Hub (eosTareas.ts)
// y los avisos (eosFalta.ts), que se cargan antes.

// Quién puede participar, en SQL (lo mismo que `puedeParticipar`, salvo Depósito, que se controla al sumarlo a un equipo).
export const PUEDE = "u.active = 1 AND u.deleted_at IS NULL AND u.role != 'viewer'";

export interface Cambio { que: string; cosa: string; cosa_id?: number | null; detalle?: string | null }
// La reunión abierta del equipo, si hay.
export const ABIERTA = '(SELECT id FROM eos_reuniones WHERE equipo_id = ? AND terminada_at IS NULL)';
// Todo cambio va junto con su línea del historial y con la versión del equipo, que es lo que miran las pantallas abiertas. Sin
// `cosa_id`, el historial toma el de la fila que se acaba de crear (la última de `sentencias`). `despues`: lo que cuelga de esa fila
// y va en el mismo lote (sus vínculos, eosVinculos.ts).
export async function guardar(db: D1Database, ctx: Ctx, equipoId: number, sentencias: D1PreparedStatement[], cambio: Cambio, despues: D1PreparedStatement[] = []) {
  const at = now(), log = [equipoId, equipoId, ctx.user.id, cambio.que, cambio.cosa];
  const res = await db.batch([...sentencias,
    cambio.cosa_id == null
      ? db.prepare(`INSERT INTO eos_cambios (equipo_id, reunion_id, user_id, que, cosa, cosa_id, detalle, source, at) VALUES (?, ${ABIERTA}, ?, ?, ?, last_insert_rowid(), ?, ?, ?) RETURNING cosa_id`).bind(...log, cambio.detalle ?? null, ctx.source, at)
      : db.prepare(`INSERT INTO eos_cambios (equipo_id, reunion_id, user_id, que, cosa, cosa_id, detalle, source, at) VALUES (?, ${ABIERTA}, ?, ?, ?, ?, ?, ?, ?) RETURNING cosa_id`).bind(...log, cambio.cosa_id, cambio.detalle ?? null, ctx.source, at),
    db.prepare('UPDATE eos_equipos SET version = version + 1, updated_at = ? WHERE id = ?').bind(at, equipoId), ...despues]);
  return { id: Number((res[sentencias.length].results[0] as { cosa_id: number }).cosa_id), res };
}
