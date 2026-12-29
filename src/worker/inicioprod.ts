import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import type { Ctx } from './env';
import { HttpError } from './env';
import { UNIDADES, ORDER_READY } from './records';
import { esVentas } from './alcance';

// Inicio de Producción (pedido de Rodrigo del 18/11/2026): para los perfiles Producción y Logística (y Admin y Dirección),
// números informativos de los pedidos en el período elegido:
// - pedidos ingresados (por la fecha del pedido en Finnegans), entregados y en curso hoy, por etapa;
// - cumplimiento de la fecha pactada: de los entregados, cuántos a tiempo y cuántos días tarde (fecha de entrega vs. entregado el);
// - tiempos de entrega (mediana y percentil 75, en días corridos): desde el pedido hasta la entrega y desde que quedó listo para
//   producción hasta la entrega (el pase a producción sale del historial de etapas, así que existe para los pedidos que
//   pasaron por ahí desde que están en el CRM);
// - lo mismo por unidad de negocio; los pedidos atrasados hoy, las entregas pactadas de los próximos 7 días y los remitos
//   que faltan.

const ENTREGADO = '1237498998';
const PARCIAL = 'entregado_parcial';
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
// Etapas desde las que el pedido está en manos de producción (la primera vez que entró a alguna).
const EN_PRODUCCION = [ORDER_READY, 'esperando_boceto', '1237498994'];
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const UNIDAD_DE: Record<string, string> = Object.fromEntries(Object.entries(UNIDADES).flatMap(([k, u]) => u.pedido.map((p) => [p, k])));

const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
// Fecha (AAAA-MM-DD) de Argentina de un instante ISO.
const diaAr = (iso: string) => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);
function cuantil(xs: number[], q: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round((s[lo] + (s[hi] - s[lo]) * (i - lo)) * 10) / 10;
}
const resumen = (xs: number[]) => ({ n: xs.length, mediana: cuantil(xs, 0.5), p75: cuantil(xs, 0.75), promedio: xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null });

interface Fila {
  id: number; name: string; owner_id: number | null; amount: number | null; unidad: string | null; etapa: string | null; cliente: string | null;
  fecha_pedido: string | null; pactada: string | null; entregado: string | null; estado_entrega: string | null; tipo: string | null; inicio_prod: string | null;
}

export async function inicioProduccion(db: D1Database, ctx: Ctx, q: Record<string, string | undefined>) {
  if (esVentas(ctx.user) && !ctx.user.direccion) throw new HttpError(403, 'El Inicio de Producción no está en el perfil Ventas.');
  const hoy = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
  const desde = DIA.test(q.desde ?? '') ? q.desde! : `${hoy.slice(0, 7)}-01`;
  const hasta = DIA.test(q.hasta ?? '') ? q.hasta! : hoy;
  if (desde > hasta) throw new HttpError(400, 'La fecha «desde» es posterior a «hasta».');
  const unidades = (q.unidades ?? '').split(',').filter((k) => UNIDADES[k]).flatMap((k) => UNIDADES[k].pedido);
  const en7 = new Date(Date.parse(`${hoy}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

  // Los pedidos que importan: ingresados o entregados en el período, o abiertos hoy. Sin Beneficios al personal (docs/BENEFICIOS.md).
  const { results } = await db.prepare(`SELECT r.id, r.name, r.owner_id, r.amount,
      UPPER(json_extract(r.props, '$.unidad_de_negocio')) AS unidad, json_extract(r.props, '$.hs_pipeline_stage') AS etapa,
      json_extract(r.props, '$.cliente_clickup') AS cliente,
      COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN r.source NOT LIKE 'clickup%' THEN substr(r.created_at, 1, 10) END) AS fecha_pedido,
      substr(json_extract(r.props, '$.fecha_de_entrega'), 1, 10) AS pactada, substr(json_extract(r.props, '$.entregado_el'), 1, 10) AS entregado,
      json_extract(r.props, '$.estado_entrega') AS estado_entrega, json_extract(r.props, '$.tipo_de_pedido') AS tipo,
      (SELECT MIN(c.changed_at) FROM changes c WHERE c.record_id = r.id AND c.prop = 'hs_pipeline_stage' AND c.new_value IN (${EN_PRODUCCION.map(() => '?').join(', ')})) AS inicio_prod
    FROM records r
    WHERE r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?
      ${unidades.length ? `AND UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) IN (${unidades.map(() => '?').join(', ')})` : ''}
      AND (COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?
        OR substr(json_extract(r.props, '$.entregado_el'), 1, 10) BETWEEN ? AND ?
        OR COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN r.source NOT LIKE 'clickup%' THEN substr(r.created_at, 1, 10) END) BETWEEN ? AND ?)`)
    .bind(...EN_PRODUCCION, ANULADO, ...unidades, ENTREGADO, desde, hasta, desde, hasta).all<Fila>();

  const enPeriodo = (d: string | null) => !!d && d >= desde && d <= hasta;
  const ingresados = results.filter((r) => enPeriodo(r.fecha_pedido));
  const entregados = results.filter((r) => r.etapa === ENTREGADO && enPeriodo(r.entregado));
  // En curso: todo lo que no está entregado del todo (los entregados en parte también: les falta entregar).
  const abiertos = results.filter((r) => r.etapa !== ENTREGADO);

  // Cumplimiento de lo pactado, en los entregados del período que tienen fecha pactada.
  const conPactada = entregados.filter((r) => r.pactada && r.entregado);
  const demoras = conPactada.map((r) => dias(r.pactada!, r.entregado!));
  const tarde = demoras.filter((d) => d > 0);
  // Tiempos (días corridos).
  const tiempos = (xs: Fila[]) => ({
    pedido_a_entrega: resumen(xs.filter((r) => r.fecha_pedido && r.entregado && r.entregado >= r.fecha_pedido).map((r) => dias(r.fecha_pedido!, r.entregado!))),
    produccion_a_entrega: resumen(xs.filter((r) => r.inicio_prod && r.entregado && r.entregado >= diaAr(r.inicio_prod)).map((r) => dias(diaAr(r.inicio_prod!), r.entregado!))),
    pedido_a_produccion: resumen(xs.filter((r) => r.inicio_prod && r.fecha_pedido && diaAr(r.inicio_prod) >= r.fecha_pedido).map((r) => dias(r.fecha_pedido!, diaAr(r.inicio_prod!)))),
  });
  const cumplimiento = (xs: Fila[]) => {
    const c = xs.filter((r) => r.pactada && r.entregado);
    const d = c.map((r) => dias(r.pactada!, r.entregado!));
    return { con_pactada: c.length, a_tiempo: d.filter((x) => x <= 0).length, tarde: d.filter((x) => x > 0).length, dias_tarde: resumen(d.filter((x) => x > 0)) };
  };

  const porUnidad = Object.entries(UNIDADES).map(([k]) => {
    const de = (r: Fila) => UNIDAD_DE[r.unidad ?? ''] === k;
    const ent = entregados.filter(de);
    return { unidad: k, ingresados: ingresados.filter(de).length, entregados: ent.length, abiertos: abiertos.filter(de).length,
      atrasados: abiertos.filter((r) => de(r) && r.pactada && r.pactada < hoy).length, ...cumplimiento(ent), ...tiempos(ent) };
  }).filter((u) => u.ingresados || u.entregados || u.abiertos);

  // En curso por etapa y por unidad de negocio (shop, corporate, noestres; «otra» si no tiene unidad). En «Entregado
  // parcial» el monto es solo lo que falta entregar (pedido de Rodrigo del 17/12/2026), no el total del pedido.
  const falta = await faltaEntregarMontos(db, abiertos.filter((r) => r.etapa === PARCIAL));
  const montoEnCurso = (r: Fila) => (r.etapa === PARCIAL ? falta.get(r.id) ?? Number(r.amount ?? 0) : Number(r.amount ?? 0));
  const etapas = new Map<string, { n: number; monto: number; unidades: Record<string, { n: number; monto: number }> }>();
  for (const r of abiertos) {
    const e = etapas.get(r.etapa ?? '') ?? { n: 0, monto: 0, unidades: {} };
    const k = UNIDAD_DE[r.unidad ?? ''] ?? 'otra';
    const x = e.unidades[k] ?? { n: 0, monto: 0 };
    const m = montoEnCurso(r);
    e.n++; e.monto += m; x.n++; x.monto += m;
    e.unidades[k] = x; etapas.set(r.etapa ?? '', e);
  }
  const lista = (r: Fila) => ({ id: r.id, name: r.name, cliente: r.cliente, owner_id: r.owner_id, unidad: UNIDAD_DE[r.unidad ?? ''] ?? null, etapa: r.etapa,
    pactada: r.pactada, fecha_pedido: r.fecha_pedido, evento: r.tipo === 'EVENTO' });
  const atrasados = abiertos.filter((r) => r.pactada && r.pactada < hoy).map((r) => ({ ...lista(r), dias_tarde: dias(r.pactada!, hoy) }))
    .sort((a, b) => b.dias_tarde - a.dias_tarde);
  const proximas = abiertos.filter((r) => r.pactada && r.pactada >= hoy && r.pactada <= en7).map(lista).sort((a, b) => a.pactada!.localeCompare(b.pactada!));
  const remitos = new Map<string, number>();
  for (const r of results.filter((x) => (x.etapa === ENTREGADO || x.etapa === PARCIAL) && enPeriodo(x.entregado) && x.estado_entrega)) {
    remitos.set(r.estado_entrega!, (remitos.get(r.estado_entrega!) ?? 0) + 1);
  }

  return {
    desde, hasta, hoy,
    kpis: {
      ingresados: ingresados.length, ingresados_monto: ingresados.reduce((s, r) => s + Number(r.amount ?? 0), 0),
      sin_fecha_pedido: results.filter((r) => !r.fecha_pedido).length,
      entregados: entregados.length, entregados_monto: entregados.reduce((s, r) => s + Number(r.amount ?? 0), 0),
      parciales: results.filter((r) => r.etapa === PARCIAL).length,
      abiertos: abiertos.length, atrasados: atrasados.length, proximos7: proximas.length,
      con_pactada: conPactada.length, a_tiempo: demoras.filter((d) => d <= 0).length, tarde: tarde.length, dias_tarde: resumen(tarde),
    },
    tiempos: tiempos(entregados),
    por_unidad: porUnidad,
    etapas: [...etapas].map(([etapa, v]) => ({ etapa, ...v })),
    atrasados: atrasados.slice(0, 20),
    proximas: proximas.slice(0, 20),
    remitos: [...remitos].map(([estado, n]) => ({ estado, n })).sort((a, b) => b.n - a.n),
  };
}

// ---------- Cuánto falta entregar de un pedido entregado en parte ----------
// Pedido de Rodrigo del 17/12/2026: en «Entregado parcial» capaz falta un solo producto de cada pedido, así que el monto
// que importa es el de lo que falta, no el del pedido entero. Por cada producto del pedido (sus renglones de Finnegans):
// - su artículo de Producción está «entregados» (o anulado): no falta nada;
// - es un kit con piezas: falta la parte de las piezas que no se entregaron (por cantidad);
// - el pedido va a varios lugares: falta lo que va a los lugares que todavía no se marcaron hechos;
// - si no, falta entero.
// El monto es el del pedido por la parte del valor de sus renglones (cantidad × precio con descuento) que falta, así queda
// en la misma base que el resto del tablero (con o sin IVA, como el total del pedido). Sin renglones con precio, el total.
export interface RenglonFalta { clave: string; valor: number; cantidad: number | null; estado: string | null; piezas: Array<{ estado: string; cantidad: number | null }> }
const NO_SE_ENTREGAN = ['anulado', 'anulada', 'cancelado'];
export function fraccionQueFalta(renglones: RenglonFalta[], lugares: Array<{ hecho: boolean; cantidades: Map<string, number> }>): number | null {
  const total = renglones.reduce((s, r) => s + r.valor, 0);
  if (!(total > 0)) return null;
  const varios = lugares.length > 1;
  let falta = 0;
  for (const r of renglones) {
    if (r.estado === 'entregados' || NO_SE_ENTREGAN.includes(r.estado ?? '')) continue;
    let parte = 1;
    const vivas = r.piezas.filter((p) => !NO_SE_ENTREGAN.includes(p.estado));
    if (vivas.length) {
      const peso = (p: { cantidad: number | null }) => (p.cantidad != null && p.cantidad > 0 ? p.cantidad : 1);
      parte = vivas.filter((p) => p.estado !== 'entregados').reduce((s, p) => s + peso(p), 0) / vivas.reduce((s, p) => s + peso(p), 0);
    } else if (varios && r.cantidad != null && r.cantidad > 0) {
      const hecho = lugares.filter((l) => l.hecho).reduce((s, l) => s + (l.cantidades.get(r.clave) ?? 0), 0);
      parte = Math.max(0, r.cantidad - hecho) / r.cantidad;
    }
    falta += r.valor * parte;
  }
  return Math.min(1, falta / total);
}

// Lo que falta entregar (en pesos) de cada pedido; sin dato para calcularlo, el pedido no está en el mapa.
export async function faltaEntregarMontos(db: D1Database, pedidos: Array<{ id: number; amount: number | null }>) {
  const out = new Map<number, number>();
  if (!pedidos.length) return out;
  const ids = JSON.stringify(pedidos.map((p) => p.id));
  const [li, pz, dirs, cants] = await db.batch([
    db.prepare(`SELECT li.record_id, li.code, COALESCE(pr.name, li.name, li.description, li.code, 'Producto') AS name, li.quantity, li.unit_price, li.discount,
        li.clickup_task, p.estado FROM line_items li LEFT JOIN products pr ON pr.code = li.code LEFT JOIN produccion p ON p.task_id = li.clickup_task
      WHERE li.record_id IN (SELECT value FROM json_each(?)) ORDER BY li.record_id, li.position, li.id`).bind(ids),
    db.prepare(`SELECT k.kit_task, k.estado, k.cantidad FROM produccion k WHERE k.kit_task IN (SELECT li.clickup_task FROM line_items li
      WHERE li.record_id IN (SELECT value FROM json_each(?)) AND li.clickup_task IS NOT NULL)`).bind(ids),
    db.prepare('SELECT id, record_id, hecho_at FROM entrega_direcciones WHERE record_id IN (SELECT value FROM json_each(?))').bind(ids),
    db.prepare(`SELECT c.direccion_id, c.clave, c.cantidad FROM entrega_cantidades c JOIN entrega_direcciones d ON d.id = c.direccion_id
      WHERE d.record_id IN (SELECT value FROM json_each(?))`).bind(ids),
  ]);
  const piezas = new Map<string, Array<{ estado: string; cantidad: number | null }>>();
  for (const p of pz.results as Array<{ kit_task: string; estado: string; cantidad: number | null }>) piezas.set(p.kit_task, [...(piezas.get(p.kit_task) ?? []), { estado: p.estado, cantidad: p.cantidad }]);
  const porDir = new Map<number, Map<string, number>>();
  for (const c of cants.results as Array<{ direccion_id: number; clave: string; cantidad: number }>) {
    const m = porDir.get(c.direccion_id) ?? new Map<string, number>(); m.set(c.clave, Number(c.cantidad)); porDir.set(c.direccion_id, m);
  }
  const lugares = new Map<number, Array<{ hecho: boolean; cantidades: Map<string, number> }>>();
  for (const d of dirs.results as Array<{ id: number; record_id: number; hecho_at: string | null }>) {
    lugares.set(d.record_id, [...(lugares.get(d.record_id) ?? []), { hecho: !!d.hecho_at, cantidades: porDir.get(d.id) ?? new Map() }]);
  }
  // La clave de cada producto es la misma que usa el reparto entre lugares (direcciones.ts, productosDelPedido).
  const renglones = new Map<number, RenglonFalta[]>();
  const vistas = new Map<string, number>();
  for (const r of li.results as Array<{ record_id: number; code: string | null; name: string; quantity: number | null; unit_price: number | null; discount: number | null; clickup_task: string | null; estado: string | null }>) {
    const base = (r.code?.trim() || r.name.trim()).toUpperCase();
    const k = `${r.record_id}|${base}`, n = (vistas.get(k) ?? 0) + 1;
    vistas.set(k, n);
    const valor = r.quantity != null && r.unit_price != null ? Number(r.quantity) * Number(r.unit_price) * (1 - Number(r.discount ?? 0) / 100) : 0;
    renglones.set(r.record_id, [...(renglones.get(r.record_id) ?? []), { clave: n === 1 ? base : `${base}#${n}`, valor: Math.max(0, valor),
      cantidad: r.quantity == null ? null : Number(r.quantity), estado: r.estado, piezas: r.clickup_task ? piezas.get(r.clickup_task) ?? [] : [] }]);
  }
  for (const p of pedidos) {
    const f = fraccionQueFalta(renglones.get(p.id) ?? [], lugares.get(p.id) ?? []);
    if (f != null) out.set(p.id, Math.round(Number(p.amount ?? 0) * f * 100) / 100);
  }
  return out;
}
