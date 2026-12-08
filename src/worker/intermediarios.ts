import type { Ctx, User } from './env';
import { HttpError } from './env';
import { updateRecord } from './records';
import { visibleSql } from './alcance';

// Intermediarios de compra (pedido de Rodrigo del 07/12/2026, docs/INTERMEDIARIOS.md). Una agencia que le compra a Formas a
// nombre de marcas (factura ella, el producto es para la marca, y puede comprar para marcas de distintas vendedoras). No es
// un grupo: su venta es de la marca. La empresa lleva «Intermediario de compra»; cada negocio suyo, su «Cliente final»; y
// cada pedido de Finnegans, su cliente final por N° de PDV (tabla pedidos_cliente_final), que es lo que el tablero
// (formas-tablero) baja cada noche para sumar esa venta a la marca y a su grupo, con la etiqueta «vía …».

export const soloNumero = (pdv: unknown) => String(pdv ?? '').replace(/\D+/g, '').replace(/^0+/, '');

type Empresa = { id: number; name: string; grupo: string | null };

async function empresa(db: D1Database, id: number | null | undefined): Promise<(Empresa & { intermediario: boolean }) | null> {
  if (!id) return null;
  const r = await db.prepare(`SELECT id, name, json_extract(props, '$.grupo') AS grupo, json_extract(props, '$.intermediario') AS i FROM records
    WHERE id = ? AND object_type = 'company' AND archived = 0`).bind(id).first<{ id: number; name: string; grupo: string | null; i: unknown }>();
  return r ? { id: r.id, name: r.name, grupo: r.grupo, intermediario: esVerdad(r.i) } : null;
}
const esVerdad = (v: unknown) => v === true || v === 1 || v === 'true' || v === '1';

// El cliente final tiene que ser una empresa que se ve y que no es, ella misma, un intermediario.
export async function validarClienteFinal(db: D1Database, user: User, id: unknown) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Elegí la empresa del cliente final.');
  const e = await db.prepare(`SELECT r.id FROM records r WHERE r.id = ? AND r.object_type = 'company' AND r.archived = 0 AND ${visibleSql('r', user)}`).bind(n).first();
  if (!e) throw new HttpError(404, 'Esa empresa no existe o no la podés ver.');
  const x = (await empresa(db, n))!;
  if (x.intermediario) throw new HttpError(400, `«${x.name}» es un intermediario de compra: el cliente final es la marca para la que compra.`);
  return x;
}

// El intermediario de un negocio o pedido: su empresa asociada marcada como intermediario (la principal primero).
export async function intermediarioDe(db: D1Database, recordId: number) {
  const r = await db.prepare(`SELECT c.id FROM associations a JOIN records c ON c.id = a.to_id AND c.object_type = 'company' AND c.archived = 0
    WHERE a.from_id = ? AND a.to_type = 'company' AND json_extract(c.props, '$.intermediario') IN (1, 'true')
    ORDER BY a.is_primary DESC, c.id LIMIT 1`).bind(recordId).first<{ id: number }>();
  return r ? empresa(db, r.id) : null;
}

// ---------- Negocio ----------

export async function vistaNegocio(db: D1Database, dealId: number) {
  const d = await db.prepare(`SELECT json_extract(props, '$.cliente_final_id') AS cf FROM records WHERE id = ? AND object_type = 'deal'`).bind(dealId).first<{ cf: number | null }>();
  if (!d) throw new HttpError(404, 'No existe ese negocio.');
  return { intermediario: await intermediarioDe(db, dealId), cliente_final: await empresa(db, d.cf) };
}

export async function cambiarClienteFinalNegocio(db: D1Database, ctx: Ctx, dealId: number, clienteFinalId: unknown) {
  if (clienteFinalId === null || clienteFinalId === '' || clienteFinalId === undefined) {
    await updateRecord(db, ctx, 'deal', dealId, { cliente_final: null, cliente_final_id: null }, { system: true });
  } else {
    const cf = await validarClienteFinal(db, ctx.user, clienteFinalId);
    await updateRecord(db, ctx, 'deal', dealId, { cliente_final: cf.name, cliente_final_id: cf.id }, { system: true });
  }
  return vistaNegocio(db, dealId);
}

// ---------- Pedido (por N° de PDV) ----------

// El pedido del Hub con ese PDV (puede no estar: la historia de Finnegans no está entera en el Hub).
export async function pedidoDelHub(db: D1Database, pdv: string) {
  return db.prepare(`SELECT id, name, owner_id, object_type, json_extract(props, '$.hs_total_price') AS total, json_extract(props, '$.fecha_pedido') AS fecha
    FROM records WHERE object_type = 'order' AND archived = 0 AND CAST(json_extract(props, '$.pdv_finnegans') AS TEXT) = ? ORDER BY id LIMIT 1`)
    .bind(pdv).first<{ id: number; name: string; owner_id: number | null; object_type: string; total: number | null; fecha: string | null }>();
}

// El negocio del pedido del Hub (si tiene) con su cliente final.
async function negocioDelPedido(db: D1Database, orderId: number) {
  return db.prepare(`SELECT d.id, d.name, json_extract(d.props, '$.cliente_final_id') AS cf FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0
    WHERE a.from_id = ? AND a.to_type = 'deal' ORDER BY d.id LIMIT 1`).bind(orderId).first<{ id: number; name: string; cf: number | null }>();
}

export async function vistaPedido(db: D1Database, pdvCrudo: string) {
  const pdv = soloNumero(pdvCrudo);
  if (!pdv) throw new HttpError(400, 'Falta el N° de PDV.');
  const fila = await db.prepare('SELECT * FROM pedidos_cliente_final WHERE pdv = ?').bind(pdv)
    .first<{ intermediario_id: number | null; cliente_final_id: number; importe: number | null; fecha: string | null; nota: string | null; updated_at: string }>();
  const pedido = await pedidoDelHub(db, pdv);
  const negocio = pedido ? await negocioDelPedido(db, pedido.id) : null;
  const intermediario = (await empresa(db, fila?.intermediario_id)) ?? (pedido ? await intermediarioDe(db, pedido.id) : null) ?? (negocio ? await intermediarioDe(db, negocio.id) : null);
  const propio = fila ? await empresa(db, fila.cliente_final_id) : null;
  const delNegocio = !propio && negocio?.cf ? await empresa(db, negocio.cf) : null;
  return {
    pdv, intermediario, pedido: pedido ? { id: pedido.id, name: pedido.name } : null, negocio: negocio ? { id: negocio.id, name: negocio.name } : null,
    cliente_final: propio ?? delNegocio, origen: propio ? 'pedido' : delNegocio ? 'negocio' : null, nota: fila?.nota ?? null,
  };
}

export async function cambiarClienteFinalPedido(db: D1Database, ctx: Ctx, pdvCrudo: string,
  b: { cliente_final_id?: unknown; intermediario_id?: unknown; importe?: unknown; fecha?: unknown; nota?: unknown }, intermediarioId: number | null) {
  const pdv = soloNumero(pdvCrudo);
  if (!pdv) throw new HttpError(400, 'Falta el N° de PDV.');
  if (b.cliente_final_id === null || b.cliente_final_id === '' || b.cliente_final_id === undefined) {
    await db.prepare('DELETE FROM pedidos_cliente_final WHERE pdv = ?').bind(pdv).run();
    return vistaPedido(db, pdv);
  }
  const cf = await validarClienteFinal(db, ctx.user, b.cliente_final_id);
  const pedido = await pedidoDelHub(db, pdv);
  const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const importe = num(b.importe) ?? (pedido?.total != null ? Number(pedido.total) : null);
  const fecha = (typeof b.fecha === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.fecha) ? b.fecha.slice(0, 10) : null) ?? pedido?.fecha ?? null;
  const nota = typeof b.nota === 'string' ? b.nota.trim().slice(0, 300) || null : null;
  await db.prepare(`INSERT INTO pedidos_cliente_final (pdv, intermediario_id, cliente_final_id, importe, fecha, nota, updated_at, updated_by)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?7)
    ON CONFLICT(pdv) DO UPDATE SET intermediario_id = COALESCE(excluded.intermediario_id, intermediario_id), cliente_final_id = excluded.cliente_final_id,
      importe = COALESCE(excluded.importe, importe), fecha = COALESCE(excluded.fecha, fecha), nota = COALESCE(excluded.nota, nota),
      updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(pdv, intermediarioId, cf.id, importe, fecha, nota, ctx.user.id).run();
  return vistaPedido(db, pdv);
}

// ---------- Ficha de la empresa ----------

interface FilaPedido { pdv: string; intermediario_id: number | null; cliente_final_id: number; importe: number | null; fecha: string | null; origen: 'pedido' | 'negocio' }

// Todos los pedidos con cliente final: los de la tabla y, si no tienen fila, los pedidos del Hub de negocios con cliente
// final (o, sin pedido del Hub, el PDV cargado en el negocio).
async function pedidosConClienteFinal(db: D1Database): Promise<FilaPedido[]> {
  const propios = (await db.prepare('SELECT pdv, intermediario_id, cliente_final_id, importe, fecha FROM pedidos_cliente_final').all<Omit<FilaPedido, 'origen'>>()).results
    .map((f) => ({ ...f, origen: 'pedido' as const }));
  const ya = new Set(propios.map((f) => f.pdv));
  const { results } = await db.prepare(`SELECT d.id AS deal_id, json_extract(d.props, '$.cliente_final_id') AS cf, json_extract(d.props, '$.pdv_finnegans') AS pdv_deal,
      o.id AS order_id, json_extract(o.props, '$.pdv_finnegans') AS pdv_order, json_extract(o.props, '$.hs_total_price') AS total, json_extract(o.props, '$.fecha_pedido') AS fecha,
      (SELECT c.id FROM associations ac JOIN records c ON c.id = ac.to_id AND c.archived = 0 WHERE ac.from_id = d.id AND ac.to_type = 'company'
        AND json_extract(c.props, '$.intermediario') IN (1, 'true') ORDER BY ac.is_primary DESC, c.id LIMIT 1) AS intermediario_id
    FROM records d
    LEFT JOIN associations ao ON ao.from_id = d.id AND ao.to_type = 'order'
    LEFT JOIN records o ON o.id = ao.to_id AND o.archived = 0
    WHERE d.object_type = 'deal' AND d.archived = 0 AND json_extract(d.props, '$.cliente_final_id') IS NOT NULL`)
    .all<{ deal_id: number; cf: number; pdv_deal: unknown; order_id: number | null; pdv_order: unknown; total: number | null; fecha: string | null; intermediario_id: number | null }>();
  const heredados: FilaPedido[] = [];
  for (const r of results) {
    const pdv = soloNumero(r.pdv_order ?? (r.order_id ? null : r.pdv_deal));
    if (!pdv || ya.has(pdv)) continue;
    ya.add(pdv);
    heredados.push({ pdv, intermediario_id: r.intermediario_id, cliente_final_id: Number(r.cf), importe: r.total, fecha: r.fecha, origen: 'negocio' });
  }
  return [...propios, ...heredados];
}

const GANADO = `EXISTS (SELECT 1 FROM stages s WHERE s.id = d.stage_id AND s.is_won = 1)`;

// Para la ficha de cualquier empresa: si es intermediario, las marcas que compran por ella (con sus negocios y pedidos); y,
// si es una marca, los intermediarios por los que también compra.
export async function vistaEmpresa(db: D1Database, companyId: number) {
  const yo = await empresa(db, companyId);
  if (!yo) throw new HttpError(404, 'No existe esa empresa.');
  const pedidos = await pedidosConClienteFinal(db);
  const negocios = (await db.prepare(`SELECT d.id, json_extract(d.props, '$.cliente_final_id') AS cf, json_extract(d.props, '$.amount') AS monto, ${GANADO} AS ganado,
      (SELECT c.id FROM associations ac JOIN records c ON c.id = ac.to_id AND c.archived = 0 WHERE ac.from_id = d.id AND ac.to_type = 'company'
        AND json_extract(c.props, '$.intermediario') IN (1, 'true') ORDER BY ac.is_primary DESC, c.id LIMIT 1) AS intermediario_id
    FROM records d WHERE d.object_type = 'deal' AND d.archived = 0 AND (json_extract(d.props, '$.cliente_final_id') = ?1
      OR d.id IN (SELECT from_id FROM associations WHERE to_id = ?1 AND from_type = 'deal'))`).bind(companyId)
    .all<{ id: number; cf: number | null; monto: number | null; ganado: number; intermediario_id: number | null }>()).results;
  type Suma = { negocios: number; ganados: number; monto_ganado: number; pedidos: number; importe: number; ultima: string | null };
  const vacia = (): Suma => ({ negocios: 0, ganados: 0, monto_ganado: 0, pedidos: 0, importe: 0, ultima: null });
  const sumarNegocio = (s: Suma, n: { monto: number | null; ganado: number }) => { s.negocios++; if (n.ganado) { s.ganados++; s.monto_ganado += Number(n.monto) || 0; } };
  const sumarPedido = (s: Suma, p: FilaPedido) => { s.pedidos++; s.importe += Number(p.importe) || 0; if (p.fecha && (!s.ultima || p.fecha > s.ultima)) s.ultima = p.fecha; };

  let marcas: Array<Empresa & Suma> | null = null;
  let sinMarca: { negocios: number } | null = null;
  if (yo.intermediario) {
    const porMarca = new Map<number, Suma>();
    const de = (id: number) => { if (!porMarca.has(id)) porMarca.set(id, vacia()); return porMarca.get(id)!; };
    for (const n of negocios) if (n.intermediario_id === companyId && n.cf) sumarNegocio(de(Number(n.cf)), n);
    for (const p of pedidos) if (p.intermediario_id === companyId) sumarPedido(de(p.cliente_final_id), p);
    marcas = [];
    for (const [id, s] of porMarca) { const e = await empresa(db, id); if (e) marcas.push({ id: e.id, name: e.name, grupo: e.grupo, ...s }); }
    marcas.sort((a, b) => b.importe - a.importe || b.monto_ganado - a.monto_ganado || a.name.localeCompare(b.name));
    const suyos = negocios.filter((n) => n.intermediario_id === companyId && !n.cf);
    sinMarca = { negocios: suyos.length };
  }
  const porInt = new Map<number, Suma>();
  const deI = (id: number) => { if (!porInt.has(id)) porInt.set(id, vacia()); return porInt.get(id)!; };
  for (const n of negocios) if (Number(n.cf) === companyId && n.intermediario_id) sumarNegocio(deI(n.intermediario_id), n);
  for (const p of pedidos) if (p.cliente_final_id === companyId && p.intermediario_id) sumarPedido(deI(p.intermediario_id), p);
  const via: Array<Empresa & Suma> = [];
  for (const [id, s] of porInt) { const e = await empresa(db, id); if (e) via.push({ id: e.id, name: e.name, grupo: e.grupo, ...s }); }
  via.sort((a, b) => b.importe - a.importe);
  return { intermediario: yo.intermediario, marcas, sin_marca: sinMarca, via };
}

// ---------- La lista para el tablero ----------

// Cada intermediario (con sus razones sociales, como las conoce el Hub) y cada pedido con cliente final, con la empresa y el
// grupo de la marca. El tablero la baja cada noche (formas-tablero, claude/intermediarios_hub.py). Solo lo que ve quien pide.
export async function listaIntermediarios(db: D1Database, user: User) {
  const vis = visibleSql('r', user);
  const ints = (await db.prepare(`SELECT r.id, r.name, json_extract(r.props, '$.grupo') AS grupo, json_extract(r.props, '$.razon_social') AS razon_social
    FROM records r WHERE r.object_type = 'company' AND r.archived = 0 AND json_extract(r.props, '$.intermediario') IN (1, 'true') AND ${vis} ORDER BY r.name`)
    .all<{ id: number; name: string; grupo: string | null; razon_social: string | null }>()).results;
  const razonesDe = async (id: number) => (await db.prepare(`SELECT DISTINCT razon FROM razones_sociales WHERE company_id = ? AND COALESCE(razon, '') != ''`).bind(id)
    .all<{ razon: string }>()).results.map((z) => z.razon);
  const intermediarios = [];
  for (const i of ints) intermediarios.push({ id: i.id, empresa: i.name, grupo: i.grupo, razones: [...new Set([...(await razonesDe(i.id)), ...(i.razon_social ? [i.razon_social] : [])])] });
  const visibles = new Set((await db.prepare(`SELECT r.id FROM records r WHERE r.object_type = 'company' AND r.archived = 0 AND ${vis}`).all<{ id: number }>()).results.map((r) => r.id));
  const cache = new Map<number, Awaited<ReturnType<typeof empresa>>>();
  const emp = async (id: number | null) => { if (!id) return null; if (!cache.has(id)) cache.set(id, await empresa(db, id)); return cache.get(id) ?? null; };
  const pedidos = [];
  for (const p of await pedidosConClienteFinal(db)) {
    if (!visibles.has(p.cliente_final_id)) continue;
    const cf = await emp(p.cliente_final_id);
    if (!cf) continue;
    const it = await emp(p.intermediario_id);
    pedidos.push({ pdv: p.pdv, origen: p.origen, cliente_final_id: cf.id, cliente_final: cf.name, grupo: cf.grupo, razones: await razonesDe(cf.id),
      intermediario_id: it?.id ?? null, intermediario: it?.name ?? null, importe: p.importe, fecha: p.fecha });
  }
  pedidos.sort((a, b) => Number(a.pdv) - Number(b.pdv));
  return { generado: new Date().toISOString(), intermediarios, pedidos };
}

// Al combinar dos empresas, la que queda toma el lugar de la otra como cliente final o intermediario.
export async function intermediariosAEmpresa(db: D1Database, ctx: Ctx, de: number, a: number) {
  await db.batch([
    db.prepare('UPDATE pedidos_cliente_final SET cliente_final_id = ? WHERE cliente_final_id = ?').bind(a, de),
    db.prepare('UPDATE pedidos_cliente_final SET intermediario_id = ? WHERE intermediario_id = ?').bind(a, de),
  ]);
  const { results } = await db.prepare(`SELECT id FROM records WHERE object_type = 'deal' AND json_extract(props, '$.cliente_final_id') = ?`).bind(de).all<{ id: number }>();
  const queda = await empresa(db, a);
  for (const d of results) await updateRecord(db, ctx, 'deal', d.id, { cliente_final: queda?.name ?? null, cliente_final_id: queda ? a : null }, { system: true }).catch(() => undefined);
}
