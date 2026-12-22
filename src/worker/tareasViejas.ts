import type { Ctx } from './env';
import { HttpError } from './env';
import { refreshActivityDates } from './records';
import { likeContiene } from './like';

// Tareas viejas de HubSpot (16/12/2026: de 1.568 tareas abiertas vencidas, 1.383 eran de HubSpot: sus workflows «Enviar
// correo de seguimiento», «Contactar: abrió el catálogo…» y las cargadas allá). Se archivan, no se borran: quedan fuera de
// las listas y de la próxima actividad, y cada tanda se puede deshacer con su lote. Solo administradores.

export interface FiltroViejas { dias?: number; owner_id?: number; texto?: string }

function where(f: FiltroViejas, ahora: Date) {
  const dias = f.dias == null ? 30 : Number(f.dias);
  if (!Number.isInteger(dias) || dias < 7 || dias > 3650) throw new HttpError(400, 'dias: un número entero de 7 a 3650 (vencidas hace más de esos días).');
  const hasta = new Date(ahora.getTime() - dias * 86_400_000).toISOString();
  const cond = ["a.type = 'task'", 'a.archived = 0', "a.status != 'COMPLETED'", "a.source = 'hubspot'", 'a.due_at < ?'];
  const binds: unknown[] = [hasta];
  if (f.owner_id != null) { cond.push('a.owner_id = ?'); binds.push(Number(f.owner_id)); }
  if (f.texto?.trim()) { cond.push('a.subject LIKE ?'); binds.push(likeContiene(f.texto.trim())); }
  return { sql: cond.join(' AND '), binds, dias, hasta };
}

export async function verTareasViejas(db: D1Database, f: FiltroViejas, ahora = new Date()) {
  const w = where(f, ahora);
  const [total, titulos, personas] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM activities a WHERE ${w.sql}`).bind(...w.binds),
    db.prepare(`SELECT a.subject AS titulo, COUNT(*) AS n FROM activities a WHERE ${w.sql} GROUP BY a.subject ORDER BY n DESC LIMIT 20`).bind(...w.binds),
    db.prepare(`SELECT a.owner_id, u.name AS persona, COUNT(*) AS n FROM activities a LEFT JOIN users u ON u.id = a.owner_id WHERE ${w.sql}
      GROUP BY a.owner_id ORDER BY n DESC`).bind(...w.binds),
  ]);
  return { vencidas_antes_de: w.hasta, total: (total.results[0] as { n: number }).n, por_titulo: titulos.results, por_persona: personas.results };
}

// Archiva hasta `limite` (default 300) por vez, para no cargar la base: si quedan, se vuelve a llamar.
export async function archivarTareasViejas(db: D1Database, ctx: Ctx, f: FiltroViejas & { limite?: number }, ahora = new Date()) {
  const w = where(f, ahora);
  const limite = Math.min(Math.max(Number(f.limite ?? 300) || 300, 1), 500);
  const lote = `hubspot-${ahora.toISOString()}`;
  const { results } = await db.prepare(`SELECT a.id FROM activities a WHERE ${w.sql} ORDER BY a.due_at LIMIT ?`).bind(...w.binds, limite).all<{ id: number }>();
  if (!results.length) return { archivadas: 0, quedan: 0, lote: null };
  const ids = JSON.stringify(results.map((r) => r.id));
  await db.prepare(`UPDATE activities SET archived = 1, updated_at = ?1,
      meta = json_set(COALESCE(meta, '{}'), '$.archivada_lote', ?2, '$.archivada_por', ?3)
    WHERE id IN (SELECT value FROM json_each(?4))`).bind(ahora.toISOString(), lote, ctx.user.name, ids).run();
  await refreshActivityDates(db, await registrosDe(db, ids));
  const quedan = (await db.prepare(`SELECT COUNT(*) AS n FROM activities a WHERE ${w.sql}`).bind(...w.binds).first<{ n: number }>())?.n ?? 0;
  return { archivadas: results.length, quedan, lote };
}

export async function deshacerArchivoViejas(db: D1Database, lote: string) {
  if (!/^hubspot-\d{4}-\d{2}-\d{2}T/.test(lote ?? '')) throw new HttpError(400, 'lote: el que devolvió el archivado (hubspot-…).');
  const { results } = await db.prepare("SELECT id FROM activities WHERE type = 'task' AND archived = 1 AND json_extract(meta, '$.archivada_lote') = ?")
    .bind(lote).all<{ id: number }>();
  if (!results.length) return { restauradas: 0 };
  const ids = JSON.stringify(results.map((r) => r.id));
  await db.prepare(`UPDATE activities SET archived = 0, updated_at = ?1, meta = json_remove(meta, '$.archivada_lote', '$.archivada_por')
    WHERE id IN (SELECT value FROM json_each(?2))`).bind(new Date().toISOString(), ids).run();
  await refreshActivityDates(db, await registrosDe(db, ids));
  return { restauradas: results.length };
}

async function registrosDe(db: D1Database, ids: string) {
  const { results } = await db.prepare('SELECT DISTINCT record_id FROM activity_links WHERE activity_id IN (SELECT value FROM json_each(?))').bind(ids).all<{ record_id: number }>();
  return results.map((r) => r.record_id);
}
