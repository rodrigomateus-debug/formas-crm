import { llevaLogo } from './sinLogo';
import { estadoArchivo } from './bocetoRegla';
import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { equipoInterno, restringido, visibleSql } from './alcance';
import { primaryCompanyId } from './associations';
import { subirArchivo } from './drive';
import { copiarLogoElegido } from './logos';
import { likeContiene } from './like';
import { Meta } from './meta';
import { visiblePipelineIds } from './pipelines';
import { sinTildes, tocarActividad } from './records';
import { claveNombre, esGenerico } from './talles';
import { marcasDeBocetos } from './marcasRegistros';

// Bocetos de producción (pedido de Rodrigo del 6/11/2026): por producto del pedido, PDF o imagen. A veces se hacen antes
// del pedido (en el negocio) y a veces después; primero puede ir una referencia rápida (una foto) y después el técnico con
// las medidas finales. El archivo vive en Drive (drive.ts); al aprobar uno en un pedido, el CRM lo adjunta a la subtarea
// del artículo en ClickUp (clickup.ts, adjuntarBoceto), donde trabaja producción.

export const TIPOS = ['referencia', 'tecnico'] as const;
export const ESTADOS = ['para_aprobar', 'aprobado'] as const;
// Todo boceto que se carga (subido, del Boceteador, de la conversación o usado de un negocio) arranca aprobado (Ro, 23/12/2026):
// lo que se sube ya está aprobado por el cliente. Si Producción ve que está mal, lo pasa a «para aprobar». Va escrito en cada
// INSERT: el valor por defecto de la columna sigue siendo el de antes. Sin aprobado_at, que es de cuando alguien lo aprueba a mano.
const AL_CARGAR = 'aprobado';
const MIMES = /^(application\/pdf|image\/(jpeg|png|webp|gif|heic))$/;
const MAX = 40 * 1024 * 1024;

export interface Boceto {
  id: number; record_id: number; producto: string | null; producto_nombre: string | null; tipo: string; estado: string; version: number;
  nombre: string; mime: string | null; size: number | null; drive_id: string; drive_link: string | null; origen_id: number | null;
  clickup_task: string | null; clickup_at: string | null; user_id: number | null; created_at: string;
  nota: string | null; tiene_datos: number;   // hecho con el Boceteador del Hub: se puede volver a abrir (boceteador.ts)
  cliente: string | null;       // espera, mandar, cambios, aprobado o vacío: qué pasa con el cliente (bocetosCliente.ts)
  cliente_dijo: string | null;  // lo último que pidió cambiar
}

const COLS = `b.id, b.record_id, b.producto, b.producto_nombre, b.tipo, b.estado, b.version, b.nombre, b.mime, b.size, b.drive_id, b.drive_link,
  b.origen_id, b.clickup_task, b.clickup_at, b.user_id, b.created_at, b.nota, b.datos_drive_id IS NOT NULL AS tiene_datos, b.cliente,
  (SELECT i.comentario FROM boceto_envio_items i WHERE i.boceto_id = b.id AND i.respuesta = 'cambios' ORDER BY i.respondido_at DESC LIMIT 1) AS cliente_dijo`;

export async function bocetosDe(db: D1Database, recordId: number) {
  const { results } = await db.prepare(`SELECT ${COLS} FROM bocetos b WHERE b.record_id = ? AND b.archived = 0 ORDER BY b.producto_nombre, b.version DESC, b.id DESC`)
    .bind(recordId).all<Boceto>();
  return results;
}

// En un pedido: los bocetos de los negocios de su empresa que todavía no se usaron en este pedido (los que se hicieron antes).
export async function bocetosDeNegocios(db: D1Database, orderId: number) {
  const company = await primaryCompanyId(db, orderId);
  if (!company) return [];
  const { results } = await db.prepare(`SELECT ${COLS}, r.name AS negocio FROM bocetos b JOIN records r ON r.id = b.record_id AND r.archived = 0
    WHERE r.object_type = 'deal' AND b.archived = 0
      AND b.record_id IN (SELECT from_id FROM associations WHERE to_id = ? AND from_type = 'deal')
      AND b.id NOT IN (SELECT origen_id FROM bocetos WHERE record_id = ? AND origen_id IS NOT NULL AND archived = 0)
    ORDER BY b.created_at DESC LIMIT 50`).bind(company, orderId).all<Boceto & { negocio: string }>();
  return results;
}

// Buscar un boceto sin saber de qué pedido es (23/12/2026): todas las palabras de `q` tienen que estar entre el cliente, el pedido
// o negocio, el PDV, el producto y el nombre del archivo, sin importar tildes ni mayúsculas. Solo los de registros que la
// persona ve, del más nuevo al más viejo. De cada uno va la última versión, como en «Usados antes» (24/12/2026); con `todas`, todas.
const CANDIDATOS = 500;
export async function buscarBocetos(db: D1Database, user: User, o: { q?: string; estado?: string; limite?: number; todas?: boolean }) {
  const palabras = [...new Set(sinTildes(String(o.q ?? '').slice(0, 200)).split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, 8);
  if (!palabras.length) throw new HttpError(400, 'Decí qué buscar: cliente, PDV, producto o nombre del archivo.');
  if (o.estado && !ESTADOS.includes(o.estado as (typeof ESTADOS)[number])) throw new HttpError(400, `Estado desconocido: ${o.estado}. Opciones: ${ESTADOS.join(', ')}.`);
  const limite = Math.min(Math.max(Math.trunc(Number(o.limite)) || 20, 1), 50);
  const pipelines = await visiblePipelineIds(new Meta(db), user);
  const where = ['b.archived = 0'], binds: unknown[] = [];
  if (o.estado) { where.push('b.estado = ?'); binds.push(o.estado); }
  if (restringido(user)) where.push(visibleSql('r', user));
  if (pipelines) { where.push("(r.object_type != 'deal' OR r.pipeline_id IS NULL OR r.pipeline_id IN (SELECT value FROM json_each(?)))"); binds.push(JSON.stringify(pipelines)); }
  // La base no saca las tildes: las letras que pueden llevarla van como «cualquiera» y abajo se compara exacto.
  const TEXTO = "(COALESCE(r.busqueda, r.name) || ' ' || COALESCE(e.busqueda, e.name, '') || ' ' || COALESCE(json_extract(r.props, '$.pdv_finnegans'), '') || ' ' || COALESCE(b.producto, '') || ' ' || COALESCE(b.producto_nombre, '') || ' ' || b.nombre)";
  for (const p of palabras) { where.push(`${TEXTO} LIKE ?`); binds.push(likeContiene(p.replace(/[aeiounc]/g, '_'))); }
  const { results } = await db.prepare(`SELECT b.id, b.nombre, b.producto_nombre AS producto, b.tipo, b.estado, b.cliente AS con_cliente, b.version, b.mime, b.size, b.created_at AS fecha,
      r.id AS de_id, r.object_type AS de_type, r.name AS de_nombre, json_extract(r.props, '$.pdv_finnegans') AS pdv, e.name AS cliente, ${TEXTO} AS texto, b.record_id, b.producto AS codigo,
      COALESCE(e.name, '') || ' ' || COALESCE(json_extract(e.props, '$.razon_social'), '') AS empresa, COALESCE(e.busqueda, '') AS empresa_busqueda
    FROM bocetos b CROSS JOIN records r ON r.id = b.record_id AND r.archived = 0
    LEFT JOIN records e ON e.id = (SELECT a.to_id FROM associations a WHERE a.from_id = r.id AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at LIMIT 1)
    WHERE ${where.join(' AND ')} ORDER BY b.id DESC LIMIT ${CANDIDATOS}`).bind(...binds)
    .all<{ id: number; nombre: string; producto: string | null; tipo: string; estado: string; con_cliente: string | null; version: number; mime: string | null; size: number | null; fecha: string;
      de_id: number; de_type: string; de_nombre: string; pdv: string | number | null; cliente: string | null; texto: string; record_id: number; codigo: string | null; empresa: string; empresa_busqueda: string }>();
  let son = results.filter((x) => { const t = sinTildes(x.texto); return palabras.every((p) => t.includes(p)); });
  // El texto de la empresa trae todas sus marcas: buscando una, van los de esa marca y no todos los de la empresa. Si no se reconoce ninguno, todos.
  const marcas = await marcasDeBocetos(db, son.map((x) => ({ ...x, producto: x.codigo, producto_nombre: x.producto })));
  if (marcas.size) {
    const suyos = son.filter((x) => { const t = sinTildes(`${x.texto.replace(x.empresa_busqueda, ' ')} ${x.empresa} ${(marcas.get(x.id) ?? []).map((m) => m.nombre).join(' ')}`); return palabras.every((p) => t.includes(p)); });
    if (suyos.length) son = suyos;
  }
  // Se compara contra todos los de esos registros, no solo los encontrados: una versión vieja puede coincidir y la última no.
  let anteriores = 0;
  if (!o.todas && son.length) {
    const { results: hermanos } = await db.prepare('SELECT id, record_id, producto, producto_nombre, nombre FROM bocetos WHERE archived = 0 AND record_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify([...new Set(son.map((x) => x.de_id))])).all<ParaVersion>();
    const ultimas = idsUltimaVersion(hermanos), antes = son.length;
    son = son.filter((x) => ultimas.has(x.id));
    anteriores = antes - son.length;
  }
  return {
    bocetos: son.slice(0, limite).map(({ texto: _, record_id: _r, codigo: _c, empresa: _e, empresa_busqueda: _b, de_id, de_type, de_nombre, pdv, ...b }) => ({ clave: `boceto:${b.id}`, ...b, marcas: (marcas.get(b.id) ?? []).map((m) => m.nombre), pdv: pdv == null ? null : String(pdv), de: { id: de_id, type: de_type, nombre: de_nombre } })),
    hay_mas: son.length > limite || results.length === CANDIDATOS, versiones_anteriores: anteriores,
  };
}

// Las versiones de un mismo boceto: las del mismo producto del mismo pedido o negocio. Un SKU genérico es de varios productos
// distintos: ahí decide además el nombre. Sin producto, el nombre del producto y, si tampoco tiene, el del archivo.
interface ParaVersion { id: number; record_id: number; producto: string | null; producto_nombre: string | null; nombre: string }
export const sinVersion = (archivo: string) => claveNombre(archivo.replace(/\.[a-z0-9]{1,5}$/i, '')).replace(/ (v|ver|version) ?\d+$/, '');
const claveVersion = (b: ParaVersion) => JSON.stringify([b.record_id, ...(b.producto ? [b.producto, esGenerico(b.producto) ? claveNombre(b.producto_nombre ?? '') : '']
  : b.producto_nombre ? ['', claveNombre(b.producto_nombre)] : ['', '', sinVersion(b.nombre)])]);
// Los ids de la última versión de cada uno (la que vale: la última cargada).
export function idsUltimaVersion(bocetos: ParaVersion[]) {
  const ultima = new Map<string, number>();
  for (const b of bocetos) { const k = claveVersion(b); ultima.set(k, Math.max(b.id, ultima.get(k) ?? 0)); }
  return new Set(ultima.values());
}

async function siguienteVersion(db: D1Database, recordId: number, producto: string | null) {
  const r = await db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS v FROM bocetos WHERE record_id = ? AND COALESCE(producto, \'\') = ? AND archived = 0')
    .bind(recordId, producto ?? '').first<{ v: number }>();
  return r?.v ?? 1;
}

// Una versión nueva de un producto que ya se le mandó al cliente para aprobar: lo que aprobó (o corrigió) fue la anterior, así que
// esta queda para mandársela. Aprobarla a mano la da por buena.
const alCliente = (db: D1Database, recordId: number, id: number) => db.prepare(`UPDATE bocetos SET cliente = 'mandar' WHERE id = ?1 AND estado = 'aprobado' AND cliente IS NULL
  AND (SELECT a.cliente FROM bocetos a WHERE a.record_id = ?2 AND a.id < ?1 AND a.archived = 0 AND a.producto IS bocetos.producto
    AND (a.producto IS NOT NULL OR a.producto_nombre IS bocetos.producto_nombre) ORDER BY a.id DESC LIMIT 1) IS NOT NULL`).bind(id, recordId).run();

// Carpeta en Drive: <empresa>/<PDV 31277 | Negocio …>.
async function rutaDrive(db: D1Database, rec: { id: number; object_type: string; name: string; props: string }) {
  const company = await primaryCompanyId(db, rec.id);
  const emp = company ? await db.prepare('SELECT name FROM records WHERE id = ?').bind(company).first<{ name: string }>() : null;
  const p = JSON.parse(rec.props) as Record<string, unknown>;
  const donde = rec.object_type === 'order' ? (p.pdv_finnegans ? `PDV ${p.pdv_finnegans}` : rec.name) : `Negocio ${rec.name}`;
  return [emp?.name ?? 'Sin empresa', donde];
}

export async function subirBoceto(env: Env, ctx: Ctx, rec: { id: number; object_type: string; name: string; props: string }, archivo: File,
  datos: { producto?: string | null; producto_nombre?: string | null; tipo?: string; editable?: File | null; nota?: string | null; origen_id?: number | null }) {
  if (!['order', 'deal'].includes(rec.object_type)) throw new HttpError(400, 'Los bocetos van en pedidos o negocios.');
  const mime = archivo.type || (/\.pdf$/i.test(archivo.name) ? 'application/pdf' : '');
  if (!MIMES.test(mime)) throw new HttpError(400, 'El boceto tiene que ser un PDF o una imagen (JPG, PNG, WebP).');
  if (archivo.size > MAX) throw new HttpError(400, 'El archivo es muy grande (máximo 40 MB).');
  if (datos.editable) {
    if (datos.editable.size > MAX) throw new HttpError(400, 'Las imágenes del boceto son muy grandes (máximo 40 MB).');
    try { JSON.parse(await datos.editable.text()); } catch { throw new HttpError(400, 'Los datos del boceto no se pueden leer.'); }
  }
  const tipo = TIPOS.includes(datos.tipo as (typeof TIPOS)[number]) ? datos.tipo! : (mime === 'application/pdf' ? 'tecnico' : 'referencia');
  const producto = datos.producto?.trim() || null;
  const db = env.DB;
  const version = await siguienteVersion(db, rec.id, producto);
  const ruta = await rutaDrive(db, rec);
  const f = await subirArchivo(env, ruta, archivo.name || `boceto.${mime === 'application/pdf' ? 'pdf' : 'jpg'}`, mime, await archivo.arrayBuffer());
  // Los datos para volver a abrirlo, al lado del PDF y con el mismo nombre.
  const editable = datos.editable ? await subirArchivo(env, ruta, `${archivo.name.replace(/\.pdf$/i, '')}.json`, 'application/json', await datos.editable.arrayBuffer()) : null;
  const row = await db.prepare(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id, drive_link, user_id, datos_drive_id, nota, origen_id)
    VALUES (?, ?, ?, ?, '${AL_CARGAR}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(rec.id, producto, datos.producto_nombre?.trim() || producto, tipo, version, archivo.name || 'boceto',
    mime, archivo.size, f.id, f.link, ctx.user.id, editable?.id ?? null, datos.nota?.trim().slice(0, 500) || null, datos.origen_id ?? null).first<{ id: number }>();
  await alCliente(db, rec.id, row!.id);
  await llevaLogo(db, rec.id, producto, datos.producto_nombre);   // si iba sin logo, ya no
  await tocarActividad(db, rec.id).run();   // subir un boceto cuenta como actividad
  return (await db.prepare(`SELECT ${COLS} FROM bocetos b WHERE b.id = ?`).bind(row!.id).first<Boceto>())!;
}

// Un adjunto de la conversación que apunta a Drive (un logo o boceto de antes, usadosAntes.ts) como boceto de un producto: el
// mismo archivo, sin copiarlo. Si el original no está aprobado (para aprobar, o esperando al cliente), usarlo en otro producto no lo
// aprueba: va con su estado. Uno del mismo pedido lleva siempre lo del cliente, como en copiarBoceto.
export async function bocetoDesdeAdjunto(db: D1Database, ctx: Ctx, rec: { id: number; object_type: string },
  datos: { adjunto_id?: unknown; producto?: string | null; producto_nombre?: string | null; tipo?: string }) {
  if (!['order', 'deal'].includes(rec.object_type)) throw new HttpError(400, 'Los bocetos van en pedidos o negocios.');
  // El del chat interno, solo quien lo ve.
  const a = await db.prepare(`SELECT a.nombre, a.mime, a.size, a.drive_id, a.origen FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id AND m.borrado_at IS NULL AND (m.interno = 0 OR ?)
    WHERE a.id = ? AND a.record_id = ? AND a.drive_id IS NOT NULL`).bind(equipoInterno(ctx.user) ? 1 : 0, Number(datos.adjunto_id) || 0, rec.id)
    .first<{ nombre: string; mime: string; size: number; drive_id: string; origen: string | null }>();
  if (!a) throw new HttpError(404, 'Ese archivo no está en la conversación.');
  if (!MIMES.test(a.mime)) throw new HttpError(400, 'El boceto tiene que ser un PDF o una imagen (JPG, PNG, WebP).');
  const tipo = TIPOS.includes(datos.tipo as (typeof TIPOS)[number]) ? datos.tipo! : (a.mime === 'application/pdf' ? 'tecnico' : 'referencia');
  const producto = datos.producto?.trim() || null;
  const deBoceto = a.origen?.match(/^boceto:(\d+)$/)?.[1];
  const original = deBoceto ? await db.prepare('SELECT record_id, estado, cliente FROM bocetos WHERE id = ?').bind(Number(deBoceto)).first<{ record_id: number; estado: string; cliente: string | null }>() : null;
  const sinAprobar = !!original && estadoArchivo(original) !== 'aprobado';
  const row = await db.prepare(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id, drive_link, origen_id, user_id, datos_drive_id, cliente)
    VALUES (?1, ?2, ?3, ?4, ?13, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, (SELECT datos_drive_id FROM bocetos WHERE id = ?11), ?14) RETURNING id`).bind(rec.id, producto, datos.producto_nombre?.trim() || producto, tipo, await siguienteVersion(db, rec.id, producto),
    a.nombre, a.mime, a.size, a.drive_id, `https://drive.google.com/file/d/${a.drive_id}/view`, deBoceto ? Number(deBoceto) : null, ctx.user.id,
    sinAprobar ? original!.estado : AL_CARGAR, sinAprobar || original?.record_id === rec.id ? original!.cliente : null).first<{ id: number }>();
  await alCliente(db, rec.id, row!.id);
  await llevaLogo(db, rec.id, producto, datos.producto_nombre);   // si iba sin logo, ya no
  await tocarActividad(db, rec.id).run();
  return bocetoPorId(db, row!.id);
}

export async function bocetoPorId(db: D1Database, id: number) {
  const b = await db.prepare(`SELECT ${COLS}, b.archived FROM bocetos b WHERE b.id = ?`).bind(id).first<Boceto & { archived: number }>();
  if (!b || b.archived) throw new HttpError(404, 'No existe el boceto.');
  return b;
}

// El archivo de Drive con los datos para volver a abrirlo en el Boceteador (null: se subió hecho).
export async function datosDeBoceto(db: D1Database, id: number) {
  return (await db.prepare('SELECT datos_drive_id FROM bocetos WHERE id = ? AND archived = 0').bind(id).first<{ datos_drive_id: string | null }>())?.datos_drive_id ?? null;
}

// Cambiar estado (aprobado o no), tipo o producto. Aprobar uno en un pedido lo deja listo para ClickUp.
export async function actualizarBoceto(db: D1Database, id: number, cambios: { estado?: string; tipo?: string; producto?: string | null; producto_nombre?: string | null }, userId: number | null = null) {
  const b = await bocetoPorId(db, id);
  if (cambios.estado !== undefined && !ESTADOS.includes(cambios.estado as (typeof ESTADOS)[number])) throw new HttpError(400, `Estado desconocido: ${cambios.estado}.`);
  if (cambios.tipo !== undefined && !TIPOS.includes(cambios.tipo as (typeof TIPOS)[number])) throw new HttpError(400, `Tipo desconocido: ${cambios.tipo}.`);
  const producto = cambios.producto === undefined ? b.producto : cambios.producto?.trim() || null;
  const otroProducto = producto !== b.producto;
  await db.prepare(`UPDATE bocetos SET estado = ?, tipo = ?, producto = ?, producto_nombre = ?, version = ?,
      clickup_task = CASE WHEN ? THEN NULL ELSE clickup_task END, clickup_at = CASE WHEN ? THEN NULL ELSE clickup_at END WHERE id = ?`)
    .bind(cambios.estado ?? b.estado, cambios.tipo ?? b.tipo, producto,
      cambios.producto_nombre === undefined ? (otroProducto ? producto : b.producto_nombre) : cambios.producto_nombre?.trim() || producto,
      otroProducto ? await siguienteVersion(db, b.record_id, producto) : b.version, otroProducto ? 1 : 0, otroProducto ? 1 : 0, id).run();
  if (otroProducto) await llevaLogo(db, b.record_id, producto, cambios.producto_nombre);
  // Aprobarlo a mano (alguien ya sabe que está bien) cierra lo que se esperaba del cliente.
  if (cambios.estado === 'aprobado' && b.cliente && b.cliente !== 'aprobado') await aprobarDelCliente(db, b, userId);
  // Quién lo aprobó y cuándo (la conversación del pedido lo muestra); al volverlo a «para aprobar», se borra, y deja de
  // ser el elegido para el mail al impresor (mailImpresor.ts): está mal, va el que se cargue después.
  if (cambios.estado && (cambios.estado !== b.estado || (cambios.estado === 'aprobado' && estadoArchivo(b) !== 'aprobado'))) {
    await db.prepare(`UPDATE bocetos SET aprobado_at = ?, aprobado_por = ? WHERE id = ?`)
      .bind(cambios.estado === 'aprobado' ? new Date().toISOString() : null, cambios.estado === 'aprobado' ? userId : null, id).run();
    // Todos los de ese producto: si no, volvería a ir uno más viejo que se había elegido antes.
    if (cambios.estado !== 'aprobado') await db.prepare('UPDATE bocetos SET elegido_at = NULL WHERE record_id = ? AND (id = ? OR producto IS ?) AND elegido_at IS NOT NULL').bind(b.record_id, id, producto).run();
  }
  return bocetoPorId(db, id);
}

// El mismo archivo mandado al cliente puede estar en el negocio y en su pedido: lo que contesta vale para los dos.
const FAMILIA = `SELECT f.id FROM bocetos f WHERE f.id = ?1 OR (f.drive_id = ?2 AND f.archived = 0 AND f.cliente IS NOT NULL AND (f.origen_id = ?1 OR f.id = ?3))`;
export const familia = async (db: D1Database, b: Pick<Boceto, 'id' | 'drive_id' | 'origen_id'>) =>
  (await db.prepare(FAMILIA).bind(b.id, b.drive_id, b.origen_id ?? 0).all<{ id: number }>()).results.map((x) => x.id);
async function aprobarDelCliente(db: D1Database, b: Boceto, userId: number | null) {
  if (b.cliente !== 'espera') { await db.prepare('UPDATE bocetos SET cliente = NULL WHERE id = ?').bind(b.id).run(); return; }
  const ids = JSON.stringify(await familia(db, b));
  await db.batch([
    db.prepare("UPDATE boceto_envio_items SET respuesta = 'aprobado', respondido_at = ?, respondido_por = ? WHERE boceto_id IN (SELECT value FROM json_each(?)) AND respuesta IS NULL").bind(new Date().toISOString(), userId, ids),
    db.prepare("UPDATE bocetos SET cliente = 'aprobado' WHERE id IN (SELECT value FROM json_each(?)) AND cliente = 'espera'").bind(ids),
  ]);
}

// Otro boceto con el mismo archivo de Drive, atado a un producto de un pedido (no se copia el archivo). Arranca aprobado, como
// todos; en el mismo pedido (mailImpresor.ts) conserva el suyo: si está mal para un producto, no se aprueba al usarlo en otro. Lo del cliente va
// con él: si se le mandó desde el negocio y no contestó, en el pedido también se lo espera.
export async function copiarBoceto(db: D1Database, ctx: Ctx, b: Boceto, orderId: number, producto: string | null, productoNombre: string | null, estado: string = AL_CARGAR) {
  const version = await siguienteVersion(db, orderId, producto);
  const row = await db.prepare(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id, drive_link, origen_id, user_id, datos_drive_id, cliente)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, (SELECT datos_drive_id FROM bocetos WHERE id = ?12), ?14) RETURNING id`).bind(orderId, producto, productoNombre || producto || b.producto_nombre, b.tipo, b.cliente === 'cambios' ? b.estado : estado, version,
    b.nombre, b.mime, b.size, b.drive_id, b.drive_link, b.id, ctx.user.id, b.cliente).first<{ id: number }>();
  await alCliente(db, orderId, row!.id);
  await llevaLogo(db, orderId, producto, productoNombre);
  await tocarActividad(db, orderId).run();
  return bocetoPorId(db, row!.id);
}

// Un boceto hecho en el negocio, usado en el pedido: queda en el pedido (mismo archivo de Drive) atado a uno de sus productos.
export async function usarEnPedido(db: D1Database, ctx: Ctx, id: number, orderId: number, producto: string | null, productoNombre: string | null) {
  const b = await bocetoPorId(db, id);
  const ped = await db.prepare("SELECT id FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(orderId).first();
  if (!ped) throw new HttpError(404, 'No existe el pedido.');
  const nuevo = await copiarBoceto(db, ctx, b, orderId, producto, productoNombre);
  await copiarLogoElegido(db, b.record_id, b.producto ?? b.producto_nombre, orderId, producto);
  return nuevo;
}

export async function quitarBoceto(db: D1Database, id: number) {
  await bocetoPorId(db, id);
  await db.prepare('UPDATE bocetos SET archived = 1 WHERE id = ?').bind(id).run();
}
