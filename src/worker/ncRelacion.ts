import type { Ctx } from './env';
import { acceso, ncVisible, ncVisibleSql } from './noConformidades';

// No conformidades, parte 6 (pedido de Rodrigo del 09/12/2026; doc de mejoras del 02/11, P9 y P13; docs/NO-CONFORMIDADES.md).
//   P9 · Las parecidas de los últimos 12 meses (mismo producto, proveedor o impresor, o la misma causa con el mismo cliente),
//        entre las que ve la persona. Si una cerrada como «Eficaz» tiene la misma causa y el mismo producto o proveedor, la
//        acción no funcionó: se propone marcarla «No eficaz» y reabrirla.
//   P13 · Las alertas por producto: cuántas no conformidades tuvo cada producto en los últimos 6 meses y por qué. Son
//        cuentas sin clientes ni pedidos, para mostrar donde se decide (Producción, Productos): las ve todo el que tiene No
//        conformidades.

const norm = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const haceDias = (n: number) => new Date(Date.now() - 3 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);
const codigoNc = (n: number) => `NC-${String(n).padStart(4, '0')}`;

interface ItemRow { nc_id: number; codigo: string | null; nombre: string; proveedor: string | null; impresor: string | null }
interface NcRow { id: number; numero: number; estado: string; causa: string | null; verificacion: string | null; fecha_reclamo: string; company_id: number | null;
  cliente: string | null; empresa: string | null; proveedor: string | null; severidad: string | null }

export async function parecidasNc(db: D1Database, ctx: Ctx, id: number) {
  const n = await ncVisible(db, ctx.user, id);
  const propios = (await db.prepare('SELECT nc_id, codigo, nombre, proveedor, impresor FROM no_conformidad_items WHERE nc_id = ?').bind(id).all<ItemRow>()).results;
  const prov = (n as unknown as { proveedor?: string | null }).proveedor;
  const codigos = new Set(propios.map((i) => norm(i.codigo)).filter(Boolean));
  const nombres = new Set(propios.map((i) => norm(i.nombre)).filter(Boolean));
  const proveedores = new Set([...propios.map((i) => norm(i.proveedor)), norm(prov)].filter(Boolean));
  const impresores = new Set(propios.map((i) => norm(i.impresor)).filter(Boolean));
  const { results } = await db.prepare(`SELECT n.id, n.numero, n.estado, n.causa, n.verificacion, n.fecha_reclamo, n.company_id, n.cliente, co.name AS empresa, n.proveedor, n.severidad
      FROM no_conformidades n LEFT JOIN records co ON co.id = n.company_id
      WHERE n.deleted_at IS NULL AND n.id != ? AND n.fecha_reclamo >= ? AND ${await ncVisibleSql(db, ctx.user)}`).bind(id, haceDias(365)).all<NcRow>();
  if (!results.length) return { items: [] };
  const its = (await db.prepare(`SELECT nc_id, codigo, nombre, proveedor, impresor FROM no_conformidad_items WHERE nc_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(results.map((r) => r.id))).all<ItemRow>()).results;
  const porNc = new Map<number, ItemRow[]>();
  for (const i of its) porNc.set(i.nc_id, [...(porNc.get(i.nc_id) ?? []), i]);
  const items = [];
  for (const r of results) {
    const de = porNc.get(r.id) ?? [];
    const producto = de.find((i) => (i.codigo && codigos.has(norm(i.codigo))) || nombres.has(norm(i.nombre)));
    const proveedor = [...de.map((i) => i.proveedor), r.proveedor].find((p) => p && proveedores.has(norm(p)));
    const impresor = de.find((i) => i.impresor && impresores.has(norm(i.impresor)))?.impresor;
    const mismoCliente = !!n.company_id && r.company_id === n.company_id && !!n.causa && r.causa === n.causa;
    const motivos = [producto && `mismo producto (${producto.nombre})`, proveedor && `mismo proveedor (${proveedor})`, impresor && `mismo impresor (${impresor})`,
      mismoCliente && `misma causa y cliente`].filter(Boolean) as string[];
    if (!motivos.length) continue;
    const reabrir = r.estado === 'Cerrada' && r.verificacion === 'Eficaz' && !!n.causa && r.causa === n.causa && !!(producto || proveedor);
    items.push({ id: r.id, codigo: codigoNc(r.numero), estado: r.estado, causa: r.causa, severidad: r.severidad, fecha_reclamo: r.fecha_reclamo,
      cliente: r.empresa ?? r.cliente, motivos, reabrir_sugerida: reabrir });
  }
  items.sort((a, b) => Number(b.reabrir_sugerida) - Number(a.reabrir_sugerida) || b.motivos.length - a.motivos.length || b.fecha_reclamo.localeCompare(a.fecha_reclamo));
  return { items: items.slice(0, 30) };
}

export async function alertasNc(db: D1Database, ctx: Ctx, q: { dias?: string } = {}) {
  acceso(ctx.user);
  const dias = Math.min(Math.max(Number(q.dias) || 180, 30), 730);
  const { results } = await db.prepare(`SELECT i.nc_id, i.codigo, i.nombre, n.causa, n.fecha_reclamo FROM no_conformidad_items i
      JOIN no_conformidades n ON n.id = i.nc_id AND n.deleted_at IS NULL WHERE n.fecha_reclamo >= ?`).bind(haceDias(dias))
    .all<{ nc_id: number; codigo: string | null; nombre: string; causa: string | null; fecha_reclamo: string }>();
  const grupos = new Map<string, { codigo: string | null; nombre: string; ncs: Set<number>; causas: Map<string, number>; ultima: string }>();
  for (const r of results) {
    const clave = r.codigo ? `c:${norm(r.codigo)}` : `n:${norm(r.nombre)}`;
    const g = grupos.get(clave) ?? { codigo: r.codigo, nombre: r.nombre, ncs: new Set<number>(), causas: new Map<string, number>(), ultima: r.fecha_reclamo };
    if (!g.ncs.has(r.nc_id)) { g.ncs.add(r.nc_id); if (r.causa) g.causas.set(r.causa, (g.causas.get(r.causa) ?? 0) + 1); }
    if (r.fecha_reclamo > g.ultima) g.ultima = r.fecha_reclamo;
    grupos.set(clave, g);
  }
  const items = [...grupos.entries()].map(([clave, g]) => {
    const causas = [...g.causas.entries()].sort((a, b) => b[1] - a[1]).map(([causa, n]) => ({ causa, n }));
    return { clave, codigo: g.codigo, nombre: g.nombre, n: g.ncs.size, causas, ultima: g.ultima,
      texto: `${g.ncs.size} ${g.ncs.size === 1 ? 'reclamo' : 'reclamos'} en ${dias >= 360 ? `${Math.round(dias / 30)} meses` : `${Math.round(dias / 30)} meses`}${causas.length ? ` (${causas.slice(0, 2).map((c) => `${c.causa.toLowerCase()}${c.n > 1 ? ` ×${c.n}` : ''}`).join(', ')})` : ''}` };
  }).sort((a, b) => b.n - a.n);
  return { dias, items };
}
