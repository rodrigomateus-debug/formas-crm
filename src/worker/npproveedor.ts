// NP del proveedor (pedido de Rodrigo del 16/12/2026; migración 0153): el número de pedido o de retiro que da el proveedor.
// Producción, Logística y Depósito lo usan para saber qué pedido buscar. Se carga en los productos del pedido
// («+ NP proveedor»): uno general, que vale para todos los productos, o uno por producto (un pedido con productos de
// distintos proveedores). El de un producto le gana al general.
//
// La clave de cada producto es la misma que la de los bocetos y los logos: el código del renglón o, sin código, su nombre.
// Una prenda con talles se guarda en el código de cada talle (la pantalla y el conector mandan todos).
import type { Ctx } from './env';
import { HttpError, now } from './env';
import { esDeposito, esMarketing } from './alcance';

export const NP_GENERAL = '*';
const MAX_NP = 40;
const MAX_PRODUCTOS = 300;

export interface NpPedido {
  general: string | null;
  productos: Record<string, string>;   // clave del producto → su NP propio (sin los que usan el general)
}

// Quién lo carga: cualquiera que pueda escribir en el pedido, menos Marketing (los pedidos los mira) y Depósito (solo lee).
export const puedeCargarNp = (u: Ctx['user']) => u.role !== 'viewer' && !esMarketing(u) && !esDeposito(u);

export async function npDelPedido(db: D1Database, recordId: number): Promise<NpPedido> {
  const { results } = await db.prepare('SELECT producto, np FROM pedido_np WHERE record_id = ?').bind(recordId).all<{ producto: string; np: string }>();
  const out: NpPedido = { general: null, productos: {} };
  for (const r of results) {
    if (r.producto === NP_GENERAL) out.general = r.np;
    else out.productos[r.producto] = r.np;
  }
  return out;
}

// Limpia un NP: sin espacios de más; vacío es «sacarlo».
export function limpiarNp(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length > MAX_NP) throw new HttpError(400, `El NP del proveedor va hasta ${MAX_NP} caracteres.`);
  if (/[<>]/.test(s)) throw new HttpError(400, 'El NP del proveedor no puede llevar < ni >.');
  return s;
}

// Guarda el NP de un pedido. `general`: el de todo el pedido (undefined: no se toca; null o '': se saca). `productos`: clave
// del producto → su NP (null o '': vuelve a usar el general). Lo que no se manda queda como está.
export async function guardarNp(db: D1Database, ctx: Ctx, recordId: number, b: { general?: unknown; productos?: unknown }): Promise<NpPedido> {
  if (!puedeCargarNp(ctx.user)) throw new HttpError(403, 'Tu perfil no carga el NP del proveedor.');
  const cambios: Array<[string, string | null]> = [];
  if (b.general !== undefined) cambios.push([NP_GENERAL, limpiarNp(b.general)]);
  if (b.productos != null) {
    if (typeof b.productos !== 'object' || Array.isArray(b.productos)) throw new HttpError(400, 'productos va como {clave del producto: NP}.');
    const ps = Object.entries(b.productos as Record<string, unknown>);
    if (ps.length > MAX_PRODUCTOS) throw new HttpError(400, 'Son demasiados productos de una vez.');
    for (const [k, v] of ps) {
      const clave = k.trim();
      if (!clave || clave === NP_GENERAL || clave.length > 300) throw new HttpError(400, `Producto inválido: «${k.slice(0, 40)}».`);
      cambios.push([clave, limpiarNp(v)]);
    }
  }
  if (!cambios.length) throw new HttpError(400, 'Falta el NP (general o de algún producto).');
  const at = now();
  await db.batch(cambios.map(([producto, np]) => (np == null
    ? db.prepare('DELETE FROM pedido_np WHERE record_id = ? AND producto = ?').bind(recordId, producto)
    : db.prepare(`INSERT INTO pedido_np (record_id, producto, np, user_id, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(record_id, producto) DO UPDATE SET np = excluded.np, user_id = excluded.user_id, updated_at = excluded.updated_at`)
      .bind(recordId, producto, np, ctx.user.id, at))));
  return npDelPedido(db, recordId);
}

// El NP de cada artículo de Producción (task_id → NP): el de su producto o, si no tiene, el general del pedido. El producto
// del artículo sale de su renglón del pedido (line_items.clickup_task), de su código en Producción o de su nombre.
export async function npDeArticulos(db: D1Database, arts: Array<{ task_id: string; record_id: number | null; nombre: string; codigo?: string | null }>) {
  const out = new Map<string, string>();
  const ids = [...new Set(arts.map((a) => a.record_id).filter((x): x is number => x != null))];
  if (!ids.length) return out;
  const [nps, renglones] = await db.batch([
    db.prepare('SELECT record_id, producto, np FROM pedido_np WHERE record_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(ids)),
    db.prepare(`SELECT clickup_task, code FROM line_items WHERE record_id IN (SELECT value FROM json_each(?1)) AND clickup_task IS NOT NULL`).bind(JSON.stringify(ids)),
  ]);
  const filas = nps.results as Array<{ record_id: number; producto: string; np: string }>;
  if (!filas.length) return out;
  const de = new Map(filas.map((r) => [`${r.record_id}|${r.producto}`, r.np]));
  const codigo = new Map((renglones.results as Array<{ clickup_task: string; code: string | null }>).filter((r) => r.code).map((r) => [r.clickup_task, r.code!]));
  for (const a of arts) {
    if (a.record_id == null) continue;
    const k = (p: string | null | undefined) => (p ? de.get(`${a.record_id}|${p}`) : undefined);
    const np = k(codigo.get(a.task_id)) ?? k(a.codigo) ?? k(a.nombre) ?? k(NP_GENERAL);
    if (np) out.set(a.task_id, np);
  }
  return out;
}

// Los NP de un PDV para mostrar juntos (la fila del PDV, la tarjeta): sin repetir, en orden.
export const npsDistintos = (nps: Array<string | null | undefined>) => [...new Set(nps.filter((x): x is string => !!x))];
