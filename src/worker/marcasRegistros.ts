import type { Ctx, User } from './env';
import { HttpError, now } from './env';
import { restringido, suyoSql, visibleSql } from './alcance';
import { JUNTAS, juntas, marcasDe, type Marca } from './marcas';
import { claveMarca } from './marcasPropuestas';
import { escribirMarcasDe } from './marcasTexto';

// La marca del cliente en contactos, negocios y bocetos (docs/MARCAS.md, parte 2). Un registro puede ser de varias. El Hub sugiere y la persona
// confirma: nada se marca solo. Los permisos sobre cada registro los revisa la ruta (api.ts); en lote, `suyoSql`.

export type Reg = { id: number; object_type: string; name: string; email?: string | null; props: string };
type Corta = Pick<Marca, 'id' | 'nombre' | 'imagen'>;
export interface Sugerida { marca: Corta; motivo: string }
const corta = ({ id, nombre, imagen }: Marca): Corta => ({ id, nombre, imagen });
const EN = '(SELECT value FROM json_each(?1))';
const MAX_LOTE = 2000;

// Como se comparan los nombres: «KIEHL´S» y «Kiehls» son lo mismo, y «Nanel3» nombra a «Nanel».
const plano = (v: unknown) => claveMarca(String(v ?? '').replace(/['’‘´`]/g, '')).replace(/([a-z])(\d)/g, '$1 $2');
// Las marcas nombradas en un texto. «Brumal Sur» no nombra además a «Brumal».
export function nombradas<T extends { nombre: string }>(marcas: T[], texto: unknown): T[] {
  let t = ` ${plano(texto)} `;
  return marcas.map((m) => ({ m, k: plano(m.nombre) })).sort((a, b) => b.k.length - a.k.length).filter(({ k }) => {
    if (!k || !t.includes(` ${k} `)) return false;
    t = t.split(` ${k} `).join(' | ');
    return true;
  }).map(({ m }) => m);
}
// La casilla de la marca: ana@brumal.com.ar o ana@brumal-motos.com. Una marca que se llama como la empresa no cuenta: esa casilla es la de todos.
const porCasilla = (marcas: Marca[], email: unknown) => {
  const d = String(email ?? '').split('@')[1]?.split('.')[0];
  if (!d) return [];
  const junto = (v: unknown) => plano(v).replace(/ /g, ''), propias = marcas.filter((m) => !` ${plano(m.empresa)} `.includes(` ${plano(m.nombre)} `));
  const iguales = propias.filter((m) => junto(m.nombre) === junto(d));
  return iguales.length ? iguales : nombradas(propias, d);
};

interface Pistas { nombre: string; cargo?: unknown; email?: unknown; logos?: number[]; contactos?: Array<{ nombre: string; marcas: number[] }> }
// De la pista más clara a la menos: vale la primera que diga algo.
export function sugerir(tipo: string, marcas: Marca[], p: Pistas): Array<{ m: Marca; motivo: string }> {
  const con = (l: Marca[], motivo: string) => l.map((m) => ({ m, motivo }));
  const pruebas = tipo === 'contact'
    ? [() => con(nombradas(marcas, p.cargo), 'Por su cargo'), () => con(porCasilla(marcas, p.email), 'Por su mail')]
    : [() => con(nombradas(marcas, p.nombre), 'Por el nombre'), () => con(marcas.filter((m) => p.logos?.includes(m.id)), 'Por el logo elegido'),
      () => marcas.flatMap((m) => { const c = p.contactos?.find((x) => x.marcas.includes(m.id)); return c ? [{ m, motivo: `Por su contacto, ${c.nombre}` }] : []; })];
  for (const f of pruebas) { const r = f(); if (r.length) return r; }
  return [];
}

// Lo ya dicho de cada registro: de qué marcas es y de cuáles no.
async function dichas(db: D1Database, ids: number[]) {
  const { results } = await db.prepare(`SELECT x.record_id, x.marca_id, x.estado FROM marca_registros x JOIN marcas_cliente m ON m.id = x.marca_id AND m.estado = 'activa' WHERE x.record_id IN ${EN}`)
    .bind(JSON.stringify(ids)).all<{ record_id: number; marca_id: number; estado: string }>();
  const si = new Map<number, number[]>(), no = new Map<number, number[]>();
  for (const r of results) { const m = r.estado === 'si' ? si : no; m.set(r.record_id, [...(m.get(r.record_id) ?? []), r.marca_id]); }
  return { si, no };
}
// Las otras pistas de un negocio: los logos elegidos en sus productos y las marcas de sus contactos.
async function pistasDe(db: D1Database, negocios: number[]) {
  const logos = new Map<number, number[]>(), contactos = new Map<number, Array<{ nombre: string; marcas: number[] }>>();
  if (!negocios.length) return { logos, contactos };
  const lista = JSON.stringify(negocios);
  const [l, c] = await db.batch([
    db.prepare(`SELECT pl.record_id, l.marca_id FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 AND l.marca_id IS NOT NULL WHERE pl.record_id IN ${EN}`).bind(lista),
    db.prepare(`SELECT a.from_id AS record_id, r.name AS nombre, x.marca_id FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
      JOIN marca_registros x ON x.record_id = r.id AND x.estado = 'si' WHERE a.from_id IN ${EN} AND a.to_type = 'contact'`).bind(lista),
  ]);
  for (const r of l.results as Array<{ record_id: number; marca_id: number }>) logos.set(r.record_id, [...(logos.get(r.record_id) ?? []), r.marca_id]);
  for (const r of c.results as Array<{ record_id: number; nombre: string; marca_id: number }>) contactos.set(r.record_id, [...(contactos.get(r.record_id) ?? []), { nombre: r.nombre, marcas: [r.marca_id] }]);
  return { logos, contactos };
}

// Las marcas que puede tener un contacto o negocio: las de sus empresas y sus grupos.
async function opcionesDe(db: D1Database, id: number) {
  const { results } = await db.prepare("SELECT to_id AS id FROM associations WHERE from_id = ? AND to_type = 'company' ORDER BY is_primary DESC, created_at LIMIT 5").bind(id).all<{ id: number }>();
  const listas = await Promise.all(results.map((e) => marcasDe(db, e.id)));
  return [...new Map(listas.flat().map((m) => [m.id, m])).values()];
}

export async function verMarcasDe(db: D1Database, rec: Reg, puede: boolean) {
  const [opciones, d, propias] = await Promise.all([opcionesDe(db, rec.id), dichas(db, [rec.id]),
    // También las que ya tiene aunque hoy sea de otra empresa.
    db.prepare(`SELECT m.id, m.company_id, r.name AS empresa, m.nombre, m.clave, m.imagen_at FROM marca_registros x JOIN marcas_cliente m ON m.id = x.marca_id AND m.estado = 'activa'
      JOIN records r ON r.id = m.company_id WHERE x.record_id = ? AND x.estado = 'si' ORDER BY m.nombre COLLATE NOCASE`).bind(rec.id).all<Marca & { imagen_at: string | null }>()]);
  const si = d.si.get(rec.id) ?? [], no = d.no.get(rec.id) ?? [];
  const marcas = propias.results.map((m) => ({ id: m.id, company_id: m.company_id, empresa: m.empresa, nombre: m.nombre, imagen: m.imagen_at ? `/api/marcas/${m.id}/imagen?v=${encodeURIComponent(m.imagen_at)}` : null }));
  let sugeridas: Sugerida[] = [];
  if (puede && !si.length && opciones.length) {
    const p = rec.object_type === 'deal' ? await pistasDe(db, [rec.id]) : null, props = JSON.parse(rec.props) as Record<string, unknown>;
    sugeridas = sugerir(rec.object_type, opciones, { nombre: rec.name, cargo: props.jobtitle, email: props.email, logos: p?.logos.get(rec.id), contactos: p?.contactos.get(rec.id) })
      .filter((s) => !no.includes(s.m.id)).map((s) => ({ marca: corta(s.m), motivo: s.motivo }));
  }
  return { id: rec.id, tipo: rec.object_type, nombre: rec.name, marcas, sugeridas, opciones: opciones.map(corta), puede };
}

const guardar = (db: D1Database, ctx: Ctx, filas: Array<{ r: number; m: number; e: 'si' | 'no' }>) => db.prepare(`INSERT INTO marca_registros (record_id, marca_id, estado, user_id, created_at)
  SELECT json_extract(value, '$.r'), json_extract(value, '$.m'), json_extract(value, '$.e'), ?2, ?3 FROM json_each(?1) WHERE 1
  ON CONFLICT(record_id, marca_id) DO UPDATE SET estado = excluded.estado, user_id = excluded.user_id, created_at = excluded.created_at WHERE estado != excluded.estado`)
  .bind(JSON.stringify(filas), ctx.user.id, now());

// { agregar?, quitar? }: ids o nombres de marcas. «quitar» vale también para decir que no a una sugerida: no se vuelve a sugerir.
export async function cambiarMarcasDe(db: D1Database, ctx: Ctx, rec: Reg, b: { agregar?: unknown; quitar?: unknown }) {
  const { marcas, opciones } = await verMarcasDe(db, rec, false);
  const cuales = [...new Map([...opciones, ...marcas].map((m) => [m.id, m])).values()];
  const ids = (v: unknown, que: string) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new HttpError(400, `«${que}» es una lista de marcas.`);
    return v.map((x) => {
      const m = cuales.find((y) => (typeof x === 'number' ? y.id === x : claveMarca(y.nombre) === claveMarca(x)));
      if (!m) throw new HttpError(400, `«${String(x)}» no es una marca de la empresa de ${rec.name}. ${cuales.length ? `Tiene: ${cuales.map((y) => y.nombre).join(', ')}.` : 'Todavía no tiene marcas: se agregan en su ficha, en «Marcas».'}`);
      return m.id;
    });
  };
  const si = ids(b.agregar, 'agregar'), no = ids(b.quitar, 'quitar').filter((x) => !si.includes(x));
  if (!si.length && !no.length) throw new HttpError(400, 'No hay nada para cambiar.');
  await guardar(db, ctx, [...si.map((m) => ({ r: rec.id, m, e: 'si' as const })), ...no.map((m) => ({ r: rec.id, m, e: 'no' as const }))]).run();
  await escribirMarcasDe(db, ctx, [rec.id]);
}

// ---------- Ordenar lo anterior: los contactos y negocios sin marca que el Hub reconoce, para confirmar en lote ----------

const deLaEmpresa = `r.id IN (SELECT a.from_id FROM associations a WHERE a.to_id IN (${JUNTAS}) AND a.from_type IN ('contact', 'deal')) AND r.object_type IN ('contact', 'deal') AND r.archived = 0`;
// Lo que esa persona puede cambiar, sin los negocios de pipelines que no ve.
const cambiables = (user: User, pipelines: string[] | null, n: number) => `${restringido(user) ? suyoSql('r', user) : '1'}
  AND ${pipelines ? `(r.object_type != 'deal' OR r.pipeline_id IS NULL OR r.pipeline_id IN (SELECT value FROM json_each(?${n})))` : '1'}`;
const conPipelines = (pipelines: string[] | null) => (pipelines ? [JSON.stringify(pipelines)] : []);

export async function porOrdenar(db: D1Database, user: User, companyId: number, pipelines: string[] | null) {
  const marcas = await marcasDe(db, companyId);
  if (!marcas.length) return { registros: [], sin_pista: 0 };
  const { results } = await db.prepare(`SELECT r.id, r.object_type AS tipo, r.name AS nombre, r.email, json_extract(r.props, '$.jobtitle') AS cargo, r.created_at AS fecha FROM records r
    WHERE ${deLaEmpresa} AND ${cambiables(user, pipelines, 2)} AND NOT EXISTS (SELECT 1 FROM marca_registros x JOIN marcas_cliente m ON m.id = x.marca_id AND m.estado = 'activa' WHERE x.record_id = r.id AND x.estado = 'si')
    ORDER BY r.created_at DESC LIMIT ${MAX_LOTE}`).bind(companyId, ...conPipelines(pipelines)).all<{ id: number; tipo: string; nombre: string; email: string | null; cargo: string | null; fecha: string }>();
  const [d, p] = await Promise.all([dichas(db, results.map((r) => r.id)), pistasDe(db, results.filter((r) => r.tipo === 'deal').map((r) => r.id))]);
  const registros = results.flatMap((r) => {
    const s = sugerir(r.tipo, marcas, { ...r, logos: p.logos.get(r.id), contactos: p.contactos.get(r.id) }).filter((x) => !d.no.get(r.id)?.includes(x.m.id));
    return s.length ? [{ id: r.id, tipo: r.tipo, nombre: r.nombre, fecha: r.fecha, marcas: s.map((x) => corta(x.m)), motivo: s[0].motivo }] : [];
  });
  return { registros, sin_pista: results.length - registros.length };
}

type Par = { id: number; marcas: number[] };
export async function ordenar(db: D1Database, ctx: Ctx, companyId: number, pipelines: string[] | null, b: { asignar?: unknown; descartar?: unknown }) {
  const pares = (v: unknown, que: string): Par[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x?.id) && Array.isArray(x?.marcas) && x.marcas.length && x.marcas.every(Number.isInteger))) throw new HttpError(400, `«${que}» es una lista de { id, marcas: [ids] }.`);
    return v;
  };
  const si = pares(b.asignar, 'asignar'), no = pares(b.descartar, 'descartar');
  if (!si.length && !no.length) throw new HttpError(400, 'No hay nada para cambiar.');
  if (si.length + no.length > MAX_LOTE) throw new HttpError(400, `Hasta ${MAX_LOTE} por vez.`);
  const suyas = new Set((await marcasDe(db, companyId)).map((m) => m.id));
  if ([...si, ...no].some((x) => x.marcas.some((m) => !suyas.has(m)))) throw new HttpError(400, 'Esa marca es de otra empresa.');
  const ids = [...new Set([...si, ...no].map((x) => x.id))];
  const { results } = await db.prepare(`SELECT r.id FROM json_each(?2) j CROSS JOIN records r ON r.id = j.value WHERE ${deLaEmpresa} AND ${cambiables(ctx.user, pipelines, 3)}`)
    .bind(companyId, JSON.stringify(ids), ...conPipelines(pipelines)).all<{ id: number }>();
  if (results.length !== ids.length) throw new HttpError(403, `${ids.length - results.length} no son de esta empresa o son de otra persona. No se cambió nada.`);
  const filas = [...no.flatMap((x) => x.marcas.map((m) => ({ r: x.id, m, e: 'no' as const }))), ...si.flatMap((x) => x.marcas.map((m) => ({ r: x.id, m, e: 'si' as const })))];
  await guardar(db, ctx, [...new Map(filas.map((f) => [`${f.r}|${f.m}`, f])).values()]).run();
  await escribirMarcasDe(db, ctx, si.map((x) => x.id));
  return { asignados: si.length, descartados: no.length };
}

// ---------- Todo lo de una marca ----------

const visibles = (user: User, pipelines: string[] | null, n: number) => `r.archived = 0 AND ${restringido(user) ? visibleSql('r', user) : '1'}
  AND ${pipelines ? `(r.object_type != 'deal' OR r.pipeline_id IS NULL OR r.pipeline_id IN (SELECT value FROM json_each(?${n})))` : '1'}`;

// Cuántos contactos y negocios de cada marca ve esa persona.
export async function cuentasDe(db: D1Database, user: User, marcas: number[], pipelines: string[] | null) {
  const out = new Map<number, { contactos: number; negocios: number }>(marcas.map((m) => [m, { contactos: 0, negocios: 0 }]));
  if (!marcas.length) return out;
  const { results } = await db.prepare(`SELECT x.marca_id, r.object_type AS tipo, COUNT(*) AS n FROM marca_registros x CROSS JOIN records r ON r.id = x.record_id
    WHERE x.marca_id IN ${EN} AND x.estado = 'si' AND ${visibles(user, pipelines, 2)} GROUP BY 1, 2`).bind(JSON.stringify(marcas), ...conPipelines(pipelines)).all<{ marca_id: number; tipo: string; n: number }>();
  for (const r of results) out.get(r.marca_id)![r.tipo === 'contact' ? 'contactos' : 'negocios'] = r.n;
  return out;
}

export async function registrosDeMarca(db: D1Database, user: User, marcaId: number, tipo: 'contact' | 'deal', pipelines: string[] | null) {
  const { results } = await db.prepare(`SELECT r.id, r.name AS nombre, r.email, json_extract(r.props, '$.jobtitle') AS cargo, r.stage_id AS etapa, r.amount AS monto,
      json_extract(r.props, '$.deal_currency_code') AS moneda, r.created_at AS fecha, u.name AS de FROM marca_registros x CROSS JOIN records r ON r.id = x.record_id LEFT JOIN users u ON u.id = r.owner_id
    WHERE x.marca_id = ?1 AND x.estado = 'si' AND r.object_type = ?2 AND ${visibles(user, pipelines, 3)} ORDER BY r.created_at DESC LIMIT 300`)
    .bind(marcaId, tipo, ...conPipelines(pipelines)).all<{ id: number; nombre: string; email: string | null; cargo: string | null; etapa: string | null; monto: number | null; moneda: string | null; fecha: string; de: string | null }>();
  return results;
}

// ---------- Bocetos ----------
//
// Un boceto no se marca a mano. Es de la marca del logo elegido para ese producto; si no hay, de la que nombran el archivo o el producto; si no,
// de las de su negocio (o el del pedido); y si no, de la que nombra el pedido o negocio.

export interface ParaMarca { id: number; record_id: number; producto: string | null; producto_nombre: string | null; nombre: string }
// `con`: las marcas ya dichas de un registro (las suyas o, en un pedido, las de sus negocios).
export async function marcasDeRegistros(db: D1Database, ids: number[]) {
  const { results } = await db.prepare(`SELECT x.record_id, x.marca_id FROM marca_registros x WHERE x.estado = 'si' AND x.record_id IN ${EN}
    UNION SELECT a.from_id, x.marca_id FROM associations a JOIN marca_registros x ON x.record_id = a.to_id AND x.estado = 'si' WHERE a.from_id IN ${EN} AND a.from_type = 'order' AND a.to_type = 'deal'`)
    .bind(JSON.stringify(ids)).all<{ record_id: number; marca_id: number }>();
  const out = new Map<number, number[]>();
  for (const r of results) out.set(r.record_id, [...(out.get(r.record_id) ?? []), r.marca_id]);
  return out;
}
export async function marcasDeBocetos(db: D1Database, bocetos: ParaMarca[]) {
  const out = new Map<number, Array<{ id: number; nombre: string }>>();
  if (!bocetos.length) return out;
  const ids = [...new Set(bocetos.map((b) => b.record_id))], lista = JSON.stringify(ids);
  // Las marcas de las empresas de esos registros y de sus grupos. Casi siempre no hay ninguna, y termina acá.
  const { results: ms } = await db.prepare(`SELECT DISTINCT e.record_id, e.nombre AS registro, m.id, m.nombre, m.clave FROM (
      SELECT r.id AS record_id, r.name AS nombre, a.to_id AS company_id, g.grupo_id FROM json_each(?1) j CROSS JOIN records r ON r.id = j.value
        JOIN associations a ON a.from_id = r.id AND a.to_type = 'company' LEFT JOIN grupo_empresas g ON g.company_id = a.to_id) e
    JOIN marcas_cliente m ON m.estado = 'activa' AND (m.company_id = e.company_id OR m.company_id IN (SELECT q.company_id FROM grupo_empresas q WHERE q.grupo_id = e.grupo_id))`)
    .bind(lista).all<{ record_id: number; registro: string; id: number; nombre: string; clave: string }>();
  if (!ms.length) return out;
  const de = new Map<number, typeof ms>();
  for (const m of ms) de.set(m.record_id, [...(de.get(m.record_id) ?? []), m]);
  const [{ results: logos }, dichasDe] = await Promise.all([
    db.prepare(`SELECT pl.record_id, pl.producto, l.marca_id FROM producto_logos pl JOIN logos l ON l.id = pl.logo_id AND l.archived = 0 AND l.marca_id IS NOT NULL WHERE pl.record_id IN ${EN}`)
      .bind(lista).all<{ record_id: number; producto: string; marca_id: number }>(), marcasDeRegistros(db, ids)]);
  const logo = new Map(logos.map((l) => [`${l.record_id}|${l.producto}`, l.marca_id]));
  for (const b of bocetos) {
    const suyas = de.get(b.record_id);
    if (!suyas) continue;
    const porId = (x: Array<number | undefined>) => suyas.filter((m) => x.includes(m.id));
    const son = [() => porId([logo.get(`${b.record_id}|${b.producto ?? b.producto_nombre}`)]), () => nombradas(suyas, `${b.nombre} | ${b.producto_nombre ?? ''}`),
      () => porId(dichasDe.get(b.record_id) ?? []), () => nombradas(suyas, suyas[0].registro)].reduce<typeof suyas>((r, f) => (r.length ? r : f()), []);
    if (son.length) out.set(b.id, son.map((m) => ({ id: m.id, nombre: m.nombre })));
  }
  return out;
}

// Los bocetos de una marca, de los pedidos y negocios que esa persona ve; de cada uno, la última versión (`ultimas`, de bocetos.ts).
export async function bocetosDeMarca(db: D1Database, user: User, m: { id: number; company_id: number }, pipelines: string[] | null, ultimas: (b: ParaMarca[]) => Set<number>) {
  type B = ParaMarca & { mime: string | null; estado: string; cliente: string | null; version: number; fecha: string; de_tipo: string; de_nombre: string };
  const { results } = await db.prepare(`SELECT b.id, b.record_id, b.producto, b.producto_nombre, b.nombre, b.mime, b.estado, b.cliente, b.version, b.created_at AS fecha, r.object_type AS de_tipo, r.name AS de_nombre
    FROM bocetos b CROSS JOIN records r ON r.id = b.record_id
    WHERE b.archived = 0 AND b.record_id IN (SELECT a.from_id FROM associations a WHERE a.to_id IN (SELECT value FROM json_each(?1)) AND a.from_type IN ('deal', 'order')) AND ${visibles(user, pipelines, 2)}
    ORDER BY b.id DESC LIMIT 1000`).bind(JSON.stringify(await juntas(db, m.company_id)), ...conPipelines(pipelines)).all<B>();
  const vigentes = ultimas(results), lista = results.filter((b) => vigentes.has(b.id)), marcas = await marcasDeBocetos(db, lista);
  return lista.filter((b) => marcas.get(b.id)?.some((x) => x.id === m.id)).slice(0, 200)
    .map(({ record_id, de_tipo, de_nombre, ...b }) => ({ ...b, de: { id: record_id, type: de_tipo, nombre: de_nombre } }));
}
