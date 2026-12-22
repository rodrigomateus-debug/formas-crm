import type { Ctx } from './env';
import { HttpError } from './env';
import { esMarketing, restringido, visibleSql } from './alcance';
import { STAGE } from './clickup';
import { sinTildes } from './records';
import { puedeTraerDesdeNegocio } from './produccionSincro';
import { numeroPdv, unidadDelNegocio } from './vinculos';
import { likeContiene, likeEmpieza } from './like';

// Elegir el N° de PDV de un negocio de una lista (pedido de Rodrigo del 17/12/2026: «que te busque en la base real de PDV así
// lo seleccionás exactamente y evitamos errores de tipeo»). Al pasar a «Pasos operativos» (o a «Cierre ganado» en Corporate),
// en la ficha del negocio, en la celular y por el conector, el campo «N° de PDV» busca entre los pedidos de venta que ya
// están en el Hub (los de Finnegans) y muestra número, cliente, monto, fecha y si ya están en otro negocio.
//
// - Lo que se ve es lo mismo que la lista de Pedidos de cada uno (visibleSql): una vendedora, sus pedidos y los de sus
//   clientes; Marketing no ve pedidos (la lista viene vacía y puede escribir el número igual).
// - Sin texto, con el negocio: los pedidos recientes de sus empresas que todavía no tienen negocio (lo más probable).
// - Si el número no está, se puede guardar igual (el pedido se asocia solo cuando llega, vinculos.ts) o traer los pedidos
//   nuevos de Finnegans (produccionSincro.ts), que desde acá puede tocar también el lado comercial, con el mismo turno.

const MAX = 8;
const DIAS_SUGERIDOS = 120;

export interface PedidoParaNegocio {
  id: number; pdv: number | null; nombre: string; cliente: string | null; monto: number | null; moneda: string | null;
  fecha: string | null; unidad: string | null; etapa: string | null; anulado: boolean;
  negocio: { id: number; name: string } | null;   // ya está en este negocio u otro
  otra_unidad: boolean;                          // de otra unidad que la del negocio: no se asociaría
}

// El número del PDV como texto, sin «PDV - » ni «PDV » adelante (así se guarda casi siempre: «31584»).
const PDV_SQL = "TRIM(REPLACE(REPLACE(CAST(json_extract(r.props, '$.pdv_finnegans') AS TEXT), 'PDV - ', ''), 'PDV ', ''))";

interface Fila {
  id: number; name: string; pdv: string | number | null; monto: number | null; moneda: string | null; fecha: string | null;
  unidad: string | null; etapa: string | null; cliente: string | null; cliente_fin: string | null; negocio_id: number | null; negocio: string | null;
}

export async function pedidosParaNegocio(db: D1Database, ctx: Ctx, opts: { q?: string; deal?: number | null }) {
  const user = ctx.user;
  const puede_traer = puedeTraerDesdeNegocio(user);
  if (esMarketing(user)) return { pedidos: [] as PedidoParaNegocio[], sugeridos: false, exacto: null, puede_traer: false };
  const q = String(opts.q ?? '').trim().slice(0, 80);
  const vis = restringido(user) ? ` AND ${visibleSql('r', user)}` : '';
  // El negocio: su unidad (para avisar si el pedido es de otra) y sus empresas (para los sugeridos). Tiene que verlo.
  let unidades: string[] | null = null;
  let empresas: number[] = [];
  if (opts.deal) {
    const d = await db.prepare(`SELECT r.id, r.pipeline_id FROM records r WHERE r.id = ? AND r.object_type = 'deal' AND r.archived = 0${vis}`)
      .bind(opts.deal).first<{ id: number; pipeline_id: string | null }>();
    if (!d) throw new HttpError(404, 'No se encontró el negocio.');
    unidades = await unidadDelNegocio(db, d.pipeline_id);
    empresas = (await db.prepare("SELECT to_id FROM associations WHERE from_id = ? AND to_type = 'company'").bind(d.id).all<{ to_id: number }>()).results.map((x) => x.to_id);
  }
  // Un número (con o sin «PDV», espacios o puntos de miles: « PDV - 30 867 »), o texto para buscar por cliente.
  const n = /^(?:pdv[-–]?)?\d{1,8}$/i.test(q.replace(/\s+/g, '').replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1')) ? numeroPdv(q) : null;
  const where: string[] = ["r.object_type = 'order'", 'r.archived = 0'];
  const binds: unknown[] = [];
  let sugeridos = false;
  if (n) { where.push(`${PDV_SQL} LIKE ?`); binds.push(likeEmpieza(n)); }
  else if (q.length >= 2) {
    // Por cliente o nombre del pedido (sin tildes), como el buscador de Pedidos.
    where.push("(r.busqueda LIKE ? OR r.name LIKE ? OR json_extract(r.props, '$.cliente_clickup') LIKE ?)");
    binds.push(likeContiene(sinTildes(q)), likeContiene(q), likeContiene(q));
  } else if (empresas.length) {
    sugeridos = true;
    where.push(`r.id IN (SELECT a.to_id FROM associations a WHERE a.to_type = 'order' AND a.from_id IN (${empresas.map(() => '?').join(', ')}))`);
    binds.push(...empresas);
    where.push("NOT EXISTS (SELECT 1 FROM associations x JOIN records d ON d.id = x.to_id AND d.archived = 0 WHERE x.from_id = r.id AND x.to_type = 'deal')");
    where.push("COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?"); binds.push(STAGE.anulado);
    where.push('r.created_at >= ?'); binds.push(new Date(Date.now() - DIAS_SUGERIDOS * 86_400_000).toISOString());
  } else return { pedidos: [] as PedidoParaNegocio[], sugeridos: false, exacto: null, puede_traer };
  const orden = n ? `CASE WHEN ${PDV_SQL} = ? THEN 0 ELSE 1 END, ` : '';
  const { results } = await db.prepare(`SELECT r.id, r.name, json_extract(r.props, '$.pdv_finnegans') AS pdv,
      json_extract(r.props, '$.hs_total_price') AS monto, json_extract(r.props, '$.hs_currency_code') AS moneda,
      COALESCE(json_extract(r.props, '$.fecha_pedido'), r.created_at) AS fecha, json_extract(r.props, '$.unidad_de_negocio') AS unidad,
      json_extract(r.props, '$.hs_pipeline_stage') AS etapa, json_extract(r.props, '$.cliente_clickup') AS cliente_fin,
      (SELECT c.name FROM associations a JOIN records c ON c.id = a.to_id AND c.archived = 0 WHERE a.from_id = r.id AND a.to_type = 'company'
        ORDER BY a.is_primary DESC, a.created_at LIMIT 1) AS cliente,
      (SELECT d.id FROM associations x JOIN records d ON d.id = x.to_id AND d.archived = 0 WHERE x.from_id = r.id AND x.to_type = 'deal' LIMIT 1) AS negocio_id,
      (SELECT d.name FROM associations x JOIN records d ON d.id = x.to_id AND d.archived = 0 WHERE x.from_id = r.id AND x.to_type = 'deal' LIMIT 1) AS negocio
    FROM records r WHERE ${where.join(' AND ')}${vis}
    ORDER BY ${orden}CASE WHEN json_extract(r.props, '$.hs_pipeline_stage') = ? THEN 1 ELSE 0 END, fecha DESC, r.id DESC LIMIT ${MAX}`)
    .bind(...binds, ...(n ? [String(n)] : []), STAGE.anulado).all<Fila>();
  const pedidos: PedidoParaNegocio[] = results.map((f) => {
    const u = f.unidad ? String(f.unidad).toUpperCase() : null;
    return {
      id: f.id, pdv: numeroPdv(f.pdv), nombre: f.name, cliente: f.cliente ?? f.cliente_fin ?? null,
      monto: f.monto == null || f.monto === ('' as unknown) ? null : Number(f.monto), moneda: f.moneda ?? null,
      fecha: f.fecha ? String(f.fecha).slice(0, 10) : null, unidad: f.unidad ?? null, etapa: f.etapa ?? null, anulado: f.etapa === STAGE.anulado,
      negocio: f.negocio_id ? { id: f.negocio_id, name: f.negocio ?? '' } : null,
      // Los de FP DEMO se pueden asociar con cualquier unidad (vinculos.ts).
      otra_unidad: !!(unidades && u && u !== 'FP DEMO' && !unidades.includes(u)),
    };
  });
  const exacto = n ? pedidos.find((p) => p.pdv === n) ?? null : null;
  return { pedidos, sugeridos, exacto, puede_traer };
}
