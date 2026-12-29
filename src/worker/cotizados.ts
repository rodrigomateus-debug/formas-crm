import { Hono } from 'hono';
import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { canWrite } from './auth';
import { puedeEnNegocio, negocioVisible } from './cotizaciones';
import { cruzar, type Cotizado, type CotDelNegocio, type Renglon } from './cotizadosCalc';
import { esGenerico, skuLimpio } from './talles';
import { nombreDeRenglon } from './genericos';
import { palabras } from './productos';
import { TIPO_SQL } from './servicios';
import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';

// Los productos que se cotizaron en un negocio (pedido de Rodrigo del 29/12/2026), para verlos sin entrar al cotizador, y
// cuáles se vendieron cuando hay pedido. Se calculan al leer, de la última versión de cada cotización: no hay una copia que
// pueda quedar vieja. Con varios pedidos (o entregas) cuentan los productos de todos; los anulados y los de beneficios al personal, no.

const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';

export interface ProductoCotizado extends Cotizado { foto: string | null }
export interface CotizadosNegocio { productos: ProductoCotizado[]; sin_cotizar: string[]; pedidos: number }

// Para una tanda de negocios (el tablero) o uno. Los que no tienen cotizaciones no vienen.
export async function cotizadosDe(db: D1Database, ids: number[]): Promise<Map<number, CotizadosNegocio>> {
  const out = new Map<number, CotizadosNegocio>();
  if (!ids.length) return out;
  const { results: cots } = await db.prepare(`SELECT id, numero, deal_id, productos FROM cotizaciones
    WHERE deal_id IN (SELECT value FROM json_each(?)) AND estado = 'vigente' AND descartada = 0 ORDER BY actualizada_at DESC, id DESC`)
    .bind(JSON.stringify(ids)).all<{ id: number; numero: string; deal_id: number; productos: string }>();
  if (!cots.length) return out;
  const porNegocio = new Map<number, CotDelNegocio[]>();
  const skus = new Set<string>();
  for (const c of cots) {
    const productos = JSON.parse(c.productos) as CotDelNegocio['productos'];
    for (const p of productos) if (p.sku && !esGenerico(p.sku)) { skus.add(p.sku.trim()); skus.add(skuLimpio(p.sku)); }
    porNegocio.set(c.deal_id, [...(porNegocio.get(c.deal_id) ?? []), { id: c.id, numero: c.numero, productos }]);
  }
  const con = JSON.stringify([...porNegocio.keys()]), codigos = JSON.stringify([...skus]);
  const PEDIDOS = `SELECT DISTINCT a.from_id AS deal_id, o.id FROM associations a JOIN records o ON o.id = a.to_id AND o.object_type = 'order' AND o.archived = 0
      AND COALESCE(o.stage_id, '') != '${ANULADO}' AND ${sinBeneficiosSql('o')} WHERE a.from_id IN (SELECT value FROM json_each(?)) AND a.from_type = 'deal' AND a.to_type = 'order'`;
  const [etapas, pedidos, renglones, dichos, fotosStp, fotosFicha] = await db.batch([
    db.prepare('SELECT r.id FROM records r JOIN stages s ON s.id = r.stage_id WHERE r.id IN (SELECT value FROM json_each(?)) AND s.is_closed = 1 AND s.is_won = 0').bind(con),
    db.prepare(PEDIDOS).bind(con),
    db.prepare(`WITH ped AS (${PEDIDOS}) SELECT ped.id AS pedido, li.code, li.name AS li_name, li.description, li.talle, li.grupo_talle, p.name AS ficha, ${TIPO_SQL()} AS tipo
      FROM ped JOIN line_items li ON li.record_id = ped.id LEFT JOIN products p ON p.code = li.code`).bind(con),
    db.prepare('SELECT deal_id, clave, resultado FROM cotizado_resultados WHERE deal_id IN (SELECT value FROM json_each(?))').bind(con),
    db.prepare("SELECT sku, image_url FROM stp_imagenes WHERE pedido = '' AND sku IN (SELECT value FROM json_each(?))").bind(codigos),
    db.prepare('SELECT code, image_url FROM products WHERE code IN (SELECT value FROM json_each(?)) AND image_url IS NOT NULL').bind(codigos),
  ]);
  const perdidos = new Set((etapas.results as Array<{ id: number }>).map((x) => x.id));
  const dePedido = new Map<number, Renglon[]>(), leidos = new Set<number>();
  for (const r of renglones.results as Array<{ pedido: number; code: string | null; li_name: string | null; description: string | null; talle: string | null; grupo_talle: string | null; ficha: string | null; tipo: string }>) {
    leidos.add(r.pedido);
    // Un envío o un setup no es un producto que se gane o se pierda.
    if (r.tipo === 'servicio') continue;
    dePedido.set(r.pedido, [...(dePedido.get(r.pedido) ?? []), { sku: r.code, nombre: nombreDeRenglon(r), talle: r.talle, grupo: r.grupo_talle }]);
  }
  const fotos = new Map<string, string>();
  for (const f of fotosFicha.results as Array<{ code: string; image_url: string }>) fotos.set(skuLimpio(f.code), f.image_url);
  for (const f of fotosStp.results as Array<{ sku: string; image_url: string }>) fotos.set(skuLimpio(f.sku), f.image_url);
  for (const [id, suyas] of porNegocio) {
    const susPedidos = (pedidos.results as Array<{ deal_id: number; id: number }>).filter((x) => x.deal_id === id).map((x) => x.id);
    const r = cruzar(suyas, {
      pedidos: susPedidos.length, sinLeer: susPedidos.filter((x) => !leidos.has(x)).length, perdido: perdidos.has(id), renglones: susPedidos.flatMap((x) => dePedido.get(x) ?? []),
      resultados: new Map((dichos.results as Array<{ deal_id: number; clave: string; resultado: 'ganado' | 'perdido' }>).filter((x) => x.deal_id === id).map((x) => [x.clave, x.resultado])),
    }, palabras);
    out.set(id, { ...r, pedidos: susPedidos.length, productos: r.productos.map((p) => ({ ...p, foto: p.sku && !esGenerico(p.sku) ? fotos.get(skuLimpio(p.sku)) ?? null : null })) });
  }
  return out;
}

const NADA: CotizadosNegocio = { productos: [], sin_cotizar: [], pedidos: 0 };

export const cotizadosApi = new Hono<{ Bindings: Env; Variables: { ctx: Ctx } }>();

// Quien ve el negocio.
cotizadosApi.get('/cotizaciones/productos', async (c) => {
  const id = Number(c.req.query('negocio')), db = c.env.DB;
  if (!id) throw new HttpError(400, 'Pasá «negocio».');
  await negocioVisible(db, c.get('ctx').user, id);
  return c.json((await cotizadosDe(db, [id])).get(id) ?? NADA);
});

// {negocio, clave, resultado: 'ganado' | 'perdido' | null}: la comercial del negocio (o un administrador) dice si se vendió.
// null vuelve a lo que dice el pedido.
cotizadosApi.put('/cotizaciones/productos', async (c) => {
  const ctx = c.get('ctx'), db = c.env.DB;
  canWrite(ctx);
  const b = await c.req.json<{ negocio?: number; clave?: string; resultado?: string | null }>().catch(() => ({} as { negocio?: number; clave?: string; resultado?: string | null }));
  const id = Number(b.negocio);
  if (!id || typeof b.clave !== 'string') throw new HttpError(400, 'Faltan «negocio» y «clave».');
  if (b.resultado !== null && b.resultado !== 'ganado' && b.resultado !== 'perdido') throw new HttpError(400, '«resultado» es ganado, perdido o null.');
  await puedeEnNegocio(db, ctx.user, id);
  const hoy = (await cotizadosDe(db, [id])).get(id) ?? NADA;
  const p = hoy.productos.find((x) => x.clave === b.clave);
  if (!p) throw new HttpError(404, 'Ese producto ya no está en las cotizaciones del negocio.');
  if (!hoy.pedidos) throw new HttpError(400, 'El negocio todavía no tiene un pedido.');
  if (p.estado === 'ganado' && !p.a_mano) throw new HttpError(400, 'Ese producto está en el pedido: figura como vendido.');
  if (b.resultado === null) await db.prepare('DELETE FROM cotizado_resultados WHERE deal_id = ? AND clave = ?').bind(id, b.clave).run();
  else await db.prepare(`INSERT INTO cotizado_resultados (deal_id, clave, resultado, user_id, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(deal_id, clave) DO UPDATE SET resultado = excluded.resultado, user_id = excluded.user_id, at = excluded.at`).bind(id, b.clave, b.resultado, ctx.user.id, now()).run();
  return c.json((await cotizadosDe(db, [id])).get(id) ?? NADA);
});
