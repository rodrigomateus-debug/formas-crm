import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import { historico, parecidosA, mediana } from './forecast';
import { UNIDADES } from './records';
import { topeAtipicos } from './eosCalc';
export { cuartil, topeAtipicos } from './eosCalc';

// «EOS - KPIs» del Inicio comercial (pedido de Rodrigo del 17/12/2026), para las unidades Formas Shop, NoEstres y Corporate: tres
// números por unidad.
//
// 1. Estimación de ventas de los próximos 7 días. Negocio abierto por negocio abierto de los pipelines de la unidad:
//    - chance de ganarlo en 7 días: de los negocios cerrados del último año que estaban igual que este (mismo pipeline, misma
//      etapa y tanto tiempo quietos en ella como este), qué parte se ganó dentro de los 7 días siguientes. Así la tasa de
//      conversión por etapa y el lag time hasta el ganado salen juntos (forecast.ts, parecidosA). Se usan los de la vendedora
//      si hay 8 parecidos; si no, los de toda la unidad; con menos de 5 no hay historial y el negocio no suma.
//    - monto: el del negocio. Si no tiene (los leads de la tienda o de Darwin entran sin monto), el ticket típico: la mediana
//      de lo ganado en el último año por la vendedora en la unidad (o de la unidad, si ella tiene menos de 8 ganados).
//    - atípicos (outliers): un negocio con un monto fuera de lo normal para la unidad no entra. «Fuera de lo normal» es la
//      regla de Tukey sobre los montos ganados del último año de la unidad, en escala logarítmica (eosCalc.ts): más que el
//      tercer cuartil + 1,5 veces el rango intercuartil (IQR). Con menos de 8 ganados no se filtra. Se muestran aparte para que nadie piense que se perdieron.
//    Estimación = suma de monto × chance en 7 días.
// 2. Pedidos vendidos en los últimos 7 días (hoy y los 6 anteriores): pedidos de la unidad (unidad de negocio de Finnegans),
//    no anulados, por la fecha del pedido en Finnegans (fecha_pedido, como el Inicio de Dirección y el de Producción).
// 3. Ventas en $ de los últimos 7 días: el total sin IVA de esos pedidos.
// Al lado, los mismos dos números de los 7 días anteriores, para comparar.

// Corporate, desde el 17/12/2026 (Rodrigo: «Corporate para todos los de Corporate», con la gerencia).
export const UNIDADES_EOS = ['shop', 'noestres', 'corporate'] as const;
export type UnidadEos = (typeof UNIDADES_EOS)[number];
const NOMBRE: Record<UnidadEos, string> = { shop: 'Formas Shop', noestres: 'NoEstrés', corporate: 'Corporate' };
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';   // etapa «Anulado» de pedidos (montos.ts)
const DIA = 86_400_000, VENTANA = 7, MIN_TICKET = 8;

// Día de hoy en Argentina y el de hace n días (AAAA-MM-DD).
const diaAr = (t: number) => new Date(t - 3 * 3_600_000).toISOString().slice(0, 10);

// Las unidades EOS de un usuario: las de su equipo principal y sus equipos extra (Configuración → Usuarios).
export function unidadesEosDe(u: { team_id: number | null; extra_teams?: string | null } | null | undefined): UnidadEos[] {
  if (!u) return [];
  let extra: number[] = [];
  try { extra = JSON.parse(u.extra_teams ?? '[]').map(Number); } catch { /* sin equipos extra */ }
  const teams = new Set([u.team_id, ...extra].filter((t) => t != null).map(Number));
  return UNIDADES_EOS.filter((k) => teams.has(UNIDADES[k].team));
}

// De quién son los números: null, de toda la unidad; un id, de esa persona; varios ids, de esas personas (la gerencia: todo su
// equipo, alcance.ts gerenciaDe).
export async function kpisEos(db: D1Database, owners: number | number[] | null, unidad: UnidadEos, ahora = Date.now()) {
  const { team, pedido } = UNIDADES[unidad];
  const ob = owners == null ? [] : Array.isArray(owners) ? owners : [owners];
  // Una lista vacía no es «todos»: no hay a nadie que mirar.
  const ow = owners == null ? '' : ob.length ? ` AND r.owner_id IN (${ob.map(() => '?').join(', ')})` : ' AND 0';
  const ownerId = ob.length === 1 ? ob[0] : null;
  const hoy = diaAr(ahora), desde = diaAr(ahora - (VENTANA - 1) * DIA), antesDesde = diaAr(ahora - (2 * VENTANA - 1) * DIA), antesHasta = diaAr(ahora - VENTANA * DIA);
  const fechaPedido = `COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN COALESCE(r.source, '') NOT LIKE 'clickup%' THEN substr(datetime(r.created_at, '-3 hours'), 1, 10) END)`;
  const haceUnAnio = new Date(ahora - 365 * DIA).toISOString().slice(0, 10);
  const [abiertos, pipes, pedidos, ganadosAnio] = await db.batch([
    db.prepare(`SELECT r.id, r.name, r.owner_id, r.pipeline_id, r.stage_id, COALESCE(r.amount, 0) AS amount,
        COALESCE(r.stage_entered_at, (SELECT MAX(c.changed_at) FROM changes c WHERE c.record_id = r.id AND c.prop = 'dealstage'), r.created_at) AS entro
      FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0
        AND r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id = ?)${ow}`).bind(team, ...ob),
    db.prepare('SELECT id FROM pipelines WHERE team_id = ?').bind(team),
    db.prepare(`SELECT CASE WHEN ${fechaPedido} >= ? THEN 'ahora' ELSE 'antes' END AS cual, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS monto
      FROM records r WHERE r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?
        AND UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) IN (${pedido.map(() => '?').join(', ')})${ow}
        AND ${fechaPedido} BETWEEN ? AND ? GROUP BY cual`).bind(desde, ANULADO, ...pedido, ...ob, antesDesde, hoy),
    // Lo ganado en el último año en la unidad (todas las vendedoras): de acá salen el tope de atípicos y el ticket típico.
    // Aparte del historial de etapas (que se guarda unos minutos), así un ganado nuevo cuenta enseguida.
    db.prepare(`SELECT r.owner_id, r.amount AS monto FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_won = 1 AND r.amount > 0 AND r.close_date >= ?
        AND r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id = ?)`).bind(haceUnAnio, team),
  ]);
  const deals = abiertos.results as Array<{ id: number; name: string; owner_id: number | null; pipeline_id: string; stage_id: string; amount: number; entro: string }>;
  const hist = await historico(db, (pipes.results as Array<{ id: string }>).map((p) => p.id));

  const ganados = ganadosAnio.results as Array<{ owner_id: number | null; monto: number }>;
  const tope = topeAtipicos(ganados.map((h) => h.monto));
  const ticketUnidad = mediana(ganados.map((h) => h.monto));
  const tickets = new Map<number | null, number | null>();
  const ticketDe = (owner: number | null) => {
    if (!tickets.has(owner)) {
      const suyos = ganados.filter((h) => h.owner_id === owner).map((h) => h.monto);
      tickets.set(owner, suyos.length >= MIN_TICKET ? mediana(suyos) : ticketUnidad);
    }
    return tickets.get(owner) ?? 0;
  };

  let monto = 0, conChance = 0, sinHistorial = 0, sinMonto = 0, sinMontoAporte = 0;
  const atipicos: Array<{ id: number; name: string; owner_id: number | null; amount: number }> = [];
  const top: Array<{ id: number; name: string; owner_id: number | null; stage_id: string; amount: number; monto_estimado: boolean; p7: number; esperado: number }> = [];
  for (const d of deals) {
    if (tope != null && d.amount > tope) { atipicos.push({ id: d.id, name: d.name, owner_id: d.owner_id, amount: d.amount }); continue; }
    const { base, fuente, faltan } = parecidosA(d, hist, ahora);
    if (fuente === 'etapa') { sinHistorial++; continue; }
    const p7 = faltan.filter((x) => x <= VENTANA).length / base;
    if (p7 <= 0) continue;
    const estimado = d.amount <= 0;
    const m = estimado ? ticketDe(d.owner_id) : d.amount;
    const esperado = m * p7;
    monto += esperado; conChance++;
    if (estimado) { sinMonto++; sinMontoAporte += esperado; }
    top.push({ id: d.id, name: d.name, owner_id: d.owner_id, stage_id: d.stage_id, amount: m, monto_estimado: estimado, p7: Math.round(p7 * 100) / 100, esperado: Math.round(esperado) });
  }
  const ped = (cual: string) => (pedidos.results as Array<{ cual: string; n: number; monto: number }>).find((x) => x.cual === cual);
  return {
    unidad, nombre: NOMBRE[unidad], desde, hasta: hoy,
    estimacion: {
      monto: Math.round(monto), negocios: conChance, abiertos: deals.length, sin_historial: sinHistorial,
      sin_monto: { n: sinMonto, aporte: Math.round(sinMontoAporte), ticket: ticketDe(ownerId) ? Math.round(ticketDe(ownerId)) : null },
      atipicos: { n: atipicos.length, monto: atipicos.reduce((s, a) => s + a.amount, 0), tope: tope == null ? null : Math.round(tope), negocios: atipicos.sort((a, b) => b.amount - a.amount).slice(0, 5) },
      negocios_top: top.sort((a, b) => b.esperado - a.esperado).slice(0, 5),
    },
    pedidos: { n: Number(ped('ahora')?.n ?? 0), monto: Math.round(Number(ped('ahora')?.monto ?? 0)) },
    semana_anterior: { n: Number(ped('antes')?.n ?? 0), monto: Math.round(Number(ped('antes')?.monto ?? 0)), desde: antesDesde, hasta: antesHasta },
  };
}
