import { conSteamboat, type CierrePendiente } from '../../web/src/cierres';
import { visibleSql } from './alcance';
import { HttpError, type Ctx } from './env';
import { Meta } from './meta';
import { visiblePipelineIds } from './pipelines';

// La confirmación de reproducción solo puede venir de la pantalla de la persona que cerró el negocio.
function sesion(ctx: Ctx) {
  if (ctx.realUser || ctx.actor || ctx.tokenId || ctx.source !== 'crm' || !conSteamboat(ctx.user.email)) {
    throw new HttpError(403, 'Estos festejos son personales.');
  }
  return ctx.user;
}

async function cola(db: D1Database, ctx: Ctx) {
  const user = sesion(ctx);
  const pipelines = await visiblePipelineIds(new Meta(db), user);
  return {
    desde: `FROM festejos_cierres f JOIN records r ON r.id = f.record_id
      WHERE f.user_id = ? AND r.archived = 0 AND (r.owner_id IS NULL OR r.owner_id = f.user_id)
      AND ${visibleSql('r', user)} ${pipelines ? 'AND r.pipeline_id IN (SELECT value FROM json_each(?))' : ''}`,
    args: pipelines ? [user.id, JSON.stringify(pipelines)] : [user.id],
  };
}

export async function cierresPendientes(db: D1Database, ctx: Ctx) {
  // La consulta habitual, con la cola vacía, solo mira el índice del usuario.
  const { id } = sesion(ctx);
  if (!await db.prepare('SELECT 1 FROM festejos_cierres WHERE user_id = ? LIMIT 1').bind(id).first()) return 0;
  const { desde, args } = await cola(db, ctx);
  const primero = await db.prepare(`SELECT COUNT(*) OVER () AS total, f.hasta > unixepoch() AS ocupado
    ${desde} ORDER BY f.id LIMIT 1`).bind(...args).first<{ total: number; ocupado: number | null }>();
  return primero && !primero.ocupado ? primero.total : 0;
}

export async function siguienteCierre(db: D1Database, ctx: Ctx) {
  const { desde, args } = await cola(db, ctx);
  // Se reserva solo la cabeza. Si otra pestaña ya la está viendo, tampoco puede adelantar la siguiente.
  // La película más larga dura 13 s. Si se cierra la pestaña sin avisar se recupera al vencer la reserva.
  return db.prepare(`UPDATE festejos_cierres SET reserva = ?, hasta = unixepoch() + 45
    WHERE id = (SELECT f.id ${desde} ORDER BY f.id LIMIT 1) AND (hasta IS NULL OR hasta <= unixepoch())
    RETURNING reserva, nombre, monto, moneda`).bind(crypto.randomUUID(), ...args).first<CierrePendiente>();
}

export async function terminarCierre(db: D1Database, ctx: Ctx, dato: { reserva?: unknown; visto?: unknown } | null) {
  const { id } = sesion(ctx);
  if (!dato || typeof dato.reserva !== 'string' || !dato.reserva || typeof dato.visto !== 'boolean') {
    throw new HttpError(400, 'Falta indicar qué festejo se vio o se interrumpió.');
  }
  // Reintentar una confirmación o recibir una atrasada de otra pestaña no toca el próximo festejo.
  const accion = dato.visto ? 'DELETE FROM festejos_cierres' : 'UPDATE festejos_cierres SET reserva = NULL, hasta = NULL';
  await db.prepare(accion + ' WHERE user_id = ? AND reserva = ?').bind(id, dato.reserva).run();
}
