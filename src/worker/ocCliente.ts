import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { adjunto, ARCHIVO_MAX, seVe, tipoArchivo } from './conversacion';
import { normArchivo } from './adjuntosAsignados';
import { numeroDeNombre } from './ocClienteRegla';

// La orden de compra del cliente (28/12/2026): el archivo que manda para confirmar la compra. Se adjunta en el pedido o en su
// vista previa, o se marca desde la conversación («Es la orden de compra»). No es la OC a proveedores (ordenescompra.ts):
// en pantalla se llama siempre «Orden de compra del cliente».
// La ve quien ve el pedido. La carga, le cambia el número o la quita quien puede cambiar ese pedido (la ruta lo controla).
// Un pedido puede tener varias. El archivo es una copia en R2: borrar el mensaje del que salió no la borra.

export const MAX_OC = 10;
export interface OcCliente { id: number; numero: string | null; nombre: string; mime: string; size: number; se_ve: boolean; url: string; adjunto_id: number | null; user_id: number | null; quien: string | null; at: string }
interface Fila { id: number; record_id: number; numero: string | null; nombre: string; mime: string; size: number; r2_key: string; adjunto_id: number | null; user_id: number | null; quien: string | null; created_at: string }

const aOc = (r: Fila): OcCliente => ({ id: r.id, numero: r.numero, nombre: r.nombre, mime: r.mime, size: r.size, se_ve: seVe(r.mime), url: `/api/oc-cliente/${r.id}/archivo`,
  adjunto_id: r.adjunto_id, user_id: r.user_id, quien: r.quien, at: r.created_at });

export async function ocsDelPedido(db: D1Database, recordId: number): Promise<OcCliente[]> {
  const { results } = await db.prepare(`SELECT o.*, u.name AS quien FROM oc_cliente o LEFT JOIN users u ON u.id = o.user_id
    WHERE o.record_id = ? AND o.archived_at IS NULL ORDER BY o.id`).bind(recordId).all<Fila>();
  return results.map(aOc);
}

export async function filaOc(db: D1Database, id: number): Promise<Fila> {
  const f = Number.isInteger(id) && id > 0 ? await db.prepare('SELECT o.*, NULL AS quien FROM oc_cliente o WHERE o.id = ? AND o.archived_at IS NULL').bind(id).first<Fila>() : null;
  if (!f) throw new HttpError(404, 'Esa orden de compra ya no está.');
  return f;
}

function limpiarNumero(v: unknown): string | null {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length > 40) throw new HttpError(400, 'El número de la orden de compra va hasta 40 caracteres.');
  if (/[<>]/.test(s)) throw new HttpError(400, 'El número de la orden de compra no puede llevar < ni >.');
  return s;
}

// Cómo se nombra en la historia del pedido y en los avisos.
const titulo = (o: { numero: string | null; nombre: string }) => (o.numero ? `N° ${o.numero}` : o.nombre);
const cambio = (db: D1Database, ctx: Ctx, recordId: number, antes: string | null, despues: string | null, at: string) =>
  db.prepare("INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source) VALUES (?, 'oc_cliente', ?, ?, ?, ?, ?)")
    .bind(recordId, antes, despues, at, ctx.user.id, ctx.source);

// Cargar una: un archivo, o uno de la conversación del pedido (`adjuntoId`). `reemplaza`: la que deja de valer.
export async function cargarOc(env: Env, ctx: Ctx, recordId: number, b: { archivo?: File; adjuntoId?: number; numero?: unknown; reemplaza?: number | null }) {
  const db = env.DB;
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const estan = await ocsDelPedido(db, recordId);
  const vieja = b.reemplaza ? estan.find((o) => o.id === b.reemplaza) : undefined;
  if (b.reemplaza && !vieja) throw new HttpError(404, 'La orden de compra a reemplazar ya no está en este pedido.');
  if (!vieja && estan.length >= MAX_OC) throw new HttpError(400, `Un pedido lleva hasta ${MAX_OC} órdenes de compra.`);
  let archivo = b.archivo;
  if (b.adjuntoId) {
    const origen = await db.prepare('SELECT m.interno FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id WHERE a.id = ? AND a.record_id = ?')
      .bind(b.adjuntoId, recordId).first<{ interno: number }>();
    if (!origen) throw new HttpError(404, 'Ese archivo no está en la conversación de este pedido.');
    // Marcarlo lo muestra a todos los que ven el pedido.
    if (origen.interno) throw new HttpError(400, 'Ese archivo es del chat interno. Para que lo vean todos, adjuntalo en el pedido.');
    const a = await adjunto(env, ctx, b.adjuntoId);
    archivo = new File([a.bytes instanceof Uint8Array ? a.bytes : await new Response(a.bytes).arrayBuffer()], a.nombre, { type: a.mime });
  }
  if (!archivo) throw new HttpError(400, 'Falta el archivo de la orden de compra.');
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  if (!bytes.length) throw new HttpError(400, 'El archivo está vacío.');
  if (bytes.length > ARCHIVO_MAX) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB).');
  const nombre = (archivo.name || 'orden de compra').replace(/[\r\n/\\]/g, ' ').trim().slice(0, 160) || 'orden de compra';
  // La misma dos veces (el doble clic, o la que ya se había subido a mano): queda la que está.
  if (!vieja && estan.some((o) => (b.adjuntoId && o.adjunto_id === b.adjuntoId) || (normArchivo(o.nombre) === normArchivo(nombre) && o.size === bytes.length))) {
    throw new HttpError(409, 'Ese archivo ya está cargado como orden de compra de este pedido.');
  }
  const mime = tipoArchivo(bytes, nombre);
  const numero = b.numero === undefined ? numeroDeNombre(nombre) : limpiarNumero(b.numero);
  const key = `pedidos/oc-cliente/${recordId}/${crypto.randomUUID()}`;
  await env.DOCUMENTOS.put(key, bytes, { httpMetadata: { contentType: mime } });
  const at = now();
  await db.batch([
    ...(vieja ? [db.prepare('UPDATE oc_cliente SET archived_at = ? WHERE id = ?').bind(at, vieja.id)] : []),
    db.prepare('INSERT INTO oc_cliente (record_id, numero, nombre, mime, size, r2_key, adjunto_id, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(recordId, numero, nombre, mime, bytes.length, key, b.adjuntoId ?? null, ctx.user.id, at),
    cambio(db, ctx, recordId, vieja ? titulo(vieja) : null, titulo({ numero, nombre }), at),
  ]);
  return ocsDelPedido(db, recordId);
}

export async function numerarOc(db: D1Database, f: Fila, numero: unknown) {
  await db.prepare('UPDATE oc_cliente SET numero = ? WHERE id = ?').bind(limpiarNumero(numero), f.id).run();
  return ocsDelPedido(db, f.record_id);
}

export async function quitarOc(db: D1Database, ctx: Ctx, f: Fila) {
  const at = now();
  await db.batch([db.prepare('UPDATE oc_cliente SET archived_at = ? WHERE id = ?').bind(at, f.id), cambio(db, ctx, f.record_id, titulo(f), null, at)]);
  return ocsDelPedido(db, f.record_id);
}

export async function servirOc(env: Env, f: Fila, descargar: boolean) {
  const obj = env.DOCUMENTOS ? await env.DOCUMENTOS.get(f.r2_key) : null;
  if (!obj) throw new HttpError(404, 'El archivo de la orden de compra no está.');
  const ver = seVe(f.mime) && !descargar;
  return new Response(obj.body, { headers: { 'content-type': ver ? f.mime : 'application/octet-stream', 'content-length': String(f.size),
    'content-disposition': `${ver ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.nombre)}`,
    'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}

// Los adjuntos de la conversación que son la orden de compra: los marcados y los que tienen el mismo nombre y tamaño que una
// cargada a mano (como la marca de bocetos y logos, adjuntosAsignados.ts).
export const adjuntosOc = (adjuntos: Array<{ id: number; nombre: string; size: number | null }>, ocs: Array<{ adjunto_id: number | null; nombre: string; size: number }>) =>
  adjuntos.filter((a) => ocs.some((o) => o.adjunto_id === a.id || (normArchivo(o.nombre) === normArchivo(a.nombre) && o.size === a.size))).map((a) => a.id);
