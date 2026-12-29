import { esBeneficio } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { createActivity, getActivity, linkActivity, updateActivity } from './activities';
import { fotosResenaConfig, tareaFotosResena, vaFotosResena } from './fotosResena';

// Después de cada entrega: a los 3 días de que el cliente recibió el pedido, la vendedora le pregunta cómo le fue y, si
// le fue bien, le pide un referido (la misma regla que «PARA HACER URGENTE» del tablero de Formas Shop). El CRM le deja
// una tarea con eso. Un cliente con varios pedidos recibidos en la misma semana lleva una sola tarea.

export const POSTENTREGA_DIAS = 3;
export const VENTANA_DIAS = 10;   // entregas más viejas no crean tarea (así la primera lectura de ClickUp no llena la agenda)
const AGRUPA_DIAS = 6;
// Clientes internos o de prueba, y lo que carga la tienda con vendedor «STP» (muestras del equipo).
const INTERNO = /^(formas( publicitarias)?|soutex|cliente ?123)\b/i;

const DAY = 86_400_000;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export interface Entrega { npdv: string; cliente: string; vendedor: string; recibido: string | null; ownerId: number | null }

export const esInterno = (cliente: string, vendedor: string) => INTERNO.test(String(cliente ?? '').trim()) || /^stp$/i.test(String(vendedor ?? '').trim());

export async function empresaDelPedido(db: D1Database, orderId: number) {
  return db.prepare(`SELECT r.id, r.name FROM associations a JOIN records r ON r.id = CASE WHEN a.from_id = ?1 THEN a.to_id ELSE a.from_id END
    WHERE (a.from_id = ?1 AND a.to_type = 'company') OR (a.to_id = ?1 AND a.from_type = 'company') ORDER BY a.is_primary DESC LIMIT 1`)
    .bind(orderId).first<{ id: number; name: string }>().catch(() => null);
}

// Lo que sale cuando un pedido pasa a Entregado (produccionhub.ts y clickup.ts): la post-entrega de la vendedora y, en las
// unidades configuradas (Formas Shop), «Pedir fotos y reseña» para posventa (fotosResena.ts). Donde va esa, la post-entrega
// ya no pide la reseña.
export async function tareasAlEntregar(db: D1Database, ctx: Ctx, orderId: number, e: Entrega, today = new Date()) {
  const rec = await db.prepare("SELECT json_extract(props, '$.unidad_de_negocio') AS unidad, json_extract(props, '$.tipo_de_pedido') AS tipo FROM records WHERE id = ?").bind(orderId).first<{ unidad: string | null; tipo: string | null }>();
  if (esBeneficio(rec?.tipo)) return;   // a la gente de la casa no se le piden reseñas, fotos ni referidos
  const cfg = await fotosResenaConfig(db);
  const fotos = vaFotosResena(cfg, rec?.unidad);
  await tareaPostEntrega(db, ctx, orderId, e, today, { sinResena: fotos }).catch((err) => console.error('post-entrega', e.npdv, (err as Error).message));
  if (fotos) {
    await tareaFotosResena(db, ctx, orderId, { npdv: e.npdv, cliente: e.cliente, vendedor: e.vendedor, recibido: e.recibido, unidad: rec?.unidad ?? null }, cfg, today)
      .catch((err) => console.error('fotos y reseña', e.npdv, (err as Error).message));
  }
}

export async function tareaPostEntrega(db: D1Database, ctx: Ctx, orderId: number, e: Entrega, today = new Date(), opts: { sinResena?: boolean } = {}) {
  if (!e.ownerId || esInterno(e.cliente, e.vendedor)) return null;
  const recibido = e.recibido && /^\d{4}-\d{2}-\d{2}$/.test(e.recibido) ? e.recibido : today.toISOString().slice(0, 10);
  const recibidoMs = Date.parse(`${recibido}T12:00:00Z`);
  if (today.getTime() - recibidoMs > VENTANA_DIAS * DAY) return null;

  const company = await empresaDelPedido(db, orderId);
  const key = company ? `empresa-${company.id}` : `cliente-${norm(e.cliente) || orderId}`;
  // A las 9 de Buenos Aires (12 UTC) del tercer día; si ya pasó, para hoy.
  const due = new Date(Math.max(recibidoMs + POSTENTREGA_DIAS * DAY, Date.parse(`${today.toISOString().slice(0, 10)}T12:00:00Z`)));

  // Ya hay una tarea abierta de este cliente de la misma semana: se le suma el pedido.
  const open = await db.prepare(`SELECT id, subject, meta FROM activities WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED'
    AND instr(external_id, ?) = 1 AND ABS(julianday(due_at) - julianday(?)) <= ? ORDER BY id DESC LIMIT 1`)
    .bind(`postentrega:${key}:`, due.toISOString(), AGRUPA_DIAS).first<{ id: number; subject: string; meta: string }>();
  if (open) {
    const meta = JSON.parse(open.meta || '{}') as { pdvs?: string[] };
    const pdvs = [...new Set([...(meta.pdvs ?? []), e.npdv])];
    if (pdvs.length !== (meta.pdvs ?? []).length) {
      await updateActivity(db, ctx, open.id, { subject: asunto(company?.name ?? e.cliente, pdvs), meta: { ...meta, pdvs } });
    }
    await linkActivity(db, open.id, [orderId]);
    return getActivity(db, open.id);
  }

  const pdvs = [e.npdv];
  return createActivity(db, ctx, {
    type: 'task', task_type: 'whatsapp', priority: 'high', owner_id: e.ownerId,
    subject: asunto(company?.name ?? e.cliente, pdvs),
    body: [
      `Recibió el pedido el ${recibido.split('-').reverse().join('/')}.`,
      '1. Preguntale cómo le fue con el pedido.',
      '2. Si le fue bien, pedile un referido: alguien de otra empresa que pueda necesitar regalos o merchandising.',
      '3. Si algo salió mal, registralo y avisale a producción antes de seguir.',
      // En Formas Shop las fotos y la reseña las pide posventa (fotosResena.ts).
      ...(opts.sinResena ? [] : ['4. A los 10 días, pedile la reseña en Google.']),
    ].join('\n'),
    due_at: due.toISOString(),
    external_id: `postentrega:${key}:${e.npdv}`,
    meta: { postentrega: true, pdvs, recibido },
    links: company ? [orderId, company.id] : [orderId],
  });
}

function asunto(cliente: string, pdvs: string[]) {
  return `Post-entrega: ${cliente.trim() || 'cliente'} (PDV ${pdvs.join(', ')})`;
}
