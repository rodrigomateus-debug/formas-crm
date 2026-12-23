import { EMPRESA } from '../empresa';
import type { Ctx, User } from './env';
import { HttpError } from './env';
import { Meta } from './meta';
import { buildWhere, type Filter } from './records';
import { esMarketing } from './alcance';
import { DOMINIOS_FORMAS, tieneRelacionSql } from './relacion';
import { normEmail, darPermisos, puedeCambiarMarketing, quitarPermisos, temasConfig, validarPermisoImportacion } from './marketing';

// Email marketing, parte 3 (docs/EMAIL-MARKETING.md, SEG-01 a SEG-06): segmentos y listas.
//
// No es una base aparte: un segmento dinámico es una regla con los mismos filtros Y/O de las listas del CRM (datos del
// contacto, de su empresa, etiquetas, unidad, tipo de relación) y se recalcula cada vez; una lista fija guarda a mano
// quiénes están (se cargan desde la lista de contactos, con «Agregar a una lista», o pegando mails).
//
// Al contar (y después al mandar) se aplican siempre, sin poder sacarlas, las exclusiones de la ley y del proveedor
// (SEG-03): sin mail, en la supresión, en pausa, sin permiso y sin permiso para el tema del envío. Las otras son a elección
// de cada segmento (SEG-04): internos de Formas, con un negocio abierto y los que están en otro segmento o lista (la
// competencia, por ejemplo, va en una lista y se excluye). «Recibió un mail en los últimos N días» llega con las campañas.
//
// Quién: los ven, arman y cuentan Admin y Marketing (Solo mira, solo ve). Nadie más.

export interface Exclusiones { internos?: boolean; negocio_abierto?: boolean; segmentos?: number[] }
export interface Regla { groups: Filter[][] }
type Tipo = 'dinamico' | 'fijo';
interface FilaSegmento {
  id: number; nombre: string; descripcion: string; tipo: Tipo; regla: string; exclusiones: string; sistema: number;
  user_id: number | null; created_at: string; updated_at: string; archivado_at: string | null;
}

export const MOTIVOS_EXCLUSION = ['sin_email', 'suprimido', 'pausa', 'sin_permiso', 'sin_tema', 'interno', 'negocio_abierto', 'otro_segmento'] as const;
export type MotivoExclusion = (typeof MOTIVOS_EXCLUSION)[number];
const MAX_MAILS = 5000;

const puedeVer = (u: User) => u.role === 'admin' || esMarketing(u);
function asegurarVer(u: User) { if (!puedeVer(u)) throw new HttpError(403, 'Los segmentos son de Marketing y los administradores.'); }
function asegurarArmar(u: User) {
  asegurarVer(u);
  if (u.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.');
}

const parse = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };
const aSegmento = (r: FilaSegmento & { quien?: string | null; miembros?: number }) => ({
  ...r, sistema: !!r.sistema, regla: parse<Regla>(r.regla, { groups: [] }), exclusiones: parse<Exclusiones>(r.exclusiones, {}),
});

async function fila(db: D1Database, id: number) {
  const r = await db.prepare('SELECT * FROM mk_segmentos WHERE id = ? AND archivado_at IS NULL').bind(id).first<FilaSegmento>();
  if (!r) throw new HttpError(404, 'Ese segmento no existe.');
  return r;
}

export async function listarSegmentos(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare(`SELECT s.*, u.name AS quien,
      (SELECT COUNT(*) FROM mk_segmento_contactos m JOIN records r ON r.id = m.contact_id AND r.archived = 0 WHERE m.segmento_id = s.id) AS miembros
    FROM mk_segmentos s LEFT JOIN users u ON u.id = s.user_id WHERE s.archivado_at IS NULL ORDER BY s.sistema DESC, s.nombre COLLATE NOCASE`)
    .all<FilaSegmento & { quien: string | null; miembros: number }>();
  return { segmentos: results.map(aSegmento) };
}

export async function verSegmento(db: D1Database, ctx: Ctx, id: number) {
  asegurarVer(ctx.user);
  return aSegmento(await fila(db, id));
}

// ---------- Guardar ----------

function limpiarRegla(regla: unknown): Regla {
  const groups = Array.isArray((regla as Regla)?.groups) ? (regla as Regla).groups : [];
  return { groups: groups.map((g) => (Array.isArray(g) ? g.filter((f) => f && typeof f.prop === 'string' && f.prop) : [])).filter((g) => g.length) };
}
function limpiarExclusiones(e: unknown, propio?: number): Exclusiones {
  const x = (e ?? {}) as Exclusiones;
  const segs = [...new Set((Array.isArray(x.segmentos) ? x.segmentos : []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== propio))];
  return { internos: !!x.internos, negocio_abierto: !!x.negocio_abierto, segmentos: segs };
}

export interface CuerpoSegmento { nombre?: string; descripcion?: string; tipo?: string; regla?: unknown; exclusiones?: unknown }
export async function guardarSegmento(db: D1Database, ctx: Ctx, id: number | null, body: CuerpoSegmento) {
  asegurarArmar(ctx.user);
  const antes = id ? await fila(db, id) : null;
  const nombre = String(body.nombre ?? antes?.nombre ?? '').trim();
  if (!nombre) throw new HttpError(400, 'Ponele un nombre.');
  const tipo = (antes?.tipo ?? body.tipo) as Tipo;
  if (!['dinamico', 'fijo'].includes(tipo)) throw new HttpError(400, 'Elegí si es un segmento (se actualiza solo) o una lista fija.');
  const regla = tipo === 'dinamico' ? limpiarRegla(body.regla ?? parse(antes?.regla, {})) : { groups: [] };
  if (tipo === 'dinamico' && !regla.groups.length) throw new HttpError(400, 'Un segmento necesita al menos un filtro.');
  // Que la regla se pueda armar (propiedades y operadores que existen): si no, error ahora y no al contar.
  if (tipo === 'dinamico') await buildWhere(new Meta(db), ctx, 'contact', { groups: regla.groups });
  const excl = limpiarExclusiones(body.exclusiones ?? parse(antes?.exclusiones, {}), id ?? undefined);
  if (excl.segmentos?.length) {
    const { results } = await db.prepare('SELECT id FROM mk_segmentos WHERE archivado_at IS NULL AND id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(excl.segmentos)).all<{ id: number }>();
    if (results.length !== excl.segmentos.length) throw new HttpError(409, 'Falta una lista de exclusión. Revisá las exclusiones antes de guardar.');
  }
  const dup = await db.prepare('SELECT id FROM mk_segmentos WHERE archivado_at IS NULL AND nombre = ? COLLATE NOCASE AND id != ?').bind(nombre, id ?? 0).first();
  if (dup) throw new HttpError(409, `Ya hay un segmento o lista que se llama «${nombre}».`);
  const descripcion = String(body.descripcion ?? antes?.descripcion ?? '').trim();
  const ts = new Date().toISOString();
  if (antes) {
    await db.prepare('UPDATE mk_segmentos SET nombre = ?, descripcion = ?, regla = ?, exclusiones = ?, updated_at = ? WHERE id = ?')
      .bind(nombre, descripcion, JSON.stringify(regla), JSON.stringify(excl), ts, antes.id).run();
    return verSegmento(db, ctx, antes.id);
  }
  const r = await db.prepare('INSERT INTO mk_segmentos (nombre, descripcion, tipo, regla, exclusiones, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(nombre, descripcion, tipo, JSON.stringify(regla), JSON.stringify(excl), ctx.user.id, ts, ts).first<{ id: number }>();
  return verSegmento(db, ctx, r!.id);
}

// Se archiva (no se borra: las campañas van a guardar a qué segmento se mandaron). «Activos» no se borra.
export async function borrarSegmento(db: D1Database, ctx: Ctx, id: number) {
  asegurarArmar(ctx.user);
  const s = await fila(db, id);
  if (s.sistema) throw new HttpError(400, `«${s.nombre}» viene con el Hub y no se borra; se puede cambiar su regla.`);
  // No cambiar la audiencia de una campaña ya revisada. La comprobación y el archivo son atómicos.
  const r = await db.prepare(`UPDATE mk_segmentos SET archivado_at = ?1 WHERE id = ?2 AND NOT EXISTS (
    SELECT 1 FROM mk_campanas c JOIN mk_segmentos s ON s.id = c.segmento_id
    WHERE c.archivado_at IS NULL AND c.estado IN ('en_revision', 'aprobada', 'programada')
      AND (s.id = ?2 OR EXISTS (SELECT 1 FROM json_each(s.exclusiones, '$.segmentos') WHERE value = ?2))
  )`).bind(new Date().toISOString(), id).run();
  if (!r.meta.changes) throw new HttpError(409, 'Una campaña en revisión, aprobada o programada usa esta lista o la excluye. Cambiá la campaña antes de borrarla.');
  return { ok: true };
}

// ---------- Listas fijas ----------

async function listaFija(db: D1Database, id: number) {
  const s = await fila(db, id);
  if (s.tipo !== 'fijo') throw new HttpError(400, `«${s.nombre}» es un segmento: entran solos los que cumplen la regla.`);
  return s;
}

// Agregar por id (desde la lista de contactos) o por mail (pegados). Solo contactos que la persona ve.
export async function agregarALista(db: D1Database, ctx: Ctx, id: number, body: { ids?: unknown[]; emails?: unknown[] }) {
  asegurarArmar(ctx.user);
  await listaFija(db, id);
  const ids = [...new Set((body.ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const emails = [...new Set((body.emails ?? []).map(normEmail).filter(Boolean))];
  if (ids.length + emails.length > MAX_MAILS) throw new HttpError(400, `Hasta ${MAX_MAILS.toLocaleString('es-AR')} por vez.`);
  const meta = new Meta(db);
  const { whereSql, binds } = await buildWhere(meta, ctx, 'contact', {});
  const encontrados = new Map<number, string>();
  if (ids.length) {
    const { results } = await db.prepare(`SELECT r.id, LOWER(r.email) AS email FROM records r WHERE ${whereSql} AND r.id IN (SELECT value FROM json_each(?))`)
      .bind(...binds, JSON.stringify(ids)).all<{ id: number; email: string | null }>();
    for (const r of results) encontrados.set(r.id, r.email ?? '');
  }
  const porMail = new Set<string>();
  for (let i = 0; i < emails.length; i += 500) {
    const { results } = await db.prepare(`SELECT r.id, LOWER(r.email) AS email FROM records r WHERE ${whereSql} AND LOWER(r.email) IN (SELECT value FROM json_each(?))`)
      .bind(...binds, JSON.stringify(emails.slice(i, i + 500))).all<{ id: number; email: string }>();
    for (const r of results) { encontrados.set(r.id, r.email); porMail.add(r.email); }
  }
  const todos = [...encontrados.keys()];
  const ya = new Set<number>();
  for (let i = 0; i < todos.length; i += 500) {
    const { results } = await db.prepare('SELECT contact_id FROM mk_segmento_contactos WHERE segmento_id = ? AND contact_id IN (SELECT value FROM json_each(?))')
      .bind(id, JSON.stringify(todos.slice(i, i + 500))).all<{ contact_id: number }>();
    for (const r of results) ya.add(r.contact_id);
  }
  const nuevos = todos.filter((c) => !ya.has(c));
  const ts = new Date().toISOString();
  const stmts = nuevos.map((c) => db.prepare('INSERT OR IGNORE INTO mk_segmento_contactos (segmento_id, contact_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind(id, c, ctx.user.id, ts));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  if (nuevos.length) await db.prepare('UPDATE mk_segmentos SET updated_at = ? WHERE id = ?').bind(ts, id).run();
  return {
    agregados: nuevos.length,
    ya_estaban: ya.size,
    no_encontrados: [...ids.filter((c) => !encontrados.has(c)).map(String), ...emails.filter((e) => !porMail.has(e))],
  };
}

export async function quitarDeLista(db: D1Database, ctx: Ctx, id: number, ids: unknown[]) {
  asegurarArmar(ctx.user);
  await listaFija(db, id);
  const lista = [...new Set((ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!lista.length) return { quitados: 0 };
  const r = await db.prepare('DELETE FROM mk_segmento_contactos WHERE segmento_id = ? AND contact_id IN (SELECT value FROM json_each(?))')
    .bind(id, JSON.stringify(lista)).run();
  return { quitados: r.meta.changes ?? 0 };
}

// Las listas fijas en las que está un contacto (para su ficha).
export async function listasDeContacto(db: D1Database, contactId: number) {
  const { results } = await db.prepare(`SELECT s.id, s.nombre FROM mk_segmento_contactos m JOIN mk_segmentos s ON s.id = m.segmento_id AND s.archivado_at IS NULL
    WHERE m.contact_id = ? ORDER BY s.nombre COLLATE NOCASE`).bind(contactId).all<{ id: number; nombre: string }>();
  return results;
}

// ---------- Contar (SEG-05) ----------

// Quiénes son, sin exclusiones: los que cumplen la regla o están en la lista, entre los contactos que la persona ve.
async function candidatos(meta: Meta, ctx: Ctx, tipo: Tipo, regla: Regla, id: number | null) {
  if (tipo === 'dinamico') {
    if (!regla.groups.length) throw new HttpError(400, 'Un segmento necesita al menos un filtro.');
    return buildWhere(meta, ctx, 'contact', { groups: regla.groups });
  }
  if (!id) return { whereSql: '0', binds: [] as unknown[] };
  const w = await buildWhere(meta, ctx, 'contact', {});
  return { whereSql: `${w.whereSql} AND r.id IN (SELECT contact_id FROM mk_segmento_contactos WHERE segmento_id = ?)`, binds: [...w.binds, id] };
}

// Lo de otro segmento como condición sobre `r` (para excluirlo). Sin la visibilidad: excluir de más nunca le manda a nadie.
async function condicionDe(db: D1Database, meta: Meta, ctx: Ctx, segId: number, binds: unknown[]) {
  const s = await db.prepare('SELECT * FROM mk_segmentos WHERE id = ? AND archivado_at IS NULL').bind(segId).first<FilaSegmento>();
  if (!s) throw new HttpError(409, 'Falta una lista de exclusión. Revisá el segmento antes de enviar.');
  if (s.tipo === 'fijo') { binds.push(s.id); return 'r.id IN (SELECT contact_id FROM mk_segmento_contactos WHERE segmento_id = ?)'; }
  const regla = parse<Regla>(s.regla, { groups: [] });
  if (!regla.groups.length) throw new HttpError(409, 'El segmento de exclusión no tiene filtros.');
  const w = await buildWhere(meta, ctx, 'contact', { groups: regla.groups });
  binds.push(...w.binds);
  return `(${w.whereSql})`;
}

// Negocio abierto del contacto o de su empresa. Son dos EXISTS que arrancan por associations_from (CROSS JOIN fija ese
// orden): con un OR adentro, SQLite recorría todos los negocios abiertos por cada contacto (~1,4 M filas leídas para la
// campaña 1 el 21/12/2026) y Cloudflare frenaba la base («D1 DB is overloaded… within a 10 second window»).
const DEAL_ABIERTO = `CROSS JOIN records d ON d.id = an.to_id AND d.archived = 0 AND d.object_type = 'deal'
  CROSS JOIN stages st ON st.id = d.stage_id AND st.is_closed = 0`;
const NEGOCIO_ABIERTO = `(EXISTS (SELECT 1 FROM associations an ${DEAL_ABIERTO} WHERE an.from_id = r.id AND an.to_type = 'deal')
  OR EXISTS (SELECT 1 FROM associations ac CROSS JOIN associations an ON an.from_id = ac.to_id AND an.to_type = 'deal' ${DEAL_ABIERTO}
    WHERE ac.from_id = r.id AND ac.to_type = 'company'))`;

export interface PedidoConteo { segmento_id?: number; tipo?: string; regla?: unknown; exclusiones?: unknown; tema?: string; ver?: string; limite?: number }
// La consulta de quiénes entran y por qué no los otros (una fila por contacto: id, name, em, motivo). La usan el conteo y
// las campañas, al arrancar el envío, para que lo que se ve al contar sea lo que se manda.
export async function consultaSegmento(db: D1Database, ctx: Ctx, body: PedidoConteo, precargado?: FilaSegmento) {
  asegurarVer(ctx.user);
  const meta = new Meta(db);
  const guardado = precargado ?? (body.segmento_id ? await fila(db, Number(body.segmento_id)) : null);
  const tipo = (guardado?.tipo ?? body.tipo ?? 'dinamico') as Tipo;
  const regla = body.regla !== undefined ? limpiarRegla(body.regla) : parse<Regla>(guardado?.regla, { groups: [] });
  const excl = limpiarExclusiones(body.exclusiones !== undefined ? body.exclusiones : parse(guardado?.exclusiones, {}), guardado?.id);
  const tema = String(body.tema ?? '').trim();
  if (tema && !(await temasConfig(db)).some((t) => t.clave === tema)) throw new HttpError(400, 'Ese tema no existe.');

  // El motivo de cada uno es el primero que le toca, en este orden.
  const caseBinds: unknown[] = [];
  const cuando: string[] = [
    "WHEN r.email IS NULL OR TRIM(r.email) = '' THEN 'sin_email'",
    "WHEN s.email IS NOT NULL THEN 'suprimido'",
    "WHEN e.estado = 'pausa' THEN 'pausa'",
    "WHEN COALESCE(e.estado, 'sin_permiso') != 'puede_recibir' THEN 'sin_permiso'",
  ];
  if (tema) { cuando.push("WHEN NOT EXISTS (SELECT 1 FROM json_each(COALESCE(e.temas, '[]')) WHERE value = ?) THEN 'sin_tema'"); caseBinds.push(tema); }
  if (excl.internos) {
    cuando.push(`WHEN SUBSTR(LOWER(TRIM(r.email)), INSTR(TRIM(r.email), '@') + 1) IN (${DOMINIOS_FORMAS.map(() => '?').join(', ')})
      OR ${tieneRelacionSql('r', 'equipo')} THEN 'interno'`);
    caseBinds.push(...DOMINIOS_FORMAS);
  }
  if (excl.negocio_abierto) cuando.push(`WHEN ${NEGOCIO_ABIERTO} THEN 'negocio_abierto'`);
  const otros: Array<{ id: number; nombre: string }> = [];
  for (const sid of excl.segmentos ?? []) {
    const c = await condicionDe(db, meta, ctx, sid, caseBinds);
    cuando.push(`WHEN ${c} THEN 'otro_segmento'`);
    const n = await db.prepare('SELECT nombre FROM mk_segmentos WHERE id = ?').bind(sid).first<{ nombre: string }>();
    otros.push({ id: sid, nombre: n?.nombre ?? '' });
  }
  const { whereSql, binds } = await candidatos(meta, ctx, tipo, regla, guardado?.id ?? null);
  const base = `SELECT r.id, r.name, LOWER(TRIM(r.email)) AS em, CASE ${cuando.join(' ')} ELSE 'entra' END AS motivo
    FROM records r LEFT JOIN mk_supresion s ON s.email = LOWER(TRIM(r.email)) LEFT JOIN mk_estado e ON e.contact_id = r.id
    WHERE ${whereSql}`;
  return { base, binds: [...caseBinds, ...binds], otros };
}

// Solo los totales que se ven en la lista, sin ordenar ni traer una muestra de contactos por fila.
export async function conteosSegmentos(db: D1Database, ctx: Ctx, ids: number[]) {
  asegurarVer(ctx.user);
  if (!Array.isArray(ids) || ids.length > 6 || !ids.every(Number.isSafeInteger)) throw new HttpError(400, 'Hasta seis segmentos por consulta.');
  const { results } = await db.prepare('SELECT * FROM mk_segmentos WHERE archivado_at IS NULL AND id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids)).all<FilaSegmento>();
  const consultas: D1PreparedStatement[] = [];
  const conteos: Record<number, number | null> = Object.fromEntries(ids.map((id) => [id, null]));
  for (const s of results) {
    try {
      const { base, binds } = await consultaSegmento(db, ctx, {}, s);
      consultas.push(db.prepare(`SELECT ? AS id, COUNT(DISTINCT em) AS n FROM (${base}) WHERE motivo = 'entra'`).bind(s.id, ...binds));
    } catch (e) {
      if (!(e instanceof HttpError) || e.status >= 500) throw e;
    }
  }
  if (consultas.length) {
    for (const r of await db.batch<{ id: number; n: number }>(consultas)) {
      const { id, n } = r.results[0];
      conteos[id] = n;
    }
  }
  return { conteos };
}

export async function contarSegmento(db: D1Database, ctx: Ctx, body: PedidoConteo) {
  const { base, binds: todos, otros } = await consultaSegmento(db, ctx, body);
  const ver = body.ver && [...MOTIVOS_EXCLUSION, 'entra'].includes(body.ver) ? body.ver : 'entra';
  const limite = Math.min(Math.max(Number(body.limite) || 50, 1), 200);
  const [conteo, muestra] = await db.batch([
    db.prepare(`SELECT motivo, COUNT(*) AS n, COUNT(DISTINCT em) AS distintos FROM (${base}) GROUP BY motivo`).bind(...todos),
    db.prepare(`SELECT b.id, b.name, b.em AS email,
        (SELECT y.name FROM associations a JOIN records y ON y.id = a.to_id AND y.archived = 0 WHERE a.from_id = b.id AND a.to_type = 'company'
          ORDER BY a.is_primary DESC, a.created_at LIMIT 1) AS empresa
      FROM (${base}) b WHERE b.motivo = ? ORDER BY b.name COLLATE NOCASE LIMIT ${limite}`).bind(...todos, ver),
  ]);
  const excluidos = Object.fromEntries(MOTIVOS_EXCLUSION.map((m) => [m, 0])) as Record<MotivoExclusion, number>;
  let total = 0; let entran = 0; let repetidos = 0;
  for (const r of conteo.results as Array<{ motivo: string; n: number; distintos: number }>) {
    total += r.n;
    if (r.motivo === 'entra') { entran = r.distintos; repetidos = r.n - r.distintos; } else excluidos[r.motivo as MotivoExclusion] = r.n;
  }
  return { total, entran, repetidos, excluidos, otros_segmentos: otros, ver, muestra: muestra.results };
}

// ---------- Sugeridos (pedido de Rodrigo del 04/12/2026) ----------

// Segmentos de partida con criterio de email marketing B2B, armados solo con datos que el Hub ya tiene (la empresa y sus
// compras de Finnegans, el último contacto con un comercial, el origen del contacto, la unidad). Son dinámicos: entran solos
// los contactos nuevos que cumplen la regla. No se guardan hasta que alguien elige uno, lo ajusta y lo guarda.
// Lo que dependa de aperturas y clics (por ejemplo «no abrió en 90 días») llega con las métricas (parte 7).
export interface Sugerido {
  clave: string; nombre: string; descripcion: string; para_que: string; consejo: string; tema?: string;
  regla: Regla; exclusiones: Exclusiones; ajustar?: string;
}
const f = (prop: string, op: Filter['op'], value?: unknown, values?: string[]): Filter => ({ prop, op, ...(value !== undefined ? { value } : {}), ...(values ? { values } : {}) } as Filter);
export const SUGERIDOS: Sugerido[] = [
  {
    clave: 'clientes_12m', nombre: 'Clientes del último año',
    descripcion: 'Contactos de empresas que compraron en los últimos 12 meses.',
    para_que: `Novedades, catálogos y recompra. Es la base más segura: conocen a ${EMPRESA.nombre} y esperan saber de nosotros.`,
    consejo: 'Es el mejor grupo para los primeros envíos y para calentar el dominio.', tema: 'catalogos',
    regla: { groups: [[f('company.fecha_ultima_compra', 'within_last', 365)]] }, exclusiones: { internos: true },
  },
  {
    clave: 'mejores_clientes', nombre: 'Mejores clientes',
    descripcion: 'Empresas con 3 compras o más y alguna en el último año.',
    para_que: 'Lanzamientos, preventas y fechas especiales antes que al resto.',
    consejo: 'Mandales menos y más elegido: son los que más valen y los que más notan un mail de relleno.', tema: 'catalogos',
    regla: { groups: [[f('company.cantidad_de_compras', 'gte', 3), f('company.fecha_ultima_compra', 'within_last', 365)]] }, exclusiones: { internos: true },
    ajustar: 'Podés subir o bajar la cantidad de compras.',
  },
  {
    clave: 'en_riesgo', nombre: 'Clientes en riesgo',
    descripcion: 'Empresas en estado «En riesgo»: compran menos de lo que solían.',
    para_que: 'Un mail con algo concreto (novedad, propuesta, contacto del comercial) antes de que se enfríen del todo.',
    consejo: 'Excluí a los que tienen un negocio abierto, para no pisar al comercial que ya está hablando con ellos.',
    regla: { groups: [[f('company.estado_cliente', 'in', undefined, ['En riesgo'])]] }, exclusiones: { internos: true, negocio_abierto: true },
  },
  {
    clave: 'reactivar', nombre: 'Clientes para reactivar',
    descripcion: 'Empresas que compraron alguna vez, pero no en el último año.',
    para_que: 'Campañas de reactivación con una oferta o novedad clara.',
    consejo: 'Mandá poco y a un grupo chico primero: los mails viejos rebotan más y los rebotes dañan la reputación.',
    regla: { groups: [[f('company.fecha_ultima_compra', 'known'), f('company.fecha_ultima_compra', 'before_days_ago', 365)]] },
    exclusiones: { internos: true, negocio_abierto: true },
    ajustar: 'Podés cambiar los días (por ejemplo, 730 para los que no compran hace dos años).',
  },
  {
    clave: 'prospectos_conversando', nombre: 'Prospectos en conversación',
    descripcion: 'Contactos de empresas que todavía no compraron y hablaron con un comercial en los últimos 6 meses.',
    para_que: 'Contenido que ayude a decidir: catálogos, casos y novedades, sin presionar.',
    consejo: 'Sin negocio abierto: a esos los sigue el comercial.', tema: 'catalogos',
    regla: { groups: [[f('company.fecha_ultima_compra', 'unknown'), f('notes_last_contacted', 'within_last', 180)]] },
    exclusiones: { internos: true, negocio_abierto: true },
  },
  {
    clave: 'nuevos_30', nombre: 'Contactos nuevos (bienvenida)',
    descripcion: 'Contactos cargados en los últimos 30 días.',
    para_que: `Un mail de bienvenida o presentación de ${EMPRESA.nombre} mientras todavía se acuerdan de nosotros.`,
    consejo: 'Un solo mail de bienvenida, cerca del alta, rinde más que sumarlos a la newsletter de una.',
    regla: { groups: [[f('createdate', 'within_last', 30)]] }, exclusiones: { internos: true },
  },
  {
    clave: 'eventos', nombre: 'Conocidos en eventos y ferias',
    descripcion: 'Contactos que llegaron por un evento o una exposición.',
    para_que: 'Invitaciones a próximos eventos y seguimiento después de una feria.',
    consejo: 'Usá el tema «Eventos»: solo les llega a los que lo aceptaron.', tema: 'eventos',
    regla: { groups: [[f('tipo_de_origen', 'eq', 'Evento')], [f('origen_del_contacto', 'eq', 'Evento/ Exposicion')]] }, exclusiones: { internos: true },
  },
  {
    clave: 'por_unidad', nombre: 'Clientes de una unidad de negocio',
    descripcion: 'Contactos de una unidad (Corporate, Shop o No Estrés) que compraron en los últimos 2 años.',
    para_que: 'Mails con productos de esa unidad, para no mandarle a todos lo que le interesa a una parte.',
    consejo: 'Varios segmentos chicos y relevantes funcionan mejor que un mail a toda la base.',
    regla: { groups: [[f('__unidad', 'in', undefined, ['corporate']), f('company.fecha_ultima_compra', 'within_last', 730)]] }, exclusiones: { internos: true },
    ajustar: 'Elegí la unidad.',
  },
  {
    clave: 'por_zona', nombre: 'Clientes de una provincia',
    descripcion: 'Contactos de empresas de una provincia.',
    para_que: 'Eventos, entregas o visitas en esa zona.',
    consejo: 'Completá la provincia como está cargada en las empresas.',
    regla: { groups: [[f('company.state', 'contains', '')]] }, exclusiones: { internos: true },
    ajustar: 'Escribí la provincia.',
  },
];
export const BUENAS_PRACTICAS = [
  'Mejor varios segmentos chicos y con un motivo claro que un mail a toda la base: lo que no le interesa a alguien termina en spam.',
  'Los primeros envíos, a los más activos (Activos o Clientes del último año): así el dominio gana reputación.',
  'En envíos promocionales, excluí a los que tienen un negocio abierto, para no pisar al comercial.',
  'Elegí siempre el tema del envío: solo les llega a los que lo aceptaron.',
  'Un segmento se actualiza solo; una lista fija, no. Si querés que se sumen los contactos nuevos, usá un segmento.',
];

export async function segmentosSugeridos(db: D1Database, ctx: Ctx) {
  asegurarVer(ctx.user);
  const { results } = await db.prepare('SELECT nombre FROM mk_segmentos WHERE archivado_at IS NULL').all<{ nombre: string }>();
  const ya = new Set(results.map((r) => r.nombre.toLowerCase()));
  return { sugeridos: SUGERIDOS.map((s) => ({ ...s, tipo: 'dinamico' as const, ya_existe: ya.has(s.nombre.toLowerCase()) })), buenas_practicas: BUENAS_PRACTICAS };
}

// ---------- Permiso de marketing en lote (pedido de Rodrigo del 04/12/2026) ----------

// Los contactos de un segmento (guardado o el que se está armando) con un motivo del conteo: «sin_permiso», por ejemplo,
// para darles el permiso en lote desde el segmento.
export async function idsDeSegmento(db: D1Database, ctx: Ctx, body: PedidoConteo & { motivo?: string; despues?: number }) {
  const { base, binds } = await consultaSegmento(db, ctx, body);
  const motivo = String(body.motivo ?? 'entra');
  const despues = Number(body.despues ?? 0);
  if (!Number.isSafeInteger(despues) || despues < 0) throw new HttpError(400, 'El inicio de página no es válido.');
  const { results } = await db.prepare(`SELECT id FROM (${base}) WHERE motivo = ? AND id > ? ORDER BY id LIMIT ${MAX_MAILS + 1}`)
    .bind(...binds, motivo, despues).all<{ id: number }>();
  const ids = results.slice(0, MAX_MAILS).map((r) => r.id);
  return { ids, siguiente: results.length > MAX_MAILS ? ids[ids.length - 1] : null };
}

// El permiso a muchos contactos que ya están en el Hub (desde Contactos o desde un segmento), con la misma base, temas,
// evidencia y confirmación que el importador (IMP-02, IMP-07). La supresión manda; los que ya tenían permiso, los que están
// en pausa y los que no tienen mail quedan como estaban. Solo los contactos que la persona ve.
// accion «quitar»: los deja «sin permiso», con el motivo en el historial.
export async function permisoEnLote(db: D1Database, ctx: Ctx, body: { accion?: string; ids?: unknown[]; base?: string; temas?: string[]; detalle?: string; confirmo?: boolean }) {
  if (ctx.user.role === 'viewer') throw new HttpError(403, 'Tu usuario es de solo lectura.');
  if (!puedeCambiarMarketing(ctx.user)) throw new HttpError(403, 'El permiso de marketing lo cambian Marketing y los administradores.');
  if (!['dar', 'quitar'].includes(body.accion ?? '')) throw new HttpError(400, 'Elegí dar o quitar el permiso.');
  const quitar = body.accion === 'quitar';
  const mk = { base: String(body.base ?? ''), temas: Array.isArray(body.temas) ? body.temas.map(String) : [], detalle: String(body.detalle ?? '').trim(), confirmo: body.confirmo === true, origen: 'lote' as const };
  if (quitar) { if (!mk.detalle) throw new HttpError(400, 'Contá por qué se lo sacás (queda en el historial).'); }
  else await validarPermisoImportacion(db, ctx, mk);
  const ids = [...new Set((body.ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) throw new HttpError(400, 'Elegí los contactos.');
  if (ids.length > 500) throw new HttpError(400, 'Hasta 500 por vez.');
  const { whereSql, binds } = await buildWhere(new Meta(db), ctx, 'contact', {});
  const { results } = await db.prepare(`SELECT r.id, r.email FROM records r WHERE ${whereSql} AND r.id IN (SELECT value FROM json_each(?))`)
    .bind(...binds, JSON.stringify(ids)).all<{ id: number; email: string | null }>();
  if (quitar) {
    const n = await quitarPermisos(db, ctx, results, mk.detalle);
    return { sin_permiso: n, no_tenian: results.length - n, no_visible: ids.length - results.length };
  }
  return { ...await darPermisos(db, ctx, results, mk), no_visible: ids.length - results.length };
}
