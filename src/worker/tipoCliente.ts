import type { Ctx, User } from './env';
import { HttpError, now } from './env';
import { visibleSql } from './alcance';
import { companyKey } from './clickup';
import { ORDER_ANULADO } from './records';
import { clavePedido } from './totales';
import { esBeneficio } from '../../web/src/beneficiosRegla';

// Tipo de cliente de cada pedido (Ro, 31/12/2026; docs/TIPO-DE-CLIENTE.md): nuevo, recuperado o ya activo, según lo que la empresa y
// todo su grupo compraron antes. Se calcula al entrar el pedido, al cambiarle la empresa, el negocio o el grupo, y todas las mañanas.
// Una persona lo puede corregir diciendo por qué, y eso gana. Lo que se ve y se filtra queda escrito en el pedido (CAMPOS).

export const TIPOS = ['Nuevo', 'Recuperado', 'Ya activo'] as const;
export type Tipo = (typeof TIPOS)[number] | 'No se sabe';
const CAMPOS = ['tipo_de_cliente', 'tipo_de_cliente_a_mano', 'compra_anterior', 'compra_anterior_de', 'lo_atendia', 'vino_de_darwin'] as const;
const DIAS_ACTIVO = 365;   // el mismo año que usa el estado del cliente (scripts/clientes.mjs)
const TANDA = 150;
const CARGADAS = 'compras_cliente';

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const cuitDe = (v: unknown) => { const d = digitos(v); return d.length === 11 ? d : null; };
// «Consumidor final» no es nadie en particular.
const nombreDe = (v: unknown) => { const k = companyKey(String(v ?? '')); return k.length < 3 || /consumidor\s*final|clientes?\s+varios/.test(k) ? null : k; };
const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export interface Compra { clave: string; fecha: string; cliente: string; vendedor: string | null; unidad: string | null; company_id: number | null }

// La regla. `compras`: las de la empresa y su grupo, sin el propio pedido. Las del mismo día no cuentan: es la misma compra en dos pedidos.
export function clasificar(desde: string, compras: Compra[], conocido: boolean): { tipo: Tipo; anterior: Compra | null } {
  let anterior: Compra | null = null;
  for (const c of compras) if (c.fecha < desde && (!anterior || c.fecha > anterior.fecha)) anterior = c;
  if (!anterior) return { tipo: conocido ? 'Nuevo' : 'No se sabe', anterior: null };
  return { tipo: dias(anterior.fecha, desde) <= DIAS_ACTIVO ? 'Ya activo' : 'Recuperado', anterior };
}

// ---------- Las compras (scripts/clientes.mjs) ----------

interface CompraFin { clave: string; fecha: string; cuit?: string | null; cliente: string; vendedor?: string | null; unidad?: string | null }
// Un período por vez: suma y corrige las que cambiaron y saca las que ya no están (anuladas). Si faltan demasiadas, no saca ninguna: una
// respuesta incompleta de Finnegans no es una anulación. `fin`: era el último período, ya se puede calcular.
export async function guardarComprasCliente(db: D1Database, b: { desde?: string; hasta?: string; compras?: CompraFin[]; fin?: boolean }) {
  const { desde, hasta } = b;
  if (!FECHA.test(desde ?? '') || !FECHA.test(hasta ?? '') || !Array.isArray(b.compras)) throw new HttpError(400, 'Faltan desde, hasta y compras.');
  const filas = b.compras.filter((c) => c?.clave && c.cliente && FECHA.test(c.fecha) && c.fecha >= desde! && c.fecha <= hasta!)
    .map((c) => ({ k: c.clave, f: c.fecha, c: cuitDe(c.cuit), n: companyKey(c.cliente), r: c.cliente, v: c.vendedor || null, u: c.unidad || null }));
  const j = JSON.stringify(filas), x = (p: string) => `json_extract(value, '$.${p}')`;
  const viejas = 'fecha BETWEEN ?2 AND ?3 AND clave NOT IN (SELECT json_extract(value, \'$.k\') FROM json_each(?1))';
  const n = await db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(${viejas}), 0) AS sobran FROM compras_cliente WHERE fecha BETWEEN ?2 AND ?3`).bind(j, desde, hasta).first<{ total: number; sobran: number }>();
  const saca = (n?.sobran ?? 0) <= Math.max(10, (n?.total ?? 0) * 0.2);
  const [r] = await db.batch([
    db.prepare(`INSERT INTO compras_cliente (clave, fecha, cuit, nombre, cliente, vendedor, unidad)
      SELECT ${x('k')}, ${x('f')}, ${x('c')}, ${x('n')}, ${x('r')}, ${x('v')}, ${x('u')} FROM json_each(?) WHERE 1
      ON CONFLICT(clave) DO UPDATE SET fecha = excluded.fecha, cuit = excluded.cuit, nombre = excluded.nombre, cliente = excluded.cliente, vendedor = excluded.vendedor, unidad = excluded.unidad
      WHERE fecha IS NOT excluded.fecha OR cuit IS NOT excluded.cuit OR cliente IS NOT excluded.cliente OR vendedor IS NOT excluded.vendedor OR unidad IS NOT excluded.unidad`).bind(j),
    ...(saca && n?.sobran ? [db.prepare(`DELETE FROM compras_cliente WHERE ${viejas}`).bind(j, desde, hasta)] : []),
    ...(b.fin ? [db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CARGADAS, JSON.stringify({ at: now() }))] : []),
  ]);
  return { recibidas: filas.length, cambiadas: r.meta.changes ?? 0, sacadas: saca ? n?.sobran ?? 0 : 0, sin_sacar: saca ? 0 : n?.sobran ?? 0 };
}
// Hasta la primera carga completa no se marca nada: sin las compras, todos parecerían nuevos.
const hayCompras = async (db: D1Database) => !!(await db.prepare('SELECT 1 AS si FROM settings WHERE key = ?').bind(CARGADAS).first());

// ---------- El cálculo ----------

interface Pedido { id: number; props: string; alta: string; tipo: string | null; desde: string | null; de_darwin: number | null; ant_clave: string | null; ant_fecha: string | null; ant_cliente: string | null;
  ant_company_id: number | null; ant_vendedor: string | null; ant_unidad: string | null; ant_record_id: number | null; mano: string | null; mano_company_id: number | null }
interface Empresa { id: number; name: string; grupo: number | null; cuit: string | null; razon: string | null; cuits: string | null }
const de = <T,>(m: Map<number, T[]>, k: number, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const todas = async <T,>(db: D1Database, sql: string, lista: unknown[]) => (lista.length ? (await db.prepare(sql).bind(JSON.stringify(lista)).all<T>()).results : []);

// Recalcula esos pedidos (lo que no es un pedido se saltea) y escribe solo los que cambiaron. No toca `updated_at`: marcar no es trabajarlo.
export async function recalcularTipos(db: D1Database, ctx: Pick<Ctx, 'user' | 'source'> | null, ids: number[]): Promise<number> {
  if (!ids.length || !(await hayCompras(db))) return 0;
  let n = 0;
  for (let i = 0; i < ids.length; i += TANDA) n += await tanda(db, ctx, ids.slice(i, i + TANDA));
  return n;
}

async function tanda(db: D1Database, ctx: Pick<Ctx, 'user' | 'source'> | null, ids: number[]) {
  const pedidos = await todas<Pedido>(db, `SELECT r.id, r.props, date(r.created_at, '-3 hours') AS alta, t.tipo, t.desde, t.de_darwin, t.ant_clave, t.ant_fecha, t.ant_cliente, t.ant_company_id, t.ant_vendedor, t.ant_unidad, t.ant_record_id, t.mano, t.mano_company_id
    FROM json_each(?) j CROSS JOIN records r ON r.id = j.value LEFT JOIN pedido_tipo_cliente t ON t.record_id = r.id WHERE +r.object_type = 'order' AND r.archived = 0`, ids);
  if (!pedidos.length) return 0;
  // Sus empresas, las de su negocio y si vino de Darwin.
  const directas = await todas<{ id: number; tipo: string; a: number; alta: string; darwin: string | null }>(db, `SELECT a.from_id AS id, a.to_type AS tipo, a.to_id AS a, date(d.created_at, '-3 hours') AS alta,
      json_extract(d.props, '$.link_a_darwin') AS darwin
    FROM json_each(?) j CROSS JOIN associations a ON a.from_id = j.value JOIN records d ON d.id = a.to_id AND d.archived = 0 WHERE a.to_type IN ('company', 'deal')`, pedidos.map((p) => p.id));
  const negocios = directas.filter((x) => x.tipo === 'deal');
  const porNegocio = await todas<{ id: number; a: number }>(db, `SELECT a.from_id AS id, a.to_id AS a FROM json_each(?) j CROSS JOIN associations a ON a.from_id = j.value
    JOIN records c ON c.id = a.to_id AND c.archived = 0 WHERE a.to_type = 'company'`, [...new Set(negocios.map((x) => x.a))]);
  const empresasDe = new Map<number, number[]>(), consulta = new Map<number, string>();
  for (const x of directas) if (x.tipo === 'company') de(empresasDe, x.id, x.a);
  for (const x of negocios) {
    for (const y of porNegocio) if (y.id === x.a) de(empresasDe, x.id, y.a);
    if (x.darwin) consulta.set(x.id, x.alta);
  }
  for (const p of pedidos) if (p.mano_company_id) de(empresasDe, p.id, p.mano_company_id);
  // Muchos pedidos no tienen empresa ni CUIT en el Hub: el CUIT es el de su propia compra en Finnegans.
  const leidos = pedidos.map((p) => { const props = JSON.parse(p.props) as Record<string, unknown>; return { p, props, clave: clavePedido(props.pedido_finnegans), cuit: cuitDe(props.cuit), nombre: nombreDe(props.razon_social ?? props.cliente_clickup) }; });
  const suCuit = new Map((await todas<{ clave: string; cuit: string }>(db, 'SELECT c.clave, c.cuit FROM json_each(?) j CROSS JOIN compras_cliente c ON c.clave = j.value WHERE c.cuit IS NOT NULL',
    leidos.flatMap((x) => x.clave ?? []))).map((x) => [x.clave, x.cuit]));
  // Lo que no tiene CUIT toma el de las compras con ese nombre, si es uno solo (el mismo criterio que el cruce de empresas de clientes.mjs).
  const cuitPorNombre = async (l: string[]) => new Map((await todas<{ nombre: string; cuit: string }>(db, `SELECT c.nombre, MIN(c.cuit) AS cuit FROM json_each(?) j CROSS JOIN compras_cliente c ON c.nombre = j.value WHERE c.cuit IS NOT NULL
    GROUP BY c.nombre HAVING COUNT(DISTINCT c.cuit) = 1`, [...new Set(l)])).map((x) => [x.nombre, x.cuit]));
  for (const x of leidos) x.cuit ??= suCuit.get(x.clave ?? '') ?? null;
  const delNombre = await cuitPorNombre(leidos.flatMap((x) => (x.cuit ? [] : x.nombre ?? [])));
  for (const x of leidos) x.cuit ??= delNombre.get(x.nombre ?? '') ?? null;
  // Con ese CUIT, el pedido sin empresa asociada llega a la suya, y por ella a su grupo.
  const conEmpresa = new Set(directas.filter((x) => x.tipo === 'company').map((x) => x.id)), porCuitDe = new Map<number, number>();
  const duenas = new Map((await todas<{ cuit: string; id: number }>(db, `SELECT z.cuit, z.company_id AS id FROM json_each(?) j CROSS JOIN razones_sociales z ON z.cuit = j.value
    JOIN records c ON c.id = z.company_id AND c.archived = 0`, [...new Set(leidos.flatMap((x) => (conEmpresa.has(x.p.id) ? [] : x.cuit ?? [])))])).map((x) => [x.cuit, x.id]));
  // Si no está entre las razones sociales, el CUIT cargado en la empresa (como empresaDelCuit de razones.ts).
  const limpio = "replace(replace(replace(COALESCE(json_extract(props, '$.cuit'), ''), '-', ''), ' ', ''), '.', '')";
  for (const x of await todas<{ cuit: string; id: number }>(db, `SELECT ${limpio} AS cuit, MIN(id) AS id FROM records WHERE object_type = 'company' AND archived = 0 AND ${limpio} IN (SELECT value FROM json_each(?)) GROUP BY 1`,
    [...new Set(leidos.flatMap((x) => (conEmpresa.has(x.p.id) || !x.cuit || duenas.has(x.cuit) ? [] : [x.cuit])))])) duenas.set(x.cuit, x.id);
  for (const { p, cuit } of leidos) {
    const e = conEmpresa.has(p.id) ? undefined : duenas.get(cuit ?? '');
    if (e) { de(empresasDe, p.id, e); porCuitDe.set(p.id, e); }
  }
  // Esas empresas y las de sus grupos, con cada CUIT y cada nombre con que compran.
  const suyas = [...new Set([...empresasDe.values()].flat())];
  const empresas = await todas<Empresa>(db, `SELECT r.id, r.name, g.grupo_id AS grupo, json_extract(r.props, '$.cuit') AS cuit, json_extract(r.props, '$.razon_social') AS razon,
      (SELECT json_group_array(z.cuit) FROM razones_sociales z WHERE z.company_id = r.id) AS cuits
    FROM (SELECT value AS id FROM json_each(?1) UNION SELECT q.company_id FROM json_each(?1) j CROSS JOIN grupo_empresas g ON g.company_id = j.value JOIN grupo_empresas q ON q.grupo_id = g.grupo_id) x
      CROSS JOIN records r ON r.id = x.id LEFT JOIN grupo_empresas g ON g.company_id = r.id WHERE r.archived = 0`, suyas);
  const porId = new Map(empresas.map((e) => [e.id, e])), delGrupo = new Map<number, number[]>();
  for (const e of empresas) if (e.grupo != null) de(delGrupo, e.grupo, e.id);
  const claves = new Map(empresas.map((e) => [e.id, { cuits: [...new Set([cuitDe(e.cuit), ...(JSON.parse(e.cuits ?? '[]') as string[]).map(cuitDe)].filter((x): x is string => !!x))],
    nombres: [...new Set([nombreDe(e.razon), nombreDe(e.name)].filter((x): x is string => !!x))] }]));
  const datos = leidos.map(({ p, props, cuit, nombre }) => {
    const propias = [...new Set(empresasDe.get(p.id) ?? [])].filter((x) => porId.has(x));
    const juntas = [...new Set(propias.flatMap((x) => { const g = porId.get(x)!.grupo; return g == null ? [x] : delGrupo.get(g)!; }))];
    return { p, props, propias, juntas, mias: [...directas.filter((x) => x.id === p.id && x.tipo === 'company').map((x) => x.a), ...(porCuitDe.has(p.id) ? [porCuitDe.get(p.id)!] : [])], cuit, nombre };
  });
  // La empresa sin CUIT, igual que el pedido.
  const unico = await cuitPorNombre([...claves.values()].filter((k) => !k.cuits.length).flatMap((k) => k.nombres));
  for (const k of claves.values()) if (!k.cuits.length) k.cuits = [...new Set(k.nombres.flatMap((x) => unico.get(x) ?? []))];
  type Fila = Compra & { cuit: string | null; nombre: string };
  const campos = 'c.clave, c.fecha, c.cuit, c.nombre, c.cliente, c.vendedor, c.unidad';
  const cuits = [...new Set([...[...claves.values()].flatMap((k) => k.cuits), ...datos.flatMap((d) => d.cuit ?? [])])];
  const nombres = [...new Set([...[...claves.values()].flatMap((k) => k.nombres), ...datos.flatMap((d) => d.nombre ?? [])])];
  const [porCuit, porNombre, delHub] = await Promise.all([
    todas<Fila>(db, `SELECT ${campos} FROM json_each(?) j CROSS JOIN compras_cliente c ON c.cuit = j.value`, cuits),
    // Por nombre, solo lo que no tiene CUIT: dos empresas distintas se pueden llamar igual.
    todas<Fila>(db, `SELECT ${campos} FROM json_each(?) j CROSS JOIN compras_cliente c ON c.nombre = j.value WHERE c.cuit IS NULL`, nombres),
    // Los pedidos del Hub de esas empresas: los de hoy, que la carga de la mañana todavía no trajo, y los anulados, que no cuentan.
    todas<{ id: number; empresa: number; fecha: string; clave: string | null; cliente: string | null; vendedor: string | null; unidad: string | null; etapa: string | null; clase: string | null }>(db, `SELECT o.id, a.from_id AS empresa,
        COALESCE(substr(json_extract(o.props, '$.fecha_pedido'), 1, 10), date(o.created_at, '-3 hours')) AS fecha, json_extract(o.props, '$.pedido_finnegans') AS clave, COALESCE(json_extract(o.props, '$.razon_social'), o.name) AS cliente,
        u.name AS vendedor, json_extract(o.props, '$.unidad_de_negocio') AS unidad, json_extract(o.props, '$.hs_pipeline_stage') AS etapa, json_extract(o.props, '$.tipo_de_pedido') AS clase
      FROM json_each(?) j CROSS JOIN associations a ON a.from_id = j.value AND a.to_type = 'order' CROSS JOIN records o ON o.id = a.to_id AND o.archived = 0 LEFT JOIN users u ON u.id = o.owner_id`, empresas.map((e) => e.id)),
  ]);
  const noCuentan = new Set<string>(), idDe = new Map<string, number>(), hub = new Map<number, Compra[]>(), xCuit = new Map<string, Fila[]>(), xNombre = new Map<string, Fila[]>();
  for (const f of porCuit) xCuit.set(f.cuit!, [...(xCuit.get(f.cuit!) ?? []), f]);
  for (const f of porNombre) xNombre.set(f.nombre, [...(xNombre.get(f.nombre) ?? []), f]);
  for (const o of delHub) {
    const clave = clavePedido(o.clave) ?? `#${o.id}`;
    idDe.set(clave, o.id);
    if (o.etapa === ORDER_ANULADO || esBeneficio(o.clase)) noCuentan.add(clave);
    else de(hub, o.empresa, { clave, fecha: o.fecha, cliente: o.cliente ?? '', vendedor: o.vendedor, unidad: UNIDAD[o.unidad ?? ''] ?? o.unidad, company_id: o.empresa });
  }
  const cambios: Array<Record<string, unknown>> = [];
  for (const { p, props, propias, juntas, mias, cuit, nombre } of datos) {
    const clave = clavePedido(props.pedido_finnegans) ?? `#${p.id}`;
    // Un pedido anulado o de Beneficios al personal no lleva marca.
    const fuera = props.hs_pipeline_stage === ORDER_ANULADO || esBeneficio(props.tipo_de_pedido);
    const delPedido = FECHA.test(String(props.fecha_pedido ?? '').slice(0, 10)) ? String(props.fecha_pedido).slice(0, 10) : p.alta;
    // Si vino de Darwin se mira el día en que consultó: lo que compró después es fruto de esa consulta.
    const desde = consulta.has(p.id) && consulta.get(p.id)! < delPedido ? consulta.get(p.id)! : delPedido;
    const compras: Compra[] = [];
    // Primero las de Finnegans, que traen quién vendió; si la misma compra está en el Hub, vale la de Finnegans.
    const sumar = (l: Compra[] | undefined, company: number | null) => { for (const c of l ?? []) if (c.clave !== clave && !noCuentan.has(c.clave)) compras.push({ ...c, company_id: company }); };
    for (const e of juntas) { for (const k of claves.get(e)!.cuits) sumar(xCuit.get(k), e); for (const k of claves.get(e)!.nombres) sumar(xNombre.get(k), e); }
    if (cuit) sumar(xCuit.get(cuit), null);
    if (nombre) sumar(xNombre.get(nombre), null);
    for (const e of juntas) sumar(hub.get(e), e);
    const { tipo, anterior: a } = clasificar(desde, compras, !!(propias.length || cuit || nombre));
    const darwin = consulta.has(p.id) ? 1 : 0, antId = a ? idDe.get(a.clave) ?? null : null;
    const vale = p.mano ?? tipo, otra = a && a.company_id != null ? (mias.includes(a.company_id) ? null : porId.get(a.company_id)!.name) : null;
    const quiere: Record<string, string | null> = fuera ? Object.fromEntries(CAMPOS.map((k) => [k, null])) : {
      tipo_de_cliente: vale, tipo_de_cliente_a_mano: p.mano ? 'true' : null, compra_anterior: a?.fecha ?? null, compra_anterior_de: otra, lo_atendia: a ? [a.vendedor, a.unidad].filter(Boolean).join(' · ') || null : null, vino_de_darwin: darwin ? 'true' : 'false' };
    const igualProps = CAMPOS.every((k) => (props[k] ?? null) === quiere[k]);
    const igualFila = p.tipo === tipo && p.desde === desde && p.de_darwin === darwin && p.ant_clave === (a?.clave ?? null) && p.ant_fecha === (a?.fecha ?? null) && p.ant_cliente === (a?.cliente ?? null)
      && p.ant_company_id === (a?.company_id ?? null) && p.ant_vendedor === (a?.vendedor ?? null) && p.ant_unidad === (a?.unidad ?? null) && p.ant_record_id === antId;
    if (igualProps && igualFila) continue;
    cambios.push({ id: p.id, props: quiere, tipo, desde, darwin, clave: a?.clave ?? null, fecha: a?.fecha ?? null, cliente: a?.cliente ?? null, empresa: a?.company_id ?? null, vendedor: a?.vendedor ?? null, unidad: a?.unidad ?? null, pedido: antId });
  }
  if (!cambios.length) return 0;
  const j = JSON.stringify(cambios), x = (k: string) => `json_extract(j.value, '$.${k}')`;
  await db.batch([
    db.prepare(`INSERT INTO pedido_tipo_cliente (record_id, tipo, desde, de_darwin, ant_clave, ant_fecha, ant_cliente, ant_company_id, ant_vendedor, ant_unidad, ant_record_id)
      SELECT ${['id', 'tipo', 'desde', 'darwin', 'clave', 'fecha', 'cliente', 'empresa', 'vendedor', 'unidad', 'pedido'].map(x).join(', ')} FROM json_each(?) j WHERE 1
      ON CONFLICT(record_id) DO UPDATE SET tipo = excluded.tipo, desde = excluded.desde, de_darwin = excluded.de_darwin, ant_clave = excluded.ant_clave, ant_fecha = excluded.ant_fecha,
        ant_cliente = excluded.ant_cliente, ant_company_id = excluded.ant_company_id, ant_vendedor = excluded.ant_vendedor, ant_unidad = excluded.ant_unidad, ant_record_id = excluded.ant_record_id`).bind(j),
    // La primera marca no es un cambio; las siguientes quedan en el historial del pedido.
    db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source)
      SELECT r.id, 'tipo_de_cliente', json_extract(r.props, '$.tipo_de_cliente'), ${x('props.tipo_de_cliente')}, ?2, ?3, ?4 FROM json_each(?1) j CROSS JOIN records r ON r.id = ${x('id')}
      WHERE json_extract(r.props, '$.tipo_de_cliente') IS NOT NULL AND json_extract(r.props, '$.tipo_de_cliente') IS NOT ${x('props.tipo_de_cliente')}`).bind(j, now(), ctx?.user.id ?? null, ctx?.source ?? 'finnegans'),
    db.prepare(`UPDATE records AS r SET props = json_patch(r.props, (SELECT ${x('props')} FROM json_each(?1) j WHERE ${x('id')} = r.id))
      WHERE r.id IN (SELECT ${x('id')} FROM json_each(?1) j)`).bind(j),
  ]);
  return cambios.length;
}
const UNIDAD: Record<string, string> = { 'FORMAS SHOP': 'Formas Shop', CORPORATE: 'Corporate', 'NO ESTRÉS': 'NoEstres' };

// Todos, de a 300 por llamada (scripts/clientes.mjs, después de cargar las compras). Devuelve desde dónde seguir.
export async function recalcularTodos(db: D1Database, despues: number) {
  const { results } = await db.prepare("SELECT id FROM records WHERE object_type = 'order' AND archived = 0 AND id > ? ORDER BY id LIMIT 300").bind(despues || 0).all<{ id: number }>();
  const cambiados = await recalcularTipos(db, null, results.map((r) => r.id));
  return { revisados: results.length, cambiados, despues: results.length === 300 ? results[299].id : null };
}

// Cambió el grupo de esas empresas: sus pedidos y los de las que ahora están con ellas.
export async function recalcularDeEmpresas(db: D1Database, ctx: Ctx, empresas: number[]) {
  const ids = await todas<{ id: number }>(db, `SELECT DISTINCT a.to_id AS id FROM (SELECT value AS id FROM json_each(?1) UNION
      SELECT q.company_id FROM json_each(?1) j CROSS JOIN grupo_empresas g ON g.company_id = j.value JOIN grupo_empresas q ON q.grupo_id = g.grupo_id) e
    CROSS JOIN associations a ON a.from_id = e.id AND a.to_type = 'order' ORDER BY a.to_id DESC LIMIT 1500`, empresas);
  return recalcularTipos(db, ctx, ids.map((x) => x.id));
}

// ---------- Verlo y corregirlo ----------

export async function verTipo(db: D1Database, user: User, id: number, puede: boolean) {
  const t = await db.prepare(`SELECT t.*, json_extract(r.props, '$.tipo_de_cliente') AS vale, c.name AS ant_empresa, m.name AS mano_empresa, u.name AS mano_quien, json_extract(r.props, '$.compra_anterior_de') AS otra
    FROM records r JOIN pedido_tipo_cliente t ON t.record_id = r.id LEFT JOIN records c ON c.id = t.ant_company_id LEFT JOIN records m ON m.id = t.mano_company_id LEFT JOIN users u ON u.id = t.mano_user_id
    WHERE r.id = ?`).bind(id).first<Record<string, any>>();
  if (!t?.vale) return { tipo: null, puede: false };
  // El link al pedido anterior, solo si esa persona lo puede ver.
  const ant = t.ant_record_id ? await db.prepare(`SELECT r.id FROM records r WHERE r.id = ? AND r.archived = 0 AND ${visibleSql('r', user)}`).bind(t.ant_record_id).first<{ id: number }>() : null;
  return {
    tipo: t.vale as Tipo, automatico: t.tipo as Tipo, desde: t.desde as string, vino_de_darwin: !!t.de_darwin, puede,
    anterior: t.ant_fecha ? { fecha: t.ant_fecha as string, dias: dias(t.ant_fecha, t.desde), pedido: /^PEDVTA/.test(t.ant_clave) ? String(t.ant_clave).split(' - ')[1] : null, pedido_id: ant?.id ?? null,
      empresa: (t.ant_empresa ?? t.ant_cliente) as string, empresa_id: t.ant_company_id as number | null, otra: !!t.otra, vendedor: t.ant_vendedor as string | null, unidad: t.ant_unidad as string | null } : null,
    a_mano: t.mano ? { motivo: t.mano_motivo as string, empresa: t.mano_empresa as string | null, quien: t.mano_quien as string | null, at: t.mano_at as string } : null,
  };
}

// { tipo, motivo, empresa_id? } lo corrige; { automatico: true } vuelve a lo que calcula el Hub. `empresaOk` revisa que vea esa empresa.
export async function corregirTipo(db: D1Database, ctx: Ctx, id: number, b: Record<string, unknown>, empresaOk: (id: number) => Promise<unknown>) {
  if (!(await db.prepare("SELECT 1 AS si FROM pedido_tipo_cliente t JOIN records r ON r.id = t.record_id WHERE t.record_id = ? AND json_extract(r.props, '$.tipo_de_cliente') IS NOT NULL").bind(id).first())) {
    throw new HttpError(409, 'Este pedido no lleva tipo de cliente: está anulado, es de Beneficios al personal o el Hub todavía no lo calculó.');
  }
  if (b.automatico === true) {
    await db.prepare('UPDATE pedido_tipo_cliente SET mano = NULL, mano_motivo = NULL, mano_company_id = NULL, mano_user_id = NULL, mano_at = NULL WHERE record_id = ?').bind(id).run();
  } else {
    const motivo = String(b.motivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), empresa = b.empresa_id == null ? null : Number(b.empresa_id);
    if (!(TIPOS as readonly unknown[]).includes(b.tipo)) throw new HttpError(400, `\`tipo\` es ${TIPOS.join(', ')}.`);
    if (!motivo) throw new HttpError(400, 'Falta el motivo: por qué es ese tipo de cliente.');
    if (empresa != null && b.tipo === 'Nuevo') throw new HttpError(400, 'Un cliente nuevo no lleva empresa que ya compraba.');
    if (empresa != null) await empresaOk(empresa);
    await db.prepare('UPDATE pedido_tipo_cliente SET mano = ?, mano_motivo = ?, mano_company_id = ?, mano_user_id = ?, mano_at = ? WHERE record_id = ?').bind(b.tipo as string, motivo, empresa, ctx.user.id, now(), id).run();
  }
  await recalcularTipos(db, ctx, [id]);
}
