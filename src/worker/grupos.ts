import type { Ctx, User } from './env';
import { HttpError } from './env';
import { associate, associationsOf, dissociate } from './associations';
import { updateRecord } from './records';
import { visibleSql } from './alcance';

// Grupos de empresas (pedido de Rodrigo del 30/11/2026: «DeltaPatagonia es una razón social de Gulf; están separadas porque
// son dominios distintos y no necesariamente DeltaPatagonia va a ser únicamente Gulf en el futuro. Que haya dos versiones:
// una en donde se agrupe todo y tome la venta agrupada, y otra que esté relacionada pero se mida por separado. Y que se pueda
// elegir cuál es el nombre principal del grupo que se va a mostrar»). Ver docs/GRUPOS.md.
//
// Dos empresas asociadas son «Relacionada · se mide aparte» (la asociación de siempre) o «Mismo grupo · se mide junto»
// (además, las dos en el mismo grupo: tabla grupo_empresas). Cada empresa mantiene su ficha; el cálculo de compras de cada
// noche (scripts/clientes.mjs) suma las compras de todas las del grupo. El grupo tiene un nombre principal, que se elige, y
// queda en la propiedad «grupo» de cada empresa (para la columna y los filtros de la lista).

export type Modo = 'junto' | 'aparte';
export interface Grupo { id: number; nombre: string; compras: Record<string, unknown> | null; compras_at: string | null; empresas: Array<{ id: number; name: string }> }

export async function grupoIdDe(db: D1Database, companyId: number) {
  return (await db.prepare('SELECT grupo_id FROM grupo_empresas WHERE company_id = ?').bind(companyId).first<{ grupo_id: number }>())?.grupo_id ?? null;
}

// Las empresas del grupo que siguen en el CRM (no borradas ni combinadas).
async function miembros(db: D1Database, grupoId: number) {
  return (await db.prepare(`SELECT r.id, r.name FROM grupo_empresas g JOIN records r ON r.id = g.company_id AND r.archived = 0
    WHERE g.grupo_id = ? ORDER BY g.added_at, r.id`).bind(grupoId).all<{ id: number; name: string }>()).results;
}

export async function grupoPorId(db: D1Database, grupoId: number): Promise<Grupo | null> {
  const g = await db.prepare('SELECT id, nombre, compras, compras_at FROM grupos WHERE id = ?').bind(grupoId).first<{ id: number; nombre: string; compras: string | null; compras_at: string | null }>();
  if (!g) return null;
  return { id: g.id, nombre: g.nombre, compras: g.compras ? JSON.parse(g.compras) : null, compras_at: g.compras_at, empresas: await miembros(db, g.id) };
}

// Pone el nombre del grupo en la propiedad «grupo» de sus empresas (o la borra en las que salieron).
async function marcar(db: D1Database, ctx: Ctx, ids: number[], nombre: string | null) {
  for (const id of ids) await updateRecord(db, ctx, 'company', id, { grupo: nombre }, { system: true, strict: false }).catch(() => undefined);
}

// Un grupo con una sola empresa (o ninguna) deja de ser grupo.
async function limpiar(db: D1Database, ctx: Ctx, grupoId: number) {
  const m = await miembros(db, grupoId);
  if (m.length >= 2) return;
  await db.batch([db.prepare('DELETE FROM grupo_empresas WHERE grupo_id = ?').bind(grupoId), db.prepare('DELETE FROM grupos WHERE id = ?').bind(grupoId)]);
  await marcar(db, ctx, m.map((x) => x.id), null);
}

async function sumar(db: D1Database, ctx: Ctx, grupoId: number, companyIds: number[]) {
  if (!companyIds.length) return;
  await db.batch(companyIds.map((id) => db.prepare(`INSERT INTO grupo_empresas (company_id, grupo_id, added_by) VALUES (?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET grupo_id = excluded.grupo_id, added_at = excluded.added_at, added_by = excluded.added_by`).bind(id, grupoId, ctx.user.id)));
}

// Junta dos empresas en un grupo (o las separa), dejándolas asociadas.
//   junto: si una ya tiene grupo, la otra entra en ese (si las dos tienen grupos distintos, se unen en el de la primera); si
//          ninguna tiene, se arma uno con el nombre de la primera (después se elige el nombre principal).
//   aparte: la segunda sale del grupo de la primera; quedan relacionadas.
export async function cambiarModo(db: D1Database, ctx: Ctx, a: number, b: number, modo: Modo) {
  if (a === b) throw new HttpError(400, 'Elegí otra empresa.');
  if (modo !== 'junto' && modo !== 'aparte') throw new HttpError(400, 'El modo es «junto» o «aparte».');
  await associate(db, ctx, a, b);
  const [ga, gb] = [await grupoIdDe(db, a), await grupoIdDe(db, b)];
  if (modo === 'aparte') {
    if (ga && ga === gb) {
      await db.prepare('DELETE FROM grupo_empresas WHERE company_id = ?').bind(b).run();
      await marcar(db, ctx, [b], null);
      await limpiar(db, ctx, ga);
    }
    return;
  }
  if (ga && ga === gb) return;
  let grupo = ga ?? gb;
  if (!grupo) {
    const nombre = (await db.prepare('SELECT name FROM records WHERE id = ?').bind(a).first<{ name: string }>())?.name ?? 'Grupo';
    grupo = (await db.prepare('INSERT INTO grupos (nombre, created_by) VALUES (?, ?) RETURNING id').bind(nombre, ctx.user.id).first<{ id: number }>())!.id;
  }
  // Las dos (y, si la otra ya estaba en un grupo, todas las de ese grupo) quedan en este.
  const otro = ga && gb && ga !== gb ? gb : null;
  const entran = [a, b, ...(otro ? (await miembros(db, otro)).map((x) => x.id) : [])];
  await sumar(db, ctx, grupo, entran);
  if (otro) await db.prepare('DELETE FROM grupos WHERE id = ?').bind(otro).run();
  const g = await grupoPorId(db, grupo);
  await marcar(db, ctx, g!.empresas.map((x) => x.id), g!.nombre);
}

// Quitar la relación entre dos empresas: deja de estar asociada y, si estaba en el mismo grupo, sale de él.
export async function quitarRelacion(db: D1Database, ctx: Ctx, a: number, b: number) {
  await cambiarModo(db, ctx, a, b, 'aparte');
  await dissociate(db, ctx, a, b);
}

// El nombre principal del grupo: el que se muestra en las fichas y en la lista (por ejemplo «Gulf»).
export async function renombrar(db: D1Database, ctx: Ctx, grupoId: number, nombre: string) {
  const n = String(nombre ?? '').trim().slice(0, 120);
  if (!n) throw new HttpError(400, 'Falta el nombre del grupo.');
  const r = await db.prepare('UPDATE grupos SET nombre = ? WHERE id = ?').bind(n, grupoId).run();
  if (!r.meta.changes) throw new HttpError(404, 'No existe ese grupo.');
  await marcar(db, ctx, (await miembros(db, grupoId)).map((x) => x.id), n);
  return grupoPorId(db, grupoId);
}

// Para la ficha de una empresa: su grupo y las empresas relacionadas (las asociadas que ve quien mira), cada una con su modo.
export async function vistaGrupo(db: D1Database, companyId: number, hidden: string[], user: User) {
  const gid = await grupoIdDe(db, companyId);
  const grupo = gid ? await grupoPorId(db, gid) : null;
  const enGrupo = new Set(grupo?.empresas.map((e) => e.id) ?? []);
  const asociadas = (await associationsOf(db, companyId, hidden, user)).company;
  const ids = new Set(asociadas.map((r) => r.id));
  // Las del grupo que no están asociadas directamente (entraron por otra empresa del grupo) también se ven.
  const faltan = grupo?.empresas.filter((e) => e.id !== companyId && !ids.has(e.id)).map((e) => e.id) ?? [];
  const extra = faltan.length ? (await db.prepare(`SELECT id, name, props FROM records WHERE id IN (SELECT value FROM json_each(?)) AND archived = 0`)
    .bind(JSON.stringify(faltan)).all<{ id: number; name: string; props: string }>()).results.map((r) => ({ id: r.id, name: r.name, props: JSON.parse(r.props) as Record<string, unknown>, directa: false })) : [];
  const fila = (r: { id: number; name: string; props: Record<string, unknown>; directa?: boolean }) => ({
    id: r.id, name: r.name, domain: (r.props.domain as string) ?? null, modo: (enGrupo.has(r.id) ? 'junto' : 'aparte') as Modo, directa: r.directa ?? true,
    estado_propio: (r.props.estado_propio as string) ?? null, compra_12m_usd: (r.props.compra_12m_usd as number) ?? null, fecha_ultima_compra: (r.props.fecha_ultima_compra as string) ?? null,
  });
  const relacionadas = [...asociadas.map((r) => fila(r)), ...extra.map(fila)].sort((x, y) => Number(y.modo === 'junto') - Number(x.modo === 'junto'));
  return { grupo, relacionadas };
}

// «Del grupo»: los negocios o pedidos de todas las empresas del grupo (los que ve quien mira), con de qué empresa son.
export async function registrosDelGrupo(db: D1Database, companyId: number, tipo: 'deal' | 'order', hidden: string[], user: User) {
  const gid = await grupoIdDe(db, companyId);
  if (!gid) return [];
  type Fila = Awaited<ReturnType<typeof associationsOf>>['deal'][number] & { empresa: { id: number; name: string } };
  const out = new Map<number, Fila>();
  for (const e of await miembros(db, gid)) {
    for (const r of (await associationsOf(db, e.id, hidden, user))[tipo]) if (!out.has(r.id)) out.set(r.id, { ...r, empresa: e });
  }
  return [...out.values()].sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));
}

// Al combinar dos empresas, la que queda toma el lugar de la otra en su grupo (y si las dos tenían grupos distintos, se unen).
export async function grupoAEmpresa(db: D1Database, ctx: Ctx, de: number, a: number) {
  const gd = await grupoIdDe(db, de);
  if (!gd) return;
  const ga = await grupoIdDe(db, a);
  await db.prepare('DELETE FROM grupo_empresas WHERE company_id = ?').bind(de).run();
  if (ga === gd) return limpiar(db, ctx, gd);
  const otros = (await miembros(db, gd)).map((x) => x.id);
  if (!otros.length) return limpiar(db, ctx, gd);
  if (!ga) { await sumar(db, ctx, gd, [a]); const g = await grupoPorId(db, gd); return marcar(db, ctx, g!.empresas.map((x) => x.id), g!.nombre); }
  await sumar(db, ctx, ga, otros);
  await db.prepare('DELETE FROM grupos WHERE id = ?').bind(gd).run();
  const g = await grupoPorId(db, ga);
  await marcar(db, ctx, g!.empresas.map((x) => x.id), g!.nombre);
}

// Para el cálculo de compras: de cada grupo, sus empresas.
export async function gruposParaCruce(db: D1Database) {
  const { results } = await db.prepare(`SELECT g.grupo_id, g.company_id FROM grupo_empresas g JOIN records r ON r.id = g.company_id AND r.archived = 0`)
    .all<{ grupo_id: number; company_id: number }>();
  return results;
}

// El cálculo de cada noche guarda los totales del grupo.
export async function guardarComprasGrupos(db: D1Database, grupos: Array<{ id: number; compras: Record<string, unknown> | null }>) {
  const at = new Date().toISOString();
  const stmts = grupos.filter((g) => Number.isInteger(g.id)).map((g) => db.prepare('UPDATE grupos SET compras = ?, compras_at = ? WHERE id = ?').bind(g.compras ? JSON.stringify(g.compras) : null, at, g.id));
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

// ---------- Una sola lista de grupos con el tablero (pedido de Rodrigo del 07/12/2026: «unifiquemos el criterio y la lista
// de grupos de ambos; el Hub y el tablero van a estar muy conectados»). El tablero (formas-tablero) baja esta lista cada noche
// antes de armarse, y su botón «cambiar grupo» escribe acá. Ver docs/GRUPOS.md → «El tablero».

// Las razones sociales se comparan sin mayúsculas, tildes, espacios ni puntuación: Finnegans escribe «S A», «S.A.», «S. A.»
// o «SA». El tablero compara igual (formas-tablero, claude/grupos_hub.py).
export const normRazon = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  .replace(/[^A-Z0-9]+/g, '');

interface FilaLista { cuit: string | null; razon: string; company_id: number; empresa: string; grupo_id: number | null; grupo: string | null }

// Cada razón social que conoce el Hub (por CUIT; las empresas sin CUIT, por su razón social o nombre), con su empresa y, si la empresa está en un grupo «se mide junto», el grupo.
// Además de la razón anotada, cada forma en que vino escrita en los pedidos de Finnegans, para que el tablero la cruce tal cual.
// Las relacionadas «se mide aparte» no figuran: en el tablero cada una se mide sola. Solo las empresas que ve quien pide.
export async function listaGrupos(db: D1Database, user: User) {
  const vis = visibleSql('r', user);
  const { results } = await db.prepare(`
    WITH z AS (
      SELECT cuit, razon, company_id FROM razones_sociales
      UNION
      -- El CUIT cargado en la empresa, aunque ningún pedido lo haya anotado todavía (como en razones.ts).
      SELECT c.cuit, COALESCE(NULLIF(TRIM(json_extract(e.props, '$.razon_social')), ''), e.name), e.id
        FROM (SELECT id, replace(replace(replace(COALESCE(json_extract(props, '$.cuit'), ''), '-', ''), ' ', ''), '.', '') AS cuit FROM records
               WHERE object_type = 'company' AND archived = 0) c JOIN records e ON e.id = c.id
       WHERE length(c.cuit) = 11 AND NOT EXISTS (SELECT 1 FROM razones_sociales y WHERE y.cuit = c.cuit)
      UNION
      -- Las empresas sin ningún CUIT: su razón social (o su nombre), para cruzar por nombre.
      SELECT NULL, COALESCE(NULLIF(TRIM(json_extract(e.props, '$.razon_social')), ''), e.name), e.id FROM records e
       WHERE e.object_type = 'company' AND e.archived = 0 AND COALESCE(e.name, '') != ''
         AND length(replace(replace(replace(COALESCE(json_extract(e.props, '$.cuit'), ''), '-', ''), ' ', ''), '.', '')) != 11
         AND NOT EXISTS (SELECT 1 FROM razones_sociales y WHERE y.company_id = e.id)
      UNION
      SELECT x.cuit, TRIM(json_extract(o.props, '$.razon_social')), x.company_id FROM records o
        JOIN razones_sociales x ON x.cuit = replace(replace(replace(COALESCE(json_extract(o.props, '$.cuit'), ''), '-', ''), ' ', ''), '.', '')
       WHERE o.object_type = 'order' AND o.archived = 0 AND COALESCE(TRIM(json_extract(o.props, '$.razon_social')), '') != ''
    )
    SELECT z.cuit, z.razon, r.id AS company_id, r.name AS empresa, g.id AS grupo_id, g.nombre AS grupo
      FROM z JOIN records r ON r.id = z.company_id AND r.object_type = 'company' AND r.archived = 0 AND ${vis}
      LEFT JOIN grupo_empresas ge ON ge.company_id = r.id LEFT JOIN grupos g ON g.id = ge.grupo_id
     ORDER BY r.name, z.razon`).all<FilaLista>();
  const grupos = (await db.prepare(`SELECT g.id, g.nombre, r.id AS company_id, r.name FROM grupos g JOIN grupo_empresas ge ON ge.grupo_id = g.id
      JOIN records r ON r.id = ge.company_id AND r.archived = 0 AND ${vis} ORDER BY g.nombre, r.name`).all<{ id: number; nombre: string; company_id: number; name: string }>()).results;
  const porGrupo = new Map<number, { id: number; nombre: string; empresas: Array<{ id: number; name: string }> }>();
  for (const g of grupos) {
    if (!porGrupo.has(g.id)) porGrupo.set(g.id, { id: g.id, nombre: g.nombre, empresas: [] });
    porGrupo.get(g.id)!.empresas.push({ id: g.company_id, name: g.name });
  }
  return { generado: new Date().toISOString(), razones: results, grupos: [...porGrupo.values()] };
}

// La empresa del Hub de una razón social escrita como en Finnegans: la razón anotada, la de algún pedido o, si no, una empresa
// con ese nombre. Si hay más de una, no se adivina.
export async function empresaDeRazon(db: D1Database, user: User, razon: string) {
  const clave = normRazon(razon);
  if (!clave) throw new HttpError(400, 'Falta la razón social.');
  const { razones } = await listaGrupos(db, user);
  let ids = [...new Set(razones.filter((z) => normRazon(z.razon) === clave).map((z) => z.company_id))];
  if (!ids.length) {
    const { results } = await db.prepare(`SELECT r.id, r.name, json_extract(r.props, '$.razon_social') AS rs FROM records r
      WHERE r.object_type = 'company' AND r.archived = 0 AND ${visibleSql('r', user)}`).all<{ id: number; name: string | null; rs: string | null }>();
    ids = results.filter((r) => normRazon(r.name) === clave || normRazon(r.rs) === clave).map((r) => r.id);
  }
  if (ids.length > 1) throw new HttpError(409, `«${razon}» está en más de una empresa del Hub: combinalas o elegí desde la ficha de la empresa.`);
  if (!ids.length) throw new HttpError(404, `«${razon}» no está en el Hub: cargá la empresa (o su CUIT) en el Hub y probá de nuevo.`);
  return ids[0];
}

// Un grupo por su nombre o, si no hay, una empresa con ese nombre (para «pasá esta razón social al grupo X»).
export async function empresaDeGrupo(db: D1Database, user: User, nombre: string) {
  const clave = normRazon(nombre);
  if (!clave) throw new HttpError(400, 'Falta el nombre del grupo.');
  const { grupos } = await listaGrupos(db, user);
  const g = grupos.filter((x) => normRazon(x.nombre) === clave);
  if (g.length > 1) throw new HttpError(409, `Hay más de un grupo «${nombre}» en el Hub: renombrá uno.`);
  if (g.length) return { grupoId: g[0].id, companyId: g[0].empresas[0].id };
  const { results } = await db.prepare(`SELECT r.id, r.name FROM records r WHERE r.object_type = 'company' AND r.archived = 0 AND ${visibleSql('r', user)}`)
    .all<{ id: number; name: string | null }>();
  const e = results.filter((r) => normRazon(r.name) === clave);
  if (e.length > 1) throw new HttpError(409, `Hay más de una empresa «${nombre}» en el Hub: combinalas primero.`);
  if (!e.length) throw new HttpError(404, `No hay en el Hub un grupo ni una empresa «${nombre}». Para un grupo nuevo, elegí la empresa que le da el nombre.`);
  return { grupoId: null, companyId: e[0].id };
}
