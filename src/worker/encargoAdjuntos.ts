import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { atiende, esVentas } from './alcance';
import { avisarEncargo, hoyBsAs, puedeEditarCronograma, sumarDias } from './cronograma';
import { ARCHIVO_MAX, MIMES_IMAGEN, seVe, tipoArchivo } from './conversacion';

// Fotos y archivos de un encargo de Recorridos (idea de Lara en el Buzón de ideas, 17/12/2026): una foto de lo que hay que
// retirar, el PDF de la OC, el plano de cómo llegar. Se agregan con «Agregar», pegando (Ctrl+V) o arrastrando, y se ven en
// el encargo, en el Cronograma (miniaturas en la tarjeta), en la app del chofer y en el conector.
// El archivo va a R2 (DOCUMENTOS, recorridos/encargos/<encargo>/…); la tabla encargo_adjuntos (migración 0160) dice de qué
// encargo es. Permisos: los mismos del encargo (recorridos.ts). Lo agrega o lo saca quien puede cambiar el encargo (quien
// lo pidió mientras no esté hecho, Logística siempre); lo ve quien ve el encargo (Ventas, lo suyo y lo de quien atiende).

export const MAX_ADJUNTOS = 10;

export interface AdjuntoEnc {
  id: number; nombre: string; mime: string; size: number; ancho: number | null; alto: number | null;
  imagen: boolean;   // se muestra como miniatura (JPG, PNG, WebP, GIF)
  url: string;       // para abrirlo en el Hub (con la sesión); el chofer usa /hooks/chofer/api/encargos/adjuntos/:id
  quien: string | null; at: string;
}
interface FilaAdj { id: number; encargo_id: number; r2_key: string; nombre: string; mime: string; size: number; ancho: number | null; alto: number | null; user_id: number | null; quien: string | null; at: string }
interface EncMin { id: number; user_id: number | null; estado: string; origen: string; fecha: string }

const aAdjunto = (r: FilaAdj): AdjuntoEnc => ({
  id: r.id, nombre: r.nombre, mime: r.mime, size: r.size, ancho: r.ancho, alto: r.alto, imagen: MIMES_IMAGEN.includes(r.mime),
  url: `/api/recorridos/encargos/adjuntos/${r.id}`, quien: r.quien, at: r.at,
});

// Los adjuntos de varios encargos de una vez (para las listas, el cronograma y la ruta del día).
export async function adjuntosDe(db: D1Database, ids: number[]): Promise<Map<number, AdjuntoEnc[]>> {
  const m = new Map<number, AdjuntoEnc[]>();
  const l = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
  if (!l.length) return m;
  const { results } = await db.prepare(`SELECT a.*, u.name AS quien FROM encargo_adjuntos a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.encargo_id IN (SELECT value FROM json_each(?)) ORDER BY a.id`).bind(JSON.stringify(l)).all<FilaAdj>()
    // Antes de la migración 0160 (o si la tabla no está), sin adjuntos: que no se caigan las listas.
    .catch(() => ({ results: [] as FilaAdj[] }));
  for (const r of results) m.set(r.encargo_id, [...(m.get(r.encargo_id) ?? []), aAdjunto(r)]);
  return m;
}
// Les pone `adjuntos` a los que tienen (los demás quedan sin el campo).
export async function conAdjuntos<T extends { id: number; adjuntos?: AdjuntoEnc[] }>(db: D1Database, encs: T[]): Promise<T[]> {
  const m = await adjuntosDe(db, encs.map((e) => e.id));
  for (const e of encs) { const a = m.get(e.id); if (a) e.adjuntos = a; }
  return encs;
}

async function encargo(db: D1Database, id: number) {
  const e = Number.isInteger(id) && id > 0 ? await db.prepare('SELECT id, user_id, estado, origen, fecha FROM encargos WHERE id = ?').bind(id).first<EncMin>() : null;
  if (!e) throw new HttpError(404, 'Ese encargo ya no está.');
  return e;
}
const susEncargos = (user: User, e: { user_id: number | null }) => e.user_id != null && (e.user_id === user.id || atiende(user).includes(e.user_id));
// Ver: el propio o, fuera del perfil Ventas, cualquiera (lo mismo que GET /recorridos/encargos/:id).
function exigirVer(user: User, e: EncMin) {
  if (esVentas(user) && !susEncargos(user, e)) throw new HttpError(403, 'Es un encargo de otra persona.');
}
// Cambiar: lo mismo que editar el encargo (recorridos.ts, editarEncargo).
function exigirCambiar(user: User, e: EncMin) {
  if (user.role === 'viewer') throw new HttpError(403, 'Con permiso «Solo mira» no se cambian encargos.');
  const org = puedeEditarCronograma(user);
  if (!susEncargos(user, e) && !org) throw new HttpError(403, 'Los archivos del encargo los cambia quien lo pidió o Logística.');
  if (e.origen !== 'hub') throw new HttpError(400, 'Es del historial de la planilla: no se cambia.');
  if (!org && e.estado === 'hecho') throw new HttpError(400, 'Ya está hecho: no se cambia.');
  if (!org && e.estado === 'cancelado') throw new HttpError(400, 'Está cancelado: para cambiarlo, volvelo a pendiente.');
}

const dim = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n < 20000 ? n : null; };

// Sumar un archivo a un encargo. Se mira el contenido (una imagen o un PDF tienen que serlo de verdad; lo demás va por la
// extensión), como en el chat de los pedidos.
export async function subirAdjuntoEncargo(env: Env, ctx: Ctx, encargoId: number, archivo: File, medidas: { ancho?: unknown; alto?: unknown } = {}) {
  const db = env.DB;
  const e = await encargo(db, encargoId);
  exigirCambiar(ctx.user, e);
  if (!env.DOCUMENTOS) throw new HttpError(503, 'Falta el almacenamiento de archivos (R2, binding DOCUMENTOS).');
  const n = await db.prepare('SELECT COUNT(*) AS n FROM encargo_adjuntos WHERE encargo_id = ?').bind(e.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_ADJUNTOS) throw new HttpError(400, `Un encargo lleva hasta ${MAX_ADJUNTOS} archivos. Sacá alguno para sumar otro.`);
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  if (!bytes.length) throw new HttpError(400, 'El archivo está vacío.');
  if (bytes.length > ARCHIVO_MAX) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB). Comprimilo o compartí el link de Drive.');
  const mime = tipoArchivo(bytes, archivo.name || '');
  const img = MIMES_IMAGEN.includes(mime);
  const nombre = (archivo.name || (img ? 'foto' : 'archivo')).replace(/[\r\n/\\]/g, ' ').trim().slice(0, 160) || 'archivo';
  const key = `recorridos/encargos/${e.id}/${crypto.randomUUID()}`;
  await env.DOCUMENTOS.put(key, bytes, { httpMetadata: { contentType: mime } });
  const r = await db.prepare(`INSERT INTO encargo_adjuntos (encargo_id, r2_key, nombre, mime, size, ancho, alto, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(e.id, key, nombre, mime, bytes.length, img ? dim(medidas.ancho) : null, img ? dim(medidas.alto) : null, ctx.user.id, now()).first<{ id: number }>();
  // Si lo sumó otra persona (Logística), se le avisa a quien lo pidió.
  if (!susEncargos(ctx.user, e)) await avisarEncargo(db, [e.user_id], e.id, `${ctx.user.name} sumó ${img ? 'una foto' : 'un archivo'} a tu encargo: ${nombre}.`, ctx.user.id);
  const adjuntos = (await adjuntosDe(db, [e.id])).get(e.id) ?? [];
  return { adjunto: adjuntos.find((a) => a.id === r!.id) ?? null, adjuntos };
}

async function fila(db: D1Database, id: number) {
  const a = Number.isInteger(id) && id > 0 ? await db.prepare('SELECT a.*, NULL AS quien FROM encargo_adjuntos a WHERE a.id = ?').bind(id).first<FilaAdj>() : null;
  if (!a) throw new HttpError(404, 'Ese archivo ya no está.');
  return a;
}

export async function quitarAdjuntoEncargo(env: Env, ctx: Ctx, id: number) {
  const db = env.DB;
  const a = await fila(db, id);
  exigirCambiar(ctx.user, await encargo(db, a.encargo_id));
  await db.prepare('DELETE FROM encargo_adjuntos WHERE id = ?').bind(a.id).run();
  if (env.DOCUMENTOS) await env.DOCUMENTOS.delete(a.r2_key).catch(() => undefined);
  return { ok: true, adjuntos: (await adjuntosDe(db, [a.encargo_id])).get(a.encargo_id) ?? [] };
}

// El archivo. Las imágenes y los PDF se abren en el navegador; lo demás (planillas, archivos de diseño, SVG) se descarga.
async function responder(env: Env, a: FilaAdj, descargar: boolean) {
  const obj = env.DOCUMENTOS ? await env.DOCUMENTOS.get(a.r2_key) : null;
  if (!obj) throw new HttpError(404, 'El archivo ya no está.');
  const enLinea = seVe(a.mime) && !descargar;
  const nombre = encodeURIComponent(a.nombre);
  return new Response(obj.body, {
    headers: {
      'content-type': a.mime, 'content-length': String(a.size), 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      'content-disposition': `${enLinea ? 'inline' : 'attachment'}; filename*=UTF-8''${nombre}`,
    },
  });
}
export async function servirAdjuntoEncargo(env: Env, user: User, id: number, descargar = false) {
  const a = await fila(env.DB, id);
  exigirVer(user, await encargo(env.DB, a.encargo_id));
  return responder(env, a, descargar);
}
// Desde la app del chofer: los de un encargo de su recorrido de hoy (el link del chofer solo sirve para el día; aceptamos
// también ayer y mañana por si el celular quedó abierto de un día al otro). Un encargo cancelado, no.
export async function servirAdjuntoChofer(env: Env, id: number) {
  const a = await fila(env.DB, id);
  const e = await encargo(env.DB, a.encargo_id);
  const hoy = hoyBsAs();
  if (e.estado === 'cancelado' || e.fecha < sumarDias(hoy, -1) || e.fecha > sumarDias(hoy, 1)) throw new HttpError(404, 'Ese archivo no es de tu recorrido de hoy.');
  return responder(env, a, false);
}

// Desde el conector (no manda formularios): el archivo en base64 (con o sin «data:…;base64,») o una url https pública.
const MAX_BAJAR = ARCHIVO_MAX;
export async function archivoDeJson(b: { base64?: unknown; url?: unknown; nombre?: unknown; tipo?: unknown }): Promise<File> {
  const nombre = String(b.nombre ?? '').trim();
  if (b.base64) {
    let tipo = String(b.tipo ?? '');
    const limpio = String(b.base64).replace(/^data:([^;]+);base64,/, (_m, t: string) => { tipo ||= t; return ''; }).replace(/\s/g, '');
    if (limpio.length > MAX_BAJAR * 1.37) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB).');
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = Uint8Array.from(atob(limpio), (ch) => ch.charCodeAt(0)); } catch { throw new HttpError(400, 'El base64 del archivo no es válido.'); }
    return new File([bytes], nombre || 'archivo', { type: tipo });
  }
  const url = String(b.url ?? '').trim();
  if (!/^https:\/\//i.test(url)) throw new HttpError(400, 'Mandá el archivo: base64 (con nombre, por ejemplo foto.jpg o planilla.xlsx) o una url https pública.');
  const res = await fetch(url, { redirect: 'follow' }).catch(() => null);
  if (!res?.ok) throw new HttpError(400, `No pude bajar el archivo (${res ? res.status : 'sin respuesta'}).`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BAJAR) throw new HttpError(413, 'El archivo es muy pesado (más de 20 MB).');
  const buf = await res.arrayBuffer();
  return new File([buf], nombre || decodeURIComponent(new URL(url).pathname.split('/').pop() || 'archivo'), { type: (res.headers.get('content-type') ?? '').split(';')[0] });
}
