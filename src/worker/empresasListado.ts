import type { Ctx } from './env';
import { HttpError } from './env';
import { assertVisible, puedeVer, veListadoEmpresas } from './alcance';
import { Meta } from './meta';
import { getRow, resumenDeEmpresa, searchRecords, type SearchParams } from './records';

// De quién es cada empresa (30/12/2026, docs/PERFILES.md). El listado completo sale de searchRecords con `listado`; acá, el
// resumen de una sola y lo que contesta el conector. Quién lo ve y qué trae el resumen: alcance.ts (EMPRESA_RESUMEN).

export interface Propietario { id: number; nombre: string | null; activo: boolean }
export async function propietarioDe(db: D1Database, id: number | null): Promise<Propietario | null> {
  if (id == null) return null;
  const u = await db.prepare('SELECT name, active, deleted_at FROM users WHERE id = ?').bind(id).first<{ name: string; active: number; deleted_at: string | null }>();
  return { id, nombre: u?.name ?? null, activo: !!u?.active && !u.deleted_at };
}

export async function resumenEmpresa(db: D1Database, ctx: Ctx, id: number) {
  const row = await getRow(db, id, 'company');
  const completa = await puedeVer(db, ctx.user, row);
  // Quien no tiene el listado completo (invitados, Soutex) recibe el mismo «no» que en la ficha.
  if (!completa && !veListadoEmpresas(ctx.user)) await assertVisible(db, new Meta(db), ctx.user, row);
  if (row.archived) {
    const m = await db.prepare('SELECT merged_into FROM records WHERE id = ?').bind(id).first<{ merged_into: number | null }>();
    if (m?.merged_into) return { redirect: m.merged_into };
    throw new HttpError(404, 'Esta empresa está borrada.');
  }
  const { ajeno: _, ...record } = resumenDeEmpresa(row);
  return { record, propietario: await propietarioDe(db, row.owner_id), completa };
}

// Las empresas que coinciden, con el nombre de quien las tiene (conector, empresa_de_quien).
export async function empresaDeQuien(db: D1Database, ctx: Ctx, q: string, limit = 10, extra: SearchParams = {}) {
  if (q.trim().length < 2) throw new HttpError(400, 'Pasá al menos 2 letras del nombre, el dominio, el mail, el teléfono o el CUIT.');
  const found = await searchRecords(db, ctx, 'company', { ...extra, q, listado: true, limit: Math.min(Math.max(Number(limit) || 10, 1), 50), sort: 'name', dir: 'asc' });
  const nombres = await nombresDe(db, found.results.map((r) => r.props.owner_id));
  return { total: found.total, empresas: found.results.map((r) => ({ id: r.id, nombre: r.name, dominio: r.props.domain ?? null, razon_social: r.props.razon_social ?? null, cuit: r.props.cuit ?? null,
    asignada_a: r.props.owner_id == null || r.props.owner_id === '' ? 'Sin asignar' : nombres.get(Number(r.props.owner_id)) ?? `Usuario ${r.props.owner_id}`, es_tuya: Number(r.props.owner_id) === ctx.user.id })) };
}
export async function nombresDe(db: D1Database, ids: unknown[]) {
  const lista = [...new Set(ids.filter((x) => x != null && x !== '').map(Number))];
  if (!lista.length) return new Map<number, string>();
  const { results } = await db.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(lista)).all<{ id: number; name: string }>();
  return new Map(results.map((u) => [u.id, u.name]));
}
