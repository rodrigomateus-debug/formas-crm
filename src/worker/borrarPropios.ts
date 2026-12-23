// Borrar lo que uno creó (pedido de Rodrigo del 18/12/2026: una comercial cargó un pedido duplicado y no lo pudo borrar).
// Borrar es archivar (se puede restaurar desde la ficha). Administradores y managers borran cualquier registro, como
// siempre. El resto puede borrar los negocios y pedidos que creó (`records.created_by`, no el propietario actual),
// salvo que el pedido ya esté en marcha afuera del Hub: con factura, con PDV en Producción o con datos de Finnegans.
// En ese caso el borrado se frena con el motivo y lo que hay que hacer (combinarlo con el otro o pedírselo a un admin).
// Un negocio se frena igual si alguno de sus pedidos está en ese caso. Lo usan la ficha, la selección de la lista, la
// celular y el conector (archivar_registro), todos por las rutas de api.ts.
import { HttpError, type Ctx } from './env';
import { esMarketing } from './alcance';

const TIPOS_PROPIOS = new Set(['deal', 'order']);
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const lleno = (v: unknown) => v != null && String(v).trim() !== '';
const num = (v: unknown) => (lleno(v) && Number.isFinite(Number(v)) ? Number(v) : 0);

export const esAdminBorra = (ctx: Ctx) => ['admin', 'manager'].includes(ctx.user.role);

// Lo que frena el borrado de un pedido, en palabras. `facturacion`: hay una solicitud de factura que no se canceló;
// `produccion`: el PDV está en la tabla de Producción.
export function trabasPedido(p: Record<string, unknown>, o: { facturacion?: boolean; produccion?: boolean } = {}): string[] {
  const t: string[] = [];
  if (lleno(p.factura_numero) || o.facturacion) t.push('tiene factura');
  if (o.produccion || lleno(p.url_clickup)) t.push('tiene el PDV en Producción');
  if (lleno(p.pedido_finnegans) || lleno(p.url_pdv_finnegans) || lleno(p.remito_finnegans) || num(p.importe_cobrado) > 0) t.push('tiene datos de Finnegans');
  return t;
}

export const DUPLICADO = 'Si es un duplicado, combinalo con el otro (⋯ → «Combinar con otro…») o pedile a un administrador que lo borre.';

type Fila = { id: number; object_type: string; name: string; props: string; owner_id?: number | null; created_by: number | null; archived: number };

async function trabasDe(db: D1Database, filas: Fila[]) {
  if (!filas.length) return new Map<number, string[]>();
  const ids = JSON.stringify(filas.map((f) => f.id));
  const [fac, prod] = await Promise.all([
    db.prepare(`SELECT DISTINCT record_id AS id FROM facturaciones WHERE record_id IN (SELECT value FROM json_each(?)) AND estado NOT IN ('cancelada', 'error')`).bind(ids).all<{ id: number }>(),
    db.prepare('SELECT DISTINCT record_id AS id FROM produccion WHERE record_id IN (SELECT value FROM json_each(?))').bind(ids).all<{ id: number }>(),
  ]);
  const conFac = new Set(fac.results.map((r) => r.id));
  const conProd = new Set(prod.results.map((r) => r.id));
  return new Map(filas.map((f) => [f.id, trabasPedido(JSON.parse(f.props || '{}'), { facturacion: conFac.has(f.id), produccion: conProd.has(f.id) })]));
}

// ¿Puede esta persona borrar este registro? null = sí; si no, el motivo para mostrar.
export async function motivoNoBorra(db: D1Database, ctx: Ctx, id: number): Promise<string | null> {
  if (esAdminBorra(ctx)) return null;
  if (ctx.user.role === 'viewer') return 'Tu usuario es de solo lectura.';
  const r = await db.prepare('SELECT id, object_type, name, props, owner_id, created_by, archived FROM records WHERE id = ?').bind(id).first<Fila>();
  if (!r) return 'No existe.';
  if (!TIPOS_PROPIOS.has(r.object_type)) return 'Contactos y empresas los borra un administrador.';
  if (r.created_by !== ctx.user.id) return `Solo lo puede borrar quien lo creó o un administrador. ${DUPLICADO}`;
  // Marketing (23/12/2026): el lead que ya le pasó a una comercial es de ella.
  if (esMarketing(ctx.user) && r.owner_id != null && Number(r.owner_id) !== ctx.user.id) return 'Ya se lo asignaste a otra persona: lo puede borrar un administrador.';
  if (r.object_type === 'order') {
    const t = (await trabasDe(db, [r])).get(r.id) ?? [];
    if (t.length) return `No se puede borrar: el pedido ${unir(t)}. ${DUPLICADO}`;
    return null;
  }
  // Negocio: sus pedidos (no anulados ni borrados) no pueden estar en marcha afuera del Hub.
  const pedidos = (await db.prepare(`SELECT o.id, o.object_type, o.name, o.props, o.created_by, o.archived FROM associations a
      JOIN records o ON o.id = a.to_id AND o.object_type = 'order' AND o.archived = 0
      WHERE a.from_id = ? AND a.to_type = 'order' AND COALESCE(json_extract(o.props, '$.hs_pipeline_stage'), '') != ?`).bind(r.id, ANULADO).all<Fila>()).results;
  const trabas = await trabasDe(db, pedidos);
  const frena = pedidos.find((p) => trabas.get(p.id)?.length);
  if (frena) return `No se puede borrar: su pedido «${frena.name}» ${unir(trabas.get(frena.id)!)}. ${DUPLICADO}`;
  return null;
}

export async function asegurarPuedeBorrar(db: D1Database, ctx: Ctx, id: number) {
  const m = await motivoNoBorra(db, ctx, id);
  if (m) throw new HttpError(403, m);
}

function unir(t: string[]) {
  return t.length <= 1 ? t.join('') : `${t.slice(0, -1).join(', ')} y ${t[t.length - 1]}`;
}
