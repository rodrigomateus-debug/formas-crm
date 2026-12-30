import type { Ctx } from './env';
import { now } from './env';
import { conHistorialSql, equipoInterno } from './alcance';
import { textoPlano } from './conversacion';
import { primeros } from './itemsEntrega';
import { pdvsParaAvisos, type ProductoPdv } from './pdvMail';

// La campanita de arriba (pedido de Rodrigo del 13/11/2026): lo que le pasó a cada uno en el CRM, lo último primero, con
// leído / no leído. Son los mismos avisos que salen por mail (avisos.ts: menciones, tareas y registros asignados, faltantes
// de entrega) más las respuestas a tus mensajes. Leer la conversación marca leídas sus menciones (conversacion.ts).

export interface Notificacion {
  comentario_id?: number | null;   // el comentario de una tarea (tareas.ts)
  id: number; kind: string; record_id: number | null; object_type: string | null; name: string | null; activity_id: number | null;
  subject: string | null; mensaje_id: number | null; texto: string | null; by_user: number | null; created_at: string; leido_at: string | null;
  encargo_id?: number | null; encargo_destino?: string | null; encargo_fecha?: string | null;   // un encargo de Recorridos (recorridos.ts)
  idea_id?: number | null;   // una idea del buzón (ideas.ts)
  document_id?: number | null;   // un documento que abrió un cliente (documentosDerivar.ts)
  nc_id?: number | null;   // una no conformidad (ncAvisos.ts)
  pdv?: { npdv: string | null; productos: ProductoPdv[]; mas: number };   // con `productos`: qué lleva el pedido, como en el mail
  muestra_id?: number | null;   // una muestra que hay que pedir de vuelta (muestras.ts, avisarVueltas)
}

// Lo que se puede mostrar: de registros que todavía existen y que la persona ve; las menciones y respuestas de mensajes
// borrados, no.
const FILTRO = (user: Ctx['user']) => `v.user_id = ?1 AND (v.record_id IS NULL OR (r.id IS NOT NULL AND r.archived = 0 AND ${conHistorialSql('r', user)}))
  AND NOT (v.kind IN ('mencion', 'respuesta') AND (m.id IS NULL OR m.borrado_at IS NOT NULL))${equipoInterno(user) ? '' : `
  AND COALESCE(m.interno, 0) = 0`}
  AND NOT (v.kind IN ('tarea', 'tarea_mencion', 'tarea_comentario') AND (a.id IS NULL OR a.archived = 1))
  AND NOT (v.kind IN ('tarea_mencion', 'tarea_comentario') AND (tc.id IS NULL OR tc.borrado_at IS NOT NULL)) AND NOT (v.kind = 'encargo' AND e.id IS NULL)
  AND NOT (v.idea_id IS NOT NULL AND (i.id IS NULL OR i.borrada_at IS NOT NULL))
  AND NOT (v.nc_id IS NOT NULL AND (nc.id IS NULL OR nc.deleted_at IS NOT NULL))
  AND NOT (v.muestra_id IS NOT NULL AND (mu.id IS NULL OR mu.anulada = 1))`;
const JOINS = `FROM avisos v LEFT JOIN records r ON r.id = v.record_id LEFT JOIN mensajes m ON m.id = v.mensaje_id LEFT JOIN activities a ON a.id = v.activity_id
  LEFT JOIN encargos e ON e.id = v.encargo_id LEFT JOIN tarea_comentarios tc ON tc.id = v.comentario_id
  LEFT JOIN ideas i ON i.id = v.idea_id LEFT JOIN no_conformidades nc ON nc.id = v.nc_id LEFT JOIN muestras mu ON mu.id = v.muestra_id`;

// Hasta 200 caracteres, con «…» si se cortó (15/12/2026: antes se cortaba sin aviso).
const recortar = (t: string) => (t.length > 200 ? `${t.slice(0, 199).trimEnd()}…` : t);

export async function notificaciones(db: D1Database, ctx: Ctx, opts: { limite?: number; noLeidas?: boolean; productos?: boolean } = {}) {
  const lim = Math.min(Math.max(opts.limite ?? 30, 1), 100);
  const [lista, cuenta] = await db.batch([
    db.prepare(`SELECT v.id, v.kind, v.record_id, r.object_type, r.name, v.activity_id, a.subject, v.mensaje_id, COALESCE(m.body, tc.body, v.detalle) AS texto, v.by_user, v.created_at, v.leido_at,
        v.encargo_id, e.destino AS encargo_destino, e.fecha AS encargo_fecha, v.idea_id, v.document_id, v.nc_id, v.muestra_id, v.comentario_id
      ${JOINS} WHERE ${FILTRO(ctx.user)} ${opts.noLeidas ? 'AND v.leido_at IS NULL' : ''} ORDER BY v.id DESC LIMIT ?2`).bind(ctx.user.id, lim),
    db.prepare(`SELECT COUNT(*) AS n ${JOINS} WHERE ${FILTRO(ctx.user)} AND v.leido_at IS NULL`).bind(ctx.user.id),
  ]);
  const items: Notificacion[] = (lista.results as Notificacion[]).map((n) => ({ ...n, texto: n.texto != null ? recortar(textoPlano(n.texto)) || '📎 Adjunto' : null }));
  // Qué lleva el PDV de cada aviso de un pedido (para el conector: en la pantalla el aviso es corto y un clic abre el pedido). La
  // lista ya trae solo pedidos que la persona ve.
  if (opts.productos) {
    const pdvs = await pdvsParaAvisos(db, items.filter((n) => n.object_type === 'order').map((n) => n.record_id));
    for (const n of items) { const p = pdvs.get(n.record_id ?? -1); if (p) { const { ver, mas } = primeros(p.productos); n.pdv = { npdv: p.npdv, productos: ver, mas }; } }
  }
  return { no_leidas: (cuenta.results[0] as { n: number }).n, items };
}

// Marcar leídas (las de la lista o, sin lista, todas) o volver a dejarlas sin leer. Solo las propias.
export async function marcarNotificaciones(db: D1Database, ctx: Ctx, ids: unknown, leidas: boolean) {
  const lista = Array.isArray(ids) ? ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500) : null;
  if (lista && !lista.length) return { ok: true };
  await db.prepare(`UPDATE avisos SET leido_at = ? WHERE user_id = ? ${lista ? 'AND id IN (SELECT value FROM json_each(?))' : 'AND leido_at IS NULL'}`)
    .bind(...[leidas ? now() : null, ctx.user.id, ...(lista ? [JSON.stringify(lista)] : [])]).run();
  return { ok: true };
}
