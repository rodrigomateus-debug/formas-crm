import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { canWrite, requireRole } from './auth';
import { createActivity } from './activities';

// No conformidades, parte 2 (pedido de Rodrigo del 09/12/2026; docs/NO-CONFORMIDADES.md): los avisos de Formas Studio
// (shop.NC_AVISOS y nc_api.js, ncAvisar), ahora en el Hub. Llegan en la campanita y por mail (la corrida de avisos de cada
// 10 minutos, avisos.ts). Como en Studio, el mail de una no conformidad sale aunque la persona no tenga prendido «Avisos
// por mail»: es la única forma de que el área se entere.
//   - Al cargarla, al cambiar de área y al pasar a Grave o Crítica: al área (si no tiene área, a la que va: Administración
//     o Producción) y, si es Grave o Crítica, a Dirección.
//       Ventas: la ejecutiva de la cuenta más quien atiende la unidad (Corporate o Formas Shop; si no se sabe, las dos).
//       Administración, Producción: las personas configuradas. Logística y Compras: nadie (como en Studio).
//   - Al cerrarse: a quien la cargó y a la ejecutiva de la cuenta (uno solo si son la misma persona).
// Quién recibe qué se elige en No conformidades → Avisos (administradores), no en el código: el repositorio es público.

export interface NcAvisosConfig { administracion: number[]; produccion: number[]; ventas_corporate: number[]; ventas_shop: number[]; grave: number[] }
const GRUPOS: Array<keyof NcAvisosConfig> = ['administracion', 'produccion', 'ventas_corporate', 'ventas_shop', 'grave'];
const GRAVES = ['Grave', 'Crítica'];

export async function ncAvisosConfig(db: D1Database): Promise<NcAvisosConfig> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'nc_avisos'").first<{ value: string }>();
  const v = row ? (JSON.parse(row.value) as Partial<NcAvisosConfig>) : {};
  return Object.fromEntries(GRUPOS.map((g) => [g, Array.isArray(v[g]) ? v[g]!.map(Number).filter(Number.isInteger) : []])) as unknown as NcAvisosConfig;
}

export async function verNcAvisosConfig(db: D1Database, ctx: Ctx) {
  requireRole(ctx, 'admin');
  return ncAvisosConfig(db);
}

export async function guardarNcAvisosConfig(db: D1Database, ctx: Ctx, body: Record<string, unknown>) {
  requireRole(ctx, 'admin');
  canWrite(ctx);
  const actual = await ncAvisosConfig(db);
  for (const g of GRUPOS) {
    if (!(g in body)) continue;
    const ids = body[g];
    if (!Array.isArray(ids)) throw new HttpError(400, `${g}: va una lista de usuarios.`);
    const limpios = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (limpios.length) {
      const { results } = await db.prepare('SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(limpios)).all<{ id: number }>();
      if (results.length !== limpios.length) throw new HttpError(400, `${g}: hay usuarios que no existen o no están activos.`);
    }
    actual[g] = limpios;
  }
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('nc_avisos', ?)").bind(JSON.stringify(actual)).run();
  return actual;
}

interface NcAviso {
  id: number; codigo: string; record_id: number | null; cliente: string | null; empresa: string | null; npdv: string | null; unidad: string | null;
  vendedor_id: number | null; created_by: number | null; destino: string; area: string | null; severidad: string | null; causa: string | null;
  descripcion: string; estado: string; avisado_area?: string | null; avisado_grave?: number; avisado_cierre?: string | null;
}

const unidadDe = (u: string | null) => { const s = (u ?? '').toUpperCase(); return s.includes('SHOP') ? 'shop' : s.includes('CORPORATE') ? 'corporate' : ''; };

// Lo que corresponde avisar ahora (null: nada). El área avisada, la gravedad y el cierre se anotan en la no conformidad.
// El aviso «de cierre» sale cuando quedó resuelta para el cliente («En verificación», parte 4), que es lo que les sirve a
// quien la cargó y a la ejecutiva; si se cierra sin pasar por ahí, al cerrarse.
const RESUELTA = ['En verificación', 'Cerrada'];
function motivo(n: NcAviso) {
  if (RESUELTA.includes(n.estado)) return n.avisado_cierre ? null : { area: '', grave: false, cierre: true };
  const area = n.area ?? n.destino;
  const m = { area: area && area !== n.avisado_area ? area : '', grave: GRAVES.includes(n.severidad ?? '') && !n.avisado_grave, cierre: false };
  return m.area || m.grave ? m : null;
}

// Arma y anota los avisos de la no conformidad (después de cargarla o cambiarla). Devuelve a quiénes y por qué.
export async function avisarNc(db: D1Database, ctx: Ctx, n: NcAviso) {
  const reabierta = !RESUELTA.includes(n.estado) && n.avisado_cierre;
  const m = motivo(n);
  if (!m) {
    if (reabierta) await db.prepare('UPDATE no_conformidades SET avisado_cierre = NULL WHERE id = ?').bind(n.id).run();
    return null;
  }
  const cfg = await ncAvisosConfig(db);
  const para = new Map<number, string>();   // usuario → por qué
  const faltan: string[] = [];
  const sumar = (ids: Array<number | null | undefined>, por: string) => { for (const id of ids) if (id && !para.has(id)) para.set(id, por); };
  if (m.area === 'Ventas') {
    if (n.vendedor_id) sumar([n.vendedor_id], 'ejecutiva de la cuenta'); else faltan.push('el pedido no tiene ejecutiva (propietario)');
    const u = unidadDe(n.unidad);
    if (u !== 'shop') sumar(cfg.ventas_corporate, 'Ventas, Corporate');
    if (u !== 'corporate') sumar(cfg.ventas_shop, 'Ventas, Formas Shop');
  } else if (m.area === 'Administración' || m.area === 'Producción') {
    const ids = m.area === 'Administración' ? cfg.administracion : cfg.produccion;
    if (!ids.length) faltan.push(`nadie configurado para ${m.area} (No conformidades → Avisos)`);
    sumar(ids, m.area);
  }
  if (m.cierre) {
    if (n.created_by && n.created_by === n.vendedor_id) sumar([n.created_by], 'la cargó y es la ejecutiva de la cuenta');
    else { sumar([n.created_by], 'la cargó'); sumar([n.vendedor_id], 'ejecutiva de la cuenta'); }
  }
  if (m.grave) {
    if (!cfg.grave.length) faltan.push('nadie configurado para las graves (No conformidades → Avisos)');
    sumar(cfg.grave, `es ${n.severidad}`);
  }
  // Quien hace el cambio no se avisa a sí mismo.
  para.delete(ctx.user.id);
  const que = m.cierre ? (n.estado === 'Cerrada' ? 'Se cerró' : 'Se resolvió para el cliente') : [m.area && `Para ${m.area}`, m.grave && `Es ${n.severidad}`].filter(Boolean).join(' · ');
  const cli = n.empresa ?? n.cliente;
  const detalle = `${n.codigo}${cli ? ` · ${cli}` : ''}${n.npdv ? ` · PDV ${n.npdv}` : ''}: ${que}${n.causa ? ` · ${n.causa}` : ''}${n.severidad && !m.grave ? ` · ${n.severidad}` : ''}`
    + ` · «${n.descripcion.replace(/\s+/g, ' ').slice(0, 160)}${n.descripcion.length > 160 ? '…' : ''}»`;
  const activos = para.size ? (await db.prepare('SELECT id, name FROM users WHERE active = 1 AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...para.keys()])).all<{ id: number; name: string }>()).results : [];
  const set = m.cierre ? 'avisado_cierre = ?' : [m.area && 'avisado_area = ?', m.grave && 'avisado_grave = 1'].filter(Boolean).join(', ');
  const binds = m.cierre ? [now()] : m.area ? [m.area] : [];
  const nombres = activos.map((u) => `${u.name} (${para.get(u.id)})`);
  await db.batch([
    ...activos.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, nc_id, by_user, detalle) VALUES (?, 'nc', ?, ?, ?)").bind(u.id, n.id, ctx.user.id, detalle.slice(0, 500))),
    db.prepare(`UPDATE no_conformidades SET ${set} WHERE id = ?`).bind(...binds, n.id),
    db.prepare('INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, ?, NULL, ?, ?, ?, ?)')
      .bind(n.id, 'aviso', `${que}: ${nombres.join(', ') || 'nadie'}${faltan.length ? ` · falta: ${faltan.join('; ')}` : ''}`.slice(0, 500), ctx.user.id, ctx.user.name, ctx.source),
  ]);
  return { a: nombres, faltan };
}

// ---------- «La tomo» ----------

// Quien la toma queda de responsable y le queda una tarea para resolverla, con el plazo de la no conformidad, en el pedido.
// La tarea se cierra sola cuando la no conformidad se cierra (noConformidades.ts).
export async function tomarNc(env: Env, ctx: Ctx, n: { id: number; codigo: string; causa: string | null; record_id: number | null; responsable_id: number | null;
  responsable: string | null; vence: string | null; vence_cliente?: string | null; estado: string; tarea_id?: number | null; descripcion: string }, puedeTomar: boolean, esGestion: boolean) {
  canWrite(ctx);
  const db = env.DB, user = ctx.user;
  if (n.estado === 'Cerrada') throw new HttpError(400, `${n.codigo} ya está cerrada.`);
  if (!puedeTomar) throw new HttpError(403, `${n.codigo} la toman quien gestiona las no conformidades, el área a la que le toca o quien recibió el aviso.`);
  if (n.responsable_id === user.id) throw new HttpError(409, `${n.codigo} ya es tuya.`);
  if (n.responsable_id && !esGestion) throw new HttpError(409, `${n.codigo} ya la tomó ${n.responsable ?? 'otra persona'}.`);
  const tarea = await createActivity(db, ctx, {
    type: 'task', subject: `Resolver ${n.codigo}${n.causa ? `: ${n.causa}` : ''}`, owner_id: user.id,
    due_at: (n.vence_cliente ?? n.vence) ? `${n.vence_cliente ?? n.vence}T12:00:00-03:00` : undefined, links: n.record_id ? [n.record_id] : [],
    body: `${n.descripcion.slice(0, 1000)}\n\nNo conformidad: ${(env.APP_URL ?? '').replace(/\/$/, '')}/no-conformidades?nc=${n.id}`, link_primary_company: false,
  } as Parameters<typeof createActivity>[2]);
  await db.batch([
    db.prepare(`UPDATE no_conformidades SET responsable_id = ?, tarea_id = ?, estado = CASE WHEN estado IN ('Pendiente de aprobación', 'Reabierta') AND ? THEN 'En proceso' ELSE estado END,
      updated_by = ?, updated_at = ? WHERE id = ?`).bind(user.id, tarea.id, esGestion ? 1 : 0, user.id, now(), n.id),
    db.prepare('INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(n.id, 'la tomó', n.responsable, user.name, user.id, ctx.actor?.name ?? user.name, ctx.source),
    // Quien gestiona, al tomarla, la aprueba: pasa a «En proceso».
    ...(esGestion && ['Pendiente de aprobación', 'Reabierta'].includes(n.estado) ? [db.prepare('INSERT INTO no_conformidad_historial (nc_id, campo, de, a, user_id, nombre, origen) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(n.id, 'estado', n.estado, 'En proceso', user.id, ctx.actor?.name ?? user.name, ctx.source)] : []),
  ]);
  return tarea.id;
}

// Al cerrarse: la tarea de quien la tomó queda hecha.
export async function cerrarTareaNc(db: D1Database, tareaId: number | null | undefined) {
  if (!tareaId) return;
  await db.prepare("UPDATE activities SET status = 'COMPLETED', completed_at = ?, updated_at = ? WHERE id = ? AND type = 'task' AND status != 'COMPLETED'").bind(now(), now(), tareaId).run();
}
