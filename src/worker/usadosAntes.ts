import type { Ctx, Env } from './env';
import { HttpError } from './env';
import { idsVisibles } from './alcance';
import { asignacionesDe, normArchivo, type BocetoBase, type LogoElegidoBase, type RenglonBase } from './adjuntosAsignados';
import { idsUltimaVersion, sinVersion } from './bocetos';
import { escribir } from './conversacion';
import { empresaDe } from './logos';
import { JUNTAS, marcasDe } from './marcas';
import { marcasDeBocetos, marcasDeRegistros, nombradas } from './marcasRegistros';

// «Usados antes» (Ro, 21/12/2026): en un pedido o negocio, los logos y bocetos que ya se hicieron para esa empresa, del más
// nuevo al más viejo. Son sugerencias: no se aplican solos. Al elegir uno entra a la conversación como un adjunto más (apunta
// al mismo archivo de Drive, sin copiarlo) y desde ahí se asigna a un producto con «Cargar en un producto».
// Salen de los logos de la empresa, de los bocetos de sus pedidos y negocios, y de los archivos con «logo», «boceto» o «bto»
// en el nombre que solo se mandaron por la conversación de los otros (nunca los del chat interno). Lo de un registro que
// el usuario no ve no aparece.
// Desde el 24/12/2026 están también los bocetos de este mismo pedido, con el producto que ya los usa (en_uso), y de cada
// boceto va solo la última versión, con su estado: la última manda aunque la anterior esté aprobada y ella no.

export interface Usado {
  clave: string; tipo: 'logo' | 'boceto'; id: number; nombre: string; archivo: string; mime: string | null; size: number | null;
  vista: 'pdf' | 'svg' | 'imagen' | null; curvas: string | null; url: string; producto: string | null; fecha: string;
  de: { id: number; type: string; nombre: string } | null; en_este: boolean;
  marcas: string[];   // de qué marcas del cliente es (docs/MARCAS.md); primero van los de la marca de este pedido o negocio
  en_uso: string[];   // los productos de este pedido o negocio que lo tienen hoy
  estado: string | null; con_cliente: string | null; version: number | null;   // de un boceto (bocetos.ts); en el resto, null
}
type Fila = Omit<Usado, 'marcas' | 'de' | 'en_este' | 'en_uso' | 'url' | 'clave'> & { fuente: 'logo' | 'boceto' | 'adjunto'; de_id: number | null; de_type: string | null; de_nombre: string | null; drive_id: string | null; marca_id?: number | null; codigo?: string | null };

const POR_FUENTE = 200;
const MAX = 60;
const vistaDe = (mime: string | null): Usado['vista'] => (mime === 'application/pdf' ? 'pdf' : /^image\/(jpeg|png|webp|gif)$/.test(mime ?? '') ? 'imagen' : null);
const sinExtension = (s: string) => s.replace(/\.[a-z0-9]{1,5}$/i, '');
const huella = (nombre: string, size: number | null) => `${normArchivo(nombre)}|${size ?? ''}`;
const esLogo = (n: string) => /\blogo/.test(normArchivo(n));
const esBoceto = (n: string) => /\bboceto|(^|[^a-z0-9])btos?([^a-z0-9]|$)/.test(normArchivo(n));

// `viejas`: las versiones que ya tienen una más nueva. No se listan, pero su clave sigue valiendo para usarla o repetirla.
async function filas(db: D1Database, ctx: Ctx, rec: { id: number }, company: number): Promise<{ filas: Fila[]; viejas: Set<Fila> }> {
  // Los pedidos y negocios de la empresa; de la conversación, solo los otros (lo de esta ya está a la vista).
  const suyos = `SELECT x.from_id FROM associations x WHERE x.to_id = ?1 AND x.from_type IN ('order', 'deal')`;
  const otros = `${suyos} AND x.from_id != ?2`;
  const [logos, bocetos, adjuntos] = await db.batch([
    // De un logo, el último uso: el último producto para el que se eligió o, si no, cuando se subió.
    db.prepare(`SELECT l.id, l.etiqueta, l.nombre AS archivo, l.mime, l.size, l.vista, l.curvas, l.drive_id, l.marca_id, COALESCE(u.updated_at, l.created_at) AS fecha,
        r.id AS de_id, r.object_type AS de_type, r.name AS de_nombre
      FROM logos l
      LEFT JOIN producto_logos u ON u.rowid = (SELECT p.rowid FROM producto_logos p WHERE p.logo_id = l.id ORDER BY p.updated_at DESC LIMIT 1)
      LEFT JOIN records r ON r.id = COALESCE(u.record_id, l.record_id) AND r.archived = 0
      WHERE l.company_id IN (${JUNTAS}) AND l.archived = 0 ORDER BY fecha DESC LIMIT ${POR_FUENTE}`).bind(company),
    db.prepare(`SELECT b.id, b.nombre AS archivo, b.mime, b.size, b.drive_id, b.producto AS codigo, b.producto_nombre, b.estado, b.cliente AS con_cliente, b.version, b.created_at AS fecha,
        r.id AS de_id, r.object_type AS de_type, r.name AS de_nombre
      FROM bocetos b JOIN records r ON r.id = b.record_id AND r.archived = 0
      WHERE b.archived = 0 AND b.record_id IN (${suyos}) ORDER BY b.id DESC LIMIT ${POR_FUENTE}`).bind(company),
    db.prepare(`SELECT a.id, a.nombre AS archivo, a.mime, a.size, a.drive_id, m.created_at AS fecha, r.id AS de_id, r.object_type AS de_type, r.name AS de_nombre
      FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id AND m.borrado_at IS NULL AND m.interno = 0 JOIN records r ON r.id = a.record_id AND r.archived = 0
      WHERE a.record_id IN (${otros}) AND (a.nombre LIKE '%logo%' OR a.nombre LIKE '%boc_to%' OR a.nombre LIKE '%bto%') ORDER BY a.id DESC LIMIT ${POR_FUENTE}`).bind(company, rec.id),
  ]);
  type L = { id: number; etiqueta: string | null; archivo: string; mime: string | null; size: number | null; vista: Usado['vista']; curvas: string; drive_id: string; fecha: string;
    de_id: number | null; de_type: string | null; de_nombre: string | null };
  type A = Omit<L, 'etiqueta' | 'vista' | 'curvas'>;
  type B = A & { codigo: string | null; producto_nombre: string | null; estado: string; con_cliente: string | null; version: number };
  const nada = { producto: null, estado: null, con_cliente: null, version: null };
  const todas: Fila[] = [
    ...(logos.results as L[]).map(({ etiqueta, ...l }): Fila => ({ ...l, fuente: 'logo', tipo: 'logo', nombre: etiqueta || sinExtension(l.archivo), ...nada })),
    ...(bocetos.results as B[]).map(({ codigo, producto_nombre, ...b }): Fila => ({ ...b, codigo, fuente: 'boceto', tipo: 'boceto', nombre: sinExtension(b.archivo), vista: vistaDe(b.mime), curvas: null, producto: producto_nombre || codigo })),
    ...(adjuntos.results as A[]).filter((a) => esLogo(a.archivo) || esBoceto(a.archivo))
      .map((a): Fila => ({ ...a, fuente: 'adjunto', tipo: esBoceto(a.archivo) ? 'boceto' : 'logo', nombre: sinExtension(a.archivo), vista: vistaDe(a.mime), curvas: null, ...nada })),
  ];
  const ultimas = idsUltimaVersion((bocetos.results as B[]).map((b) => ({ id: b.id, record_id: b.de_id!, producto: b.codigo, producto_nombre: b.producto_nombre, nombre: b.archivo })));
  // Un archivo suelto no dice de qué producto es: son versiones del mismo los que se llaman igual, sin contar el «v2» del final.
  const sueltos = new Set<string>(), mandados = new Set<number>();
  for (const f of todas) {
    if (f.fuente !== 'adjunto' || f.tipo !== 'boceto') continue;
    const k = `${f.de_id}|${sinVersion(f.archivo)}`;
    if (!sueltos.has(k)) { sueltos.add(k); mandados.add(f.id); }
  }
  const ven = await idsVisibles(db, ctx.user, [...new Set(todas.map((f) => f.de_id).filter((x): x is number => x != null))]);
  // Los logos son de la empresa: se ofrecen igual, sin decir de qué pedido. Un boceto o un adjunto es del pedido.
  const filas = todas.flatMap((f) => (f.de_id == null || ven.has(f.de_id) ? [f] : f.fuente === 'logo' ? [{ ...f, de_id: null }] : []));
  return { filas, viejas: new Set(filas.filter((f) => f.tipo === 'boceto' && !(f.fuente === 'boceto' ? ultimas : mandados).has(f.id))) };
}

export async function usadosAntes(db: D1Database, ctx: Ctx, rec: { id: number; object_type: string }) {
  if (!['order', 'deal'].includes(rec.object_type)) throw new HttpError(400, 'Los logos y bocetos anteriores se ven en un pedido o negocio.');
  const company = await empresaDe(db, rec);
  if (!company) return { company_id: null, empresa: null, items: [] as Usado[], primero: [] as string[], sugerir: false, origenes: new Map<string, Fila>() };
  const [emp, bs, ls, as, rs] = await db.batch([
    db.prepare('SELECT name, (SELECT name FROM records WHERE id = ?2) AS de FROM records WHERE id = ?1').bind(company, rec.id),
    db.prepare('SELECT id, record_id, nombre, size, producto, producto_nombre, estado, cliente FROM bocetos WHERE record_id = ? AND archived = 0').bind(rec.id),
    db.prepare('SELECT l.nombre, l.size, pl.producto FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 WHERE pl.record_id = ?').bind(rec.id),
    db.prepare(`SELECT a.nombre, a.size FROM mensaje_adjuntos a JOIN mensajes m ON m.id = a.mensaje_id AND m.borrado_at IS NULL AND m.interno = 0 WHERE a.record_id = ?`).bind(rec.id),
    db.prepare('SELECT code, name, grupo_talle FROM line_items WHERE record_id = ? ORDER BY position LIMIT 300').bind(rec.id),
  ]);
  type N = { nombre: string; size: number | null };
  const aca = new Set([...bs.results, ...ls.results, ...as.results].map((x) => huella((x as N).nombre, (x as N).size)));
  // El mismo archivo una sola vez (el más nuevo): el mismo de Drive, o el mismo nombre y tamaño. Los logos y los bocetos van
  // antes que los adjuntos sueltos, que suelen ser el mismo archivo antes de cargarlo en un producto.
  const { filas: todas, viejas } = await filas(db, ctx, rec, company);
  // Qué productos de acá lo tienen hoy: con la última versión de cada boceto y sin los de un producto que ya no está en el pedido.
  type Propio = BocetoBase & { id: number; record_id: number };
  const propios = bs.results as unknown as Propio[], renglones = rs.results as unknown as RenglonBase[], elegidos = ls.results as unknown as LogoElegidoBase[];
  const vigentes = idsUltimaVersion(propios), productos = new Set(renglones.map((r) => r.code || r.name));
  const esta = (producto: string | null) => !!producto && (!productos.size || productos.has(producto));
  const enUso = asignacionesDe(todas.map((f, i) => ({ id: i, nombre: f.archivo, size: f.size })), propios.filter((b) => vigentes.has(b.id) && esta(b.producto)), elegidos.filter((l) => esta(l.producto)), renglones);
  // El mismo archivo en varios productos lleva en cada uno su número de versión: va el mayor.
  const version = (f: Fila) => (f.version == null ? null : Math.max(f.version, ...todas.filter((x) => !viejas.has(x) && x.de_id === f.de_id && x.drive_id && x.drive_id === f.drive_id).map((x) => x.version ?? 0)));
  // De qué marca es cada uno. Primero van los de la marca de este registro: la que tiene puesta o, si no, la que nombra.
  const marcas = await marcasDe(db, company);
  const deBocetos = marcas.length ? await marcasDeBocetos(db, todas.filter((f) => f.fuente === 'boceto' && f.de_id).map((f) => ({ id: f.id, record_id: f.de_id!, producto: f.codigo ?? null, producto_nombre: f.producto, nombre: f.archivo }))) : new Map<number, Array<{ id: number; nombre: string }>>();
  const marcasDeFila = (f: Fila) => (!marcas.length ? [] : f.fuente === 'boceto' ? deBocetos.get(f.id) ?? [] : f.marca_id ? marcas.filter((m) => m.id === f.marca_id) : nombradas(marcas, `${f.nombre} | ${f.archivo}`)).map((m) => m.nombre);
  const dichas = marcas.length ? (await marcasDeRegistros(db, [rec.id])).get(rec.id) ?? [] : [];
  const puestas = marcas.filter((m) => dichas.includes(m.id));
  const primero = (puestas.length ? puestas : nombradas(marcas, (emp.results[0] as { de: string | null } | undefined)?.de)).map((m) => m.nombre);
  const vistos = new Set<string>();
  const items: Usado[] = [];
  const origenes = new Map<string, Fila>();
  const clavesDe = (f: Fila) => [huella(f.archivo, f.size), ...(f.drive_id ? [`drive:${f.drive_id}`] : [])];
  // El archivo suelto de una versión vieja ya cargada tampoco vuelve por la conversación.
  const superadas = new Set([...viejas].filter((f) => f.fuente === 'boceto').flatMap(clavesDe));
  for (const [i, f] of todas.entries()) {
    const clave = `${f.fuente}:${f.id}`;
    origenes.set(clave, f);
    const claves = clavesDe(f);
    if (viejas.has(f) || (f.fuente === 'adjunto' && claves.some((k) => superadas.has(k))) || claves.some((k) => vistos.has(k))) continue;
    claves.forEach((k) => vistos.add(k));
    items.push({
      clave, tipo: f.tipo, id: f.id, nombre: f.nombre, archivo: f.archivo, mime: f.mime, size: f.size, vista: f.vista, curvas: f.curvas, marcas: marcasDeFila(f),
      url: f.fuente === 'logo' ? `/api/logos/${f.id}/archivo` : f.fuente === 'boceto' ? `/api/bocetos/${f.id}/archivo` : `/api/mensaje-adjuntos/${f.id}`,
      producto: f.producto, fecha: f.fecha, de: f.de_id && f.de_id !== rec.id ? { id: f.de_id, type: f.de_type!, nombre: f.de_nombre! } : null,
      en_este: aca.has(claves[0]), en_uso: [...new Set((enUso[i] ?? []).filter((x) => x.como === f.tipo).map((x) => x.producto_nombre))],
      estado: f.estado, con_cliente: f.con_cliente, version: version(f),
    });
  }
  const suyo = (u: Usado) => Number(u.marcas.some((m) => primero.includes(m)));
  items.sort((x, y) => suyo(y) - suyo(x) || y.fecha.localeCompare(x.fecha));
  return { company_id: company, empresa: (emp.results[0] as { name: string } | undefined)?.name ?? null, primero: items.some(suyo) ? primero : [], items, origenes,
    // Con el pedido todavía sin logo ni boceto, la conversación muestra los últimos arriba del cuadro de escribir.
    sugerir: items.length > 0 && !bs.results.length && !ls.results.length && !items.some((i) => i.en_este) };
}

export async function verUsadosAntes(db: D1Database, ctx: Ctx, rec: { id: number; object_type: string }) {
  const { origenes: _, items, ...r } = await usadosAntes(db, ctx, rec);
  return { ...r, total: items.length, items: items.slice(0, MAX) };
}

async function bocetoPropio(db: D1Database, recordId: number, clave: string): Promise<Pick<Fila, 'fuente' | 'tipo' | 'id' | 'archivo' | 'mime' | 'size' | 'drive_id'> | null> {
  const id = Number(/^boceto:(\d+)$/.exec(clave)?.[1]);
  if (!id) return null;
  const b = await db.prepare('SELECT id, nombre AS archivo, mime, size, drive_id FROM bocetos WHERE id = ? AND record_id = ? AND archived = 0').bind(id, recordId)
    .first<{ id: number; archivo: string; mime: string | null; size: number | null; drive_id: string }>();
  return b && { ...b, fuente: 'boceto', tipo: 'boceto' };
}

// Usar uno en este pedido o negocio: un mensaje en su conversación con ese archivo adjunto. Solo vale una clave de la lista
// (así es de la empresa del registro y el usuario la puede ver).
export async function usarDeAntes(env: Env, ctx: Ctx, rec: { id: number; object_type: string }, input: { clave?: unknown; texto?: unknown; interno?: unknown }) {
  const db = env.DB;
  const clave = String(input.clave ?? '');
  // También un boceto de este mismo registro (23/12/2026): mandarlo a su conversación.
  const propio = await bocetoPropio(db, rec.id, clave);
  const f = propio ?? (await usadosAntes(db, ctx, rec)).origenes.get(clave);
  if (!f) throw new HttpError(404, 'Ese logo o boceto ya no está entre los de la empresa: volvé a abrir la lista.');
  const origen = `${f.fuente}:${f.id}`;
  const nuevo = f.fuente === 'adjunto'
    // El que solo estuvo en una conversación vive en la base y se borra con su mensaje: se copia.
    ? await db.prepare(`INSERT INTO mensaje_adjuntos (record_id, user_id, nombre, mime, size, ancho, alto, data, drive_id, origen)
        SELECT ?, ?, nombre, mime, size, ancho, alto, data, drive_id, ? FROM mensaje_adjuntos WHERE id = ? RETURNING id`).bind(rec.id, ctx.user.id, origen, f.id).first<{ id: number }>()
    : await db.prepare(`INSERT INTO mensaje_adjuntos (record_id, user_id, nombre, mime, size, data, drive_id, origen) VALUES (?, ?, ?, ?, ?, x'', ?, ?) RETURNING id`)
      .bind(rec.id, ctx.user.id, f.archivo, f.mime ?? 'application/octet-stream', f.size ?? 0, f.drive_id, origen).first<{ id: number }>();
  if (!nuevo) throw new HttpError(404, 'Ese archivo ya no está.');
  if (f.fuente === 'adjunto') {
    await db.prepare('INSERT INTO mensaje_adjunto_partes (adjunto_id, n, data) SELECT ?, n, data FROM mensaje_adjunto_partes WHERE adjunto_id = ?').bind(nuevo.id, f.id).run();
  }
  const donde = rec.object_type === 'order' ? 'este pedido' : 'este negocio';
  return escribir(db, ctx, rec.id, { body: String(input.texto ?? '').trim() || (propio ? `Boceto de ${donde}.` : `${f.tipo === 'logo' ? 'Logo' : 'Boceto'} de antes, para usar en ${donde}.`),
    adjuntos: [nuevo.id], interno: input.interno });
}
