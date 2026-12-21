import type { Ctx, User } from './env';
import { HttpError } from './env';
import { createActivity, getActivity, linkActivity, updateActivity } from './activities';
import { esInterno, empresaDelPedido, VENTANA_DIAS } from './postentrega';

// «Pedir fotos y reseña» (pedido de Rodrigo del 21/12/2026): cuando un pedido de Formas Shop pasa a Entregado, posventa
// (Lara, por ahora) recibe una tarea para pedirle al cliente fotos de los productos en uso y la reseña en Google, a los 7
// días de recibido. La tarea trae los botones de Darwin, WhatsApp y mail con el mensaje escrito (tareaCliente.ts, por el
// título) y, si el cliente no contesta, se pasa a «Stand by» (vuelve sola a los 7 días).
// - Quién la recibe, a los cuántos días y de qué unidades se cambia en Configuración → Integraciones (y con el conector,
//   fotos_resena_config). Sin nadie elegido, va a la primera persona activa que se llame Lara.
// - Como la post-entrega: no para clientes internos ni lo que carga la tienda con vendedor «STP», no para entregas de hace
//   más de 10 días, y un cliente con varios pedidos recibidos en la misma semana lleva una sola tarea.
// - Si el pedido ya tiene una «Pedir fotos y reseña» abierta (cargada a mano), no se crea otra.
// - Mientras está prendida para una unidad, la post-entrega de la vendedora de esa unidad ya no pide la reseña.

const CLAVE = 'fotos_resena';
const DAY = 86_400_000;
const AGRUPA_DIAS = 6;
export const UNIDADES_FOTOS = ['FORMAS SHOP', 'NO ESTRÉS', 'CORPORATE', 'MERCADO LIBRE'];
const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');

export interface FotosResenaConfig { activo: boolean; owner_id: number | null; dias: number; unidades: string[] }
const POR_DEFECTO: FotosResenaConfig = { activo: true, owner_id: null, dias: 7, unidades: ['FORMAS SHOP'] };

async function guardada(db: D1Database): Promise<Partial<FotosResenaConfig>> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}

// La primera persona activa que se llame Lara (posventa), mientras no se elija a nadie.
async function laraPorDefecto(db: D1Database) {
  const { results } = await db.prepare(`SELECT id, name FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' ORDER BY id`)
    .all<{ id: number; name: string }>();
  return results.find((u) => /^LARA/.test(norm(u.name))) ?? null;
}

export async function fotosResenaConfig(db: D1Database): Promise<FotosResenaConfig> {
  const c = await guardada(db);
  const dias = Number(c.dias);
  return {
    activo: c.activo ?? POR_DEFECTO.activo,
    owner_id: c.owner_id != null ? Number(c.owner_id) : (await laraPorDefecto(db))?.id ?? null,
    dias: Number.isInteger(dias) && dias >= 1 && dias <= 30 ? dias : POR_DEFECTO.dias,
    unidades: Array.isArray(c.unidades) ? c.unidades.filter((u) => UNIDADES_FOTOS.includes(u)) : POR_DEFECTO.unidades,
  };
}

// Lo que muestran Configuración y el conector: la configuración y quiénes pueden recibirla (usuarios activos).
export async function estadoFotosResena(db: D1Database) {
  const cfg = await fotosResenaConfig(db);
  const { results } = await db.prepare(`SELECT id, name FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' ORDER BY name`)
    .all<{ id: number; name: string }>();
  const ultimas = (await db.prepare(`SELECT id, subject, owner_id, status, due_at, created_at FROM activities
      WHERE type = 'task' AND external_id >= 'fotosresena:' AND external_id < 'fotosresena;' AND archived = 0 ORDER BY id DESC LIMIT 10`).all()).results;
  return { ...cfg, unidades_posibles: UNIDADES_FOTOS, responsables: results, ultimas };
}

export async function guardarFotosResena(db: D1Database, user: User, b: Partial<Record<keyof FotosResenaConfig, unknown>>) {
  if (user.role !== 'admin') throw new HttpError(403, 'La tarea de fotos y reseña la configuran los administradores.');
  const antes = await guardada(db);
  const out: Partial<FotosResenaConfig> = { ...antes };
  if (b.activo !== undefined) out.activo = b.activo === true;
  if (b.owner_id !== undefined) {
    if (b.owner_id === null || b.owner_id === '') out.owner_id = null;
    else {
      const id = Number(b.owner_id);
      const u = await db.prepare(`SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL AND role != 'viewer'`).bind(id).first();
      if (!u) throw new HttpError(400, 'La tarea tiene que ir a una persona activa del Hub (ver list_users).');
      out.owner_id = id;
    }
  }
  if (b.dias !== undefined) {
    const d = Number(b.dias);
    if (!Number.isInteger(d) || d < 1 || d > 30) throw new HttpError(400, 'Los días tienen que ser un número entero entre 1 y 30.');
    out.dias = d;
  }
  if (b.unidades !== undefined) {
    if (!Array.isArray(b.unidades)) throw new HttpError(400, `unidades va como lista (${UNIDADES_FOTOS.join(', ')}).`);
    out.unidades = b.unidades.map((u) => {
      const x = UNIDADES_FOTOS.find((v) => norm(v) === norm(u));
      if (!x) throw new HttpError(400, `«${u}» no es una unidad (${UNIDADES_FOTOS.join(', ')}).`);
      return x;
    });
  }
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(CLAVE, JSON.stringify(out)).run();
  return estadoFotosResena(db);
}

// ¿La tarea de fotos y reseña está prendida para esta unidad? (la post-entrega de esa unidad deja de pedir la reseña)
export const vaFotosResena = (cfg: FotosResenaConfig, unidad: string | null | undefined) =>
  cfg.activo && cfg.owner_id != null && cfg.unidades.some((u) => norm(u) === norm(unidad));

export interface EntregaFotos { npdv: string; cliente: string; vendedor: string; recibido: string | null; unidad: string | null }

export async function tareaFotosResena(db: D1Database, ctx: Ctx, orderId: number, e: EntregaFotos, cfg?: FotosResenaConfig, today = new Date()) {
  cfg ??= await fotosResenaConfig(db);
  if (!vaFotosResena(cfg, e.unidad) || esInterno(e.cliente, e.vendedor)) return null;
  const recibido = e.recibido && /^\d{4}-\d{2}-\d{2}$/.test(e.recibido) ? e.recibido : today.toISOString().slice(0, 10);
  const recibidoMs = Date.parse(`${recibido}T12:00:00Z`);
  if (today.getTime() - recibidoMs > VENTANA_DIAS * DAY) return null;

  // Ya hay una abierta en el pedido (cargada a mano o de otra entrega del mismo pedido): no se duplica.
  const ya = await db.prepare(`SELECT a.id FROM activities a JOIN activity_links l ON l.activity_id = a.id AND l.record_id = ?
      WHERE a.type = 'task' AND a.archived = 0 AND a.status != 'COMPLETED' AND lower(a.subject) LIKE 'pedir fotos%' LIMIT 1`)
    .bind(orderId).first<{ id: number }>();
  if (ya) return getActivity(db, ya.id);

  const company = await empresaDelPedido(db, orderId);
  const key = company ? `empresa-${company.id}` : `cliente-${norm(e.cliente).toLowerCase() || orderId}`;
  // A las 9 de Buenos Aires (12 UTC) del día que toca; si ya pasó, para hoy.
  const due = new Date(Math.max(recibidoMs + cfg.dias * DAY, Date.parse(`${today.toISOString().slice(0, 10)}T12:00:00Z`)));

  // Mismo cliente, misma semana: se le suma el pedido a la que ya está.
  const open = await db.prepare(`SELECT id, meta FROM activities WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED'
    AND instr(external_id, ?) = 1 AND ABS(julianday(due_at) - julianday(?)) <= ? ORDER BY id DESC LIMIT 1`)
    .bind(`fotosresena:${key}:`, due.toISOString(), AGRUPA_DIAS).first<{ id: number; meta: string }>();
  if (open) {
    const meta = JSON.parse(open.meta || '{}') as { pdvs?: string[] };
    const pdvs = [...new Set([...(meta.pdvs ?? []), e.npdv])];
    if (pdvs.length !== (meta.pdvs ?? []).length) await updateActivity(db, ctx, open.id, { subject: asunto(company?.name ?? e.cliente, pdvs), meta: { ...meta, pdvs } });
    await linkActivity(db, open.id, [orderId]);
    return getActivity(db, open.id);
  }

  const pdvs = [e.npdv];
  return createActivity(db, ctx, {
    type: 'task', task_type: 'whatsapp', priority: 'medium', owner_id: cfg.owner_id!,
    subject: asunto(company?.name ?? e.cliente, pdvs),
    body: [
      `Recibió el pedido el ${recibido.split('-').reverse().join('/')}.`,
      '1. Escribile con los botones de la tarea (Darwin, WhatsApp o mail): ya traen el mensaje.',
      '2. Pedile fotos de los productos en uso y la reseña en Google.',
      '3. Si no contesta, pasá la tarea a «Stand by»: vuelve sola a los 7 días para reintentar.',
      '4. Cuando mande las fotos o deje la reseña, completala.',
    ].join('\n'),
    due_at: due.toISOString(),
    external_id: `fotosresena:${key}:${e.npdv}`,
    meta: { fotos_resena: true, pdvs, recibido },
    links: company ? [orderId, company.id] : [orderId],
  });
}

function asunto(cliente: string, pdvs: string[]) {
  return `Pedir fotos y reseña: ${cliente.trim() || 'cliente'} (PDV ${pdvs.join(', ')})`;
}
