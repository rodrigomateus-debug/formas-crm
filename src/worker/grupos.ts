import type { Ctx, User } from './env';
import { HttpError } from './env';
import { associate, associationsOf, dissociate } from './associations';
import { updateRecord } from './records';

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
