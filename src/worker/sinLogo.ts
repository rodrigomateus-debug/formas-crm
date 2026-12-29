import { BENEFICIO } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { HttpError, now } from './env';
import { NOMBRE_RENGLON_SQL } from './genericos';
import { tocarActividad } from './records';
import { TIPO_SQL } from './servicios';
import { esGenerico, nombreSinTalle } from './talles';

// «Va sin logo» (Ro, 28/12/2026): un producto del pedido que se le entrega liso al cliente. Lo marca una persona (la comercial en
// el pedido, Producción en su pantalla, o desde Claude); que falte el logo no alcanza, porque eso es «todavía no se cargó». No
// lleva boceto ni logo, así que no cuenta como que le falten. «No lleva boceto» es otra cosa: puede llevar logo.
// Cuenta igual el impresor «SIN LOGO» de Producción, que se usaba antes para decir lo mismo.

const llano = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const json = (v: unknown) => JSON.stringify(v);

interface Marca { id: number; record_id: number; producto: string; producto_nombre: string }
// Un producto del pedido: un renglón de Finnegans, un artículo de Producción o los dos si están atados.
interface Producto { record_id: number; pos: number | null; tarea: string | null; kit: string | null; servicio: boolean; grupo: string | null; claves: string[]; nombres: string[]; marcas: number[]; impresor: boolean; casa?: boolean }

// Los pedidos de Beneficios al personal (beneficios.ts) que se dan por lisos: los que no tienen un costo de logo en la tienda ni se dijo
// que llevan logo.
const LISOS_DE_LA_CASA = `SELECT r.id FROM json_each(?1) j CROSS JOIN records r ON r.id = j.value WHERE json_extract(r.props, '$.tipo_de_pedido') = '${BENEFICIO}'
  AND NOT EXISTS (SELECT 1 FROM beneficio_pedido b WHERE b.record_id = r.id AND b.con_logo = 1)
  AND NOT EXISTS (SELECT 1 FROM stp_costos_logo s WHERE s.pedido = json_extract(r.props, '$.pedido_finnegans') AND (s.logo > 0 OR s.setup > 0))`;

async function leer(db: D1Database, recordIds: number[]) {
  const ids = json(recordIds);
  const [marcas, renglones, arts, bocetos, logos, casa] = await db.batch([
    db.prepare('SELECT id, record_id, producto, producto_nombre FROM producto_sin_logo WHERE record_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare(`SELECT li.record_id, li.position AS pos, li.clickup_task AS tarea, li.code, li.name, li.grupo_talle AS grupo, ${NOMBRE_RENGLON_SQL()} AS nombre, ${TIPO_SQL()} AS tipo
      FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id IN (SELECT value FROM json_each(?)) ORDER BY li.record_id, li.position`).bind(ids),
    db.prepare(`SELECT p.record_id, a.task_id AS tarea, a.codigo, a.nombre, a.grupo_talle AS grupo, a.kit_task AS kit, a.estado,
        COALESCE(a.impresor IN (SELECT option_id FROM produccion_opciones WHERE campo = 'impresor' AND UPPER(TRIM(nombre)) = 'SIN LOGO'), 0) AS impresor
      FROM produccion p JOIN produccion a ON a.pdv_task = p.task_id AND a.es_pdv = 0 WHERE p.es_pdv = 1 AND p.record_id IN (SELECT value FROM json_each(?))`).bind(ids),
    db.prepare('SELECT record_id, producto, producto_nombre FROM bocetos WHERE archived = 0 AND producto IS NOT NULL AND record_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare('SELECT record_id, producto, NULL AS producto_nombre FROM producto_logos WHERE record_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare(LISOS_DE_LA_CASA).bind(ids),
  ]);
  type R = { record_id: number; pos: number; tarea: string | null; code: string | null; name: string | null; grupo: string | null; nombre: string; tipo: string };
  type A = { record_id: number; tarea: string; codigo: string | null; nombre: string; grupo: string | null; kit: string | null; estado: string; impresor: number };
  const porTarea = new Map((arts.results as unknown as A[]).map((a) => [a.tarea, a]));
  const productos: Producto[] = [], atadas = new Set<string>();
  const limpios = (xs: Array<string | null | undefined>) => [...new Set(xs.filter((x): x is string => !!x))];
  const conSinTalle = (xs: Array<string | null | undefined>) => limpios(xs.flatMap((x) => (x ? [x, nombreSinTalle(x)] : [])));
  for (const r of renglones.results as unknown as R[]) {
    const a = r.tarea ? porTarea.get(r.tarea) : undefined;
    if (a) atadas.add(a.tarea);
    productos.push({ record_id: r.record_id, pos: r.pos, tarea: r.tarea, kit: a?.kit ?? null, servicio: r.tipo === 'servicio', grupo: r.grupo, impresor: !!a?.impresor, marcas: [],
      claves: limpios([r.code, r.code ? null : r.name, r.nombre, a?.codigo, a?.nombre]), nombres: conSinTalle([r.nombre, r.name, a?.nombre]) });
  }
  for (const a of porTarea.values()) {
    if (atadas.has(a.tarea) || /^(anulad|cancelad)/i.test(a.estado)) continue;
    productos.push({ record_id: a.record_id, pos: null, tarea: a.tarea, kit: a.kit, servicio: false, grupo: a.grupo, impresor: !!a.impresor, marcas: [],
      claves: limpios([a.codigo, a.nombre]), nombres: conSinTalle([a.nombre]) });
  }
  const delPedido = new Map<number, Producto[]>();
  for (const p of productos) { const l = delPedido.get(p.record_id); if (l) l.push(p); else delPedido.set(p.record_id, [p]); }
  for (const m of marcas.results as unknown as Marca[]) {
    for (const p of cualesSon(delPedido.get(m.record_id) ?? [], m.producto, m.producto_nombre)) p.marcas.push(m.id);
  }
  // Beneficios al personal: sus productos van sin logo, salvo el que ya tiene un boceto o un logo elegido.
  for (const { id } of casa.results as unknown as Array<{ id: number }>) for (const p of delPedido.get(id) ?? []) p.casa = !p.servicio;
  for (const b of [...bocetos.results, ...logos.results] as unknown as Marca[]) {
    for (const p of cualesSon(delPedido.get(b.record_id) ?? [], b.producto, b.producto_nombre)) p.casa = false;
  }
  // Con un boceto cargado, el impresor «SIN LOGO» no alcanza: taparía ese boceto.
  for (const b of bocetos.results as unknown as Marca[]) {
    for (const p of cualesSon(delPedido.get(b.record_id) ?? [], b.producto, b.producto_nombre)) p.impresor = false;
  }
  return delPedido;
}

// Los productos del pedido que nombra una clave: una prenda, con todos sus talles; si dos productos distintos la comparten (un SKU
// genérico), decide el nombre.
function cualesSon(ps: Producto[], producto: string, nombre: string | null | undefined): Producto[] {
  let van = ps.filter((p) => p.claves.includes(producto));
  if (!van.length) return [];
  const distintos = new Set(van.map((p) => p.grupo ?? p.nombres.map(llano)[0]));
  if (distintos.size > 1 && nombre) {
    const n = llano(nombre), exactos = van.filter((p) => p.nombres.some((x) => llano(x) === n));
    van = exactos.length ? exactos : van.filter((p) => p.nombres.some((x) => llano(x).startsWith(n)));
  } else if (distintos.size > 1 && esGenerico(producto)) return [];   // no se sabe de cuál es
  const grupos = new Set(van.map((p) => p.grupo).filter(Boolean));
  return ps.filter((p) => van.includes(p) || (p.grupo && grupos.has(p.grupo)));
}

// Las piezas de un kit van con el kit; y si todas sus piezas van sin logo, el kit también.
function resolver(ps: Producto[]): Set<Producto> {
  const va = new Set(ps.filter((p) => p.marcas.length || p.impresor || p.casa));
  for (const p of ps) if (p.kit && ps.some((k) => k.tarea === p.kit && va.has(k))) va.add(p);
  for (const k of ps) {
    const piezas = k.tarea ? ps.filter((p) => p.kit === k.tarea) : [];
    if (piezas.length && piezas.every((p) => va.has(p))) va.add(k);
  }
  return va;
}

export interface SinLogo { tareas: Set<string>; renglones: Set<string>; pedidos: Set<number> }
export const claveRenglon = (recordId: number, pos: number) => `${recordId}|${pos}`;
// Lo que va sin logo en esos pedidos: sus artículos de Producción (`tareas`), sus renglones de Finnegans (claveRenglon) y los
// `pedidos` donde todos los productos van así (sin contar los servicios).
export async function sinLogoDe(db: D1Database, recordIds: Iterable<number | null | undefined>): Promise<SinLogo> {
  const out: SinLogo = { tareas: new Set(), renglones: new Set(), pedidos: new Set() };
  const ids = [...new Set([...recordIds].filter((x): x is number => x != null))];
  if (!ids.length) return out;
  // Son pocos los pedidos con algo sin logo: primero cuáles, y se leen solo los productos de esos.
  const con = (await db.prepare(`SELECT record_id FROM producto_sin_logo WHERE record_id IN (SELECT value FROM json_each(?1))
      UNION ${LISOS_DE_LA_CASA}
      UNION SELECT p.record_id FROM json_each(?1) j CROSS JOIN produccion p ON p.record_id = j.value AND p.es_pdv = 1 CROSS JOIN produccion a ON a.pdv_task = p.task_id AND a.es_pdv = 0
        WHERE a.impresor IN (SELECT option_id FROM produccion_opciones WHERE campo = 'impresor' AND UPPER(TRIM(nombre)) = 'SIN LOGO')`).bind(json(ids)).all<{ record_id: number }>()).results.map((r) => r.record_id);
  if (!con.length) return out;
  for (const [id, ps] of await leer(db, con)) {
    const va = resolver(ps);
    for (const p of va) { if (p.tarea) out.tareas.add(p.tarea); if (p.pos != null) out.renglones.add(claveRenglon(id, p.pos)); }
    const cuentan = ps.filter((p) => !p.servicio && !p.kit);
    if (cuentan.length && cuentan.every((p) => va.has(p))) out.pedidos.add(id);
  }
  return out;
}

// ---------- Marcar ----------

// Las marcas que alcanzan a ese producto (también las puestas en otro talle o en sus piezas).
const suyas = (ps: Producto[], cuales: Producto[]) => {
  const tareas = new Set(cuales.map((p) => p.tarea).filter(Boolean));
  return [...new Set([...cuales, ...ps.filter((p) => p.kit && tareas.has(p.kit))].flatMap((p) => p.marcas))];
};

// Se le eligió un logo o se le cargó un boceto: ya no va liso.
export async function llevaLogo(db: D1Database, recordId: number, producto: string | null, nombre?: string | null) {
  if (!producto || !await db.prepare('SELECT 1 FROM producto_sin_logo WHERE record_id = ? LIMIT 1').bind(recordId).first()) return;
  const ps = (await leer(db, [recordId])).get(recordId) ?? [];
  const ids = suyas(ps, cualesSon(ps, producto, nombre));
  if (ids.length) await db.prepare('DELETE FROM producto_sin_logo WHERE id IN (SELECT value FROM json_each(?))').bind(json(ids)).run();
}

export async function marcarSinLogo(db: D1Database, ctx: Ctx, rec: { id: number; object_type: string }, b: { producto?: unknown; producto_nombre?: unknown; sin_logo?: unknown }) {
  if (rec.object_type !== 'order') throw new HttpError(400, '«Va sin logo» se marca en los productos de un pedido.');
  if (typeof b.sin_logo !== 'boolean') throw new HttpError(400, 'Falta `sin_logo`: true si se entrega liso, false si lleva logo.');
  const producto = String(b.producto ?? '').trim(), nombre = String(b.producto_nombre ?? '').trim();
  if (!producto) throw new HttpError(400, 'Falta el producto.');
  const ps = (await leer(db, [rec.id])).get(rec.id) ?? [], cuales = cualesSon(ps, producto, nombre);
  if (!cuales.length) {
    throw new HttpError(ps.some((p) => p.claves.includes(producto)) ? 400 : 404, ps.some((p) => p.claves.includes(producto))
      ? 'Ese código lo comparten varios productos del pedido: decí también el nombre (`producto_nombre`).' : 'Ese producto no está en el pedido.');
  }
  if (cuales.every((p) => p.servicio)) throw new HttpError(400, 'Es un servicio, no un producto: no lleva logo.');
  if (b.sin_logo) {
    const bocetos = (await db.prepare('SELECT producto, producto_nombre FROM bocetos WHERE record_id = ? AND archived = 0 AND producto IS NOT NULL').bind(rec.id).all<{ producto: string; producto_nombre: string | null }>()).results;
    if (bocetos.some((x) => cualesSon(ps, x.producto, x.producto_nombre).some((p) => cuales.includes(p)))) {
      throw new HttpError(409, 'Ese producto ya tiene un boceto cargado. Si va sin logo, quitá primero el boceto del pedido.');
    }
    // El logo elegido se suelta, salvo que su código sea también el de otro producto: ese lo sigue usando.
    const claves = [...new Set(cuales.flatMap((p) => p.claves))].filter((k) => !ps.some((p) => !cuales.includes(p) && p.claves.includes(k)));
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO producto_sin_logo (record_id, producto, producto_nombre, user_id, at) VALUES (?, ?, ?, ?, ?)').bind(rec.id, producto, nombre, ctx.user.id, now()),
      db.prepare('DELETE FROM producto_logos WHERE record_id = ? AND producto IN (SELECT value FROM json_each(?))').bind(rec.id, json(claves)),
      tocarActividad(db, rec.id),
    ]);
  } else {
    if (cuales.some((p) => p.impresor)) throw new HttpError(409, 'En Producción tiene el impresor «SIN LOGO». Para que lleve logo, Producción tiene que cambiar ese impresor.');
    // En Beneficios al personal todos iban lisos: este deja de ir, y los otros quedan marcados uno por uno.
    if (cuales.some((p) => p.casa)) {
      const otros = ps.filter((p) => p.casa && !cuales.includes(p) && !p.marcas.length && p.claves[0]);
      await db.batch([
        ...otros.map((p) => db.prepare('INSERT OR IGNORE INTO producto_sin_logo (record_id, producto, producto_nombre, user_id, at) VALUES (?, ?, ?, ?, ?)').bind(rec.id, p.claves[0], p.nombres[0] ?? '', ctx.user.id, now())),
        db.prepare('UPDATE beneficio_pedido SET con_logo = 1 WHERE record_id = ?').bind(rec.id),
      ]);
      for (const p of ps) p.casa = false;
    }
    const ids = suyas(ps, cuales);
    if (!ids.length && resolver(ps).has(cuales[0])) throw new HttpError(409, 'Es parte de un kit que va sin logo: cambialo en el kit.');
    await db.batch([db.prepare('DELETE FROM producto_sin_logo WHERE id IN (SELECT value FROM json_each(?))').bind(json(ids)), tocarActividad(db, rec.id)]);
  }
  return { sin_logo: b.sin_logo, todo_sin_logo: (await sinLogoDe(db, [rec.id])).pedidos.has(rec.id) };
}

// Desde Producción, por artículo: la clave es la de su renglón.
export async function marcarArticuloSinLogo(db: D1Database, ctx: Ctx, a: { record_id: number | null; codigo: string | null; nombre: string }, sinLogo: boolean) {
  if (a.record_id == null) throw new HttpError(409, 'ese PDV no tiene su pedido en el Hub.');
  return marcarSinLogo(db, ctx, { id: a.record_id, object_type: 'order' }, { producto: a.codigo || a.nombre, producto_nombre: a.nombre, sin_logo: sinLogo });
}
