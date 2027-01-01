import { sinBeneficiosSql } from '../../web/src/beneficiosRegla';
import { diaAr, instanteAr, lunesDe, semanasCerradas, sumarDias } from '../eosReglas';
import { inicioVendedora } from './forecast';
import { UNIDADES } from './records';

// Los números del tablero de EOS que se cargan solos (docs/EOS.md). Cada uno sale de lo mismo que ya muestra el Inicio, con una
// foto por semana cerrada: se guarda el lunes a las 9 y después no cambia, aunque el pedido se anule o se corrija más tarde. Antes de
// esa hora se calcula en el momento y no se guarda, así entra lo que se carga el lunes temprano con fecha de la semana pasada.
// Los que son una foto de ahora (lo que hay abierto, lo que se estima) no se pueden reconstruir para atrás: empiezan la semana en
// que se suman al tablero.

export interface Fuente { nombre: string; unidad: 'n' | 'pesos' | 'pct'; regla: 'min' | 'max'; foto?: boolean; que: string }
export const FUENTES: Record<string, Fuente> = {
  pedidos_nuevos: { nombre: 'Pedidos nuevos', unidad: 'n', regla: 'min', que: 'Pedidos con fecha de esa semana, sin los anulados.' },
  ventas_semana: { nombre: 'Ventas de la semana', unidad: 'pesos', regla: 'min', que: 'Total sin IVA de los pedidos con fecha de esa semana, sin los anulados.' },
  ventas_mes: { nombre: 'Ventas del mes', unidad: 'pesos', regla: 'min', que: 'Total sin IVA de los pedidos del mes, desde el día 1 hasta el domingo de esa semana.' },
  venta_probable: { nombre: 'Venta probable a 30 días', unidad: 'pesos', regla: 'min', foto: true, que: 'La estimación a 30 días del Inicio, como estaba el lunes. Es de toda la empresa.' },
  negocios_nuevos: { nombre: 'Negocios nuevos', unidad: 'n', regla: 'min', que: 'Negocios creados esa semana.' },
  pedidos_entregados: { nombre: 'Pedidos entregados', unidad: 'n', regla: 'min', que: 'Pedidos que quedaron entregados esa semana.' },
  entregas_a_tiempo: { nombre: 'Entregas a tiempo', unidad: 'pct', regla: 'min', que: 'De los pedidos entregados esa semana que tenían fecha pactada, qué parte llegó ese día o antes.' },
  nc_abiertas: { nombre: 'No conformidades abiertas', unidad: 'n', regla: 'max', foto: true, que: 'Las que no estaban cerradas el lunes.' },
};
// La estimación mira los negocios de toda la empresa: no se abre por unidad.
export const conUnidad = (fuente: string) => fuente !== 'venta_probable';

const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6', ENTREGADO = '1237498998';   // etapas de pedidos (montos.ts)
const FECHA = "COALESCE(json_extract(r.props, '$.fecha_pedido'), CASE WHEN COALESCE(r.source, '') NOT LIKE 'clickup%' THEN substr(datetime(r.created_at, '-3 hours'), 1, 10) END)";
const ETAPA = "COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '')";

interface Dia { dia: string; n: number; monto?: number; tiempo?: number; pactados?: number }
const deUnidad = (u: string | null) => (u ? "AND UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) IN (SELECT value FROM json_each(?3))" : 'AND ?3 IS NULL');
const listaUnidad = (u: string | null) => (u ? JSON.stringify(UNIDADES[u].pedido) : null);

const TOPE = 2000;   // de las listas de una semana o de un mes
const entre = (desde: string, hasta: string) => [new Date(instanteAr(desde, '00:00')).toISOString(), new Date(instanteAr(sumarDias(hasta, 1), '00:00')).toISOString()];
// Qué cuenta cada uno: lo usan la cuenta por día y la lista de lo que hay detrás.
const NEGOCIOS = (u: string | null) => `r.object_type = 'deal' AND r.archived = 0 AND r.created_at >= ?1 AND r.created_at < ?2 ${u ? 'AND r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id = ?3)' : 'AND ?3 IS NULL'}`;
const ENTREGADO_EL = "substr(json_extract(r.props, '$.entregado_el'), 1, 10)", PACTADA = "NULLIF(substr(json_extract(r.props, '$.fecha_de_entrega'), 1, 10), '')";
const ENTREGAS = (u: string | null) => `r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND ${ETAPA} = '${ENTREGADO}' AND ${ENTREGADO_EL} BETWEEN ?1 AND ?2 ${deUnidad(u)}`;
const PEDIDOS = (u: string | null) => `r.object_type = 'order' AND r.archived = 0 AND ${sinBeneficiosSql()} AND ${ETAPA} != '${ANULADO}' AND ${FECHA} BETWEEN ?1 AND ?2 ${deUnidad(u)}`;

// Lo que pasó cada día entre dos fechas: de una consulta salen todas las semanas.
async function porDia(db: D1Database, fuente: string, unidad: string | null, desde: string, hasta: string): Promise<Dia[]> {
  if (fuente === 'negocios_nuevos') {
    return (await db.prepare(`SELECT substr(datetime(r.created_at, '-3 hours'), 1, 10) AS dia, COUNT(*) AS n FROM records r WHERE ${NEGOCIOS(unidad)} GROUP BY dia`)
      .bind(...entre(desde, hasta), unidad ? UNIDADES[unidad].team : null).all<Dia>()).results;
  }
  if (fuente === 'pedidos_entregados' || fuente === 'entregas_a_tiempo') {
    return (await db.prepare(`SELECT dia, COUNT(*) AS n, COUNT(pactada) AS pactados, SUM(CASE WHEN dia <= pactada THEN 1 ELSE 0 END) AS tiempo
      FROM (SELECT ${ENTREGADO_EL} AS dia, ${PACTADA} AS pactada FROM records r WHERE ${ENTREGAS(unidad)}) GROUP BY dia`).bind(desde, hasta, listaUnidad(unidad)).all<Dia>()).results;
  }
  return (await db.prepare(`SELECT ${FECHA} AS dia, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS monto FROM records r WHERE ${PEDIDOS(unidad)} GROUP BY dia`)
    .bind(desde, hasta, listaUnidad(unidad)).all<Dia>()).results;
}

// Los registros de una semana, uno por uno, con las mismas condiciones que la cuenta de arriba (eosDetras.ts).
export interface Registro { id: number; objeto: 'order' | 'deal'; nombre: string; dia: string; monto: number | null; pactada: string | null; pdv: string | null; etapa: string | null; unidad: string | null; persona: number | null }
export async function registrosDe(db: D1Database, fuente: string, unidad: string | null, semana: string): Promise<Registro[]> {
  const hasta = sumarDias(semana, 6), desde = fuente === 'ventas_mes' ? `${hasta.slice(0, 7)}-01` : semana;
  if (fuente === 'negocios_nuevos') {
    return (await db.prepare(`SELECT r.id, 'deal' AS objeto, r.name AS nombre, substr(datetime(r.created_at, '-3 hours'), 1, 10) AS dia, r.amount AS monto, NULL AS pactada, NULL AS pdv, s.label AS etapa, NULL AS unidad, r.owner_id AS persona
      FROM records r LEFT JOIN stages s ON s.id = r.stage_id WHERE ${NEGOCIOS(unidad)} ORDER BY r.created_at DESC LIMIT ${TOPE}`).bind(...entre(desde, hasta), unidad ? UNIDADES[unidad].team : null).all<Registro>()).results;
  }
  const entregas = fuente === 'pedidos_entregados' || fuente === 'entregas_a_tiempo', dia = entregas ? ENTREGADO_EL : FECHA;
  return (await db.prepare(`SELECT r.id, 'order' AS objeto, r.name AS nombre, ${dia} AS dia, r.amount AS monto, ${PACTADA} AS pactada, json_extract(r.props, '$.pdv_finnegans') AS pdv, json_extract(r.props, '$.hs_pipeline_stage') AS etapa,
      json_extract(r.props, '$.unidad_de_negocio') AS unidad, r.owner_id AS persona
    FROM records r WHERE ${entregas ? ENTREGAS(unidad) : PEDIDOS(unidad)}${fuente === 'entregas_a_tiempo' ? ` AND ${PACTADA} IS NOT NULL` : ''} ORDER BY dia DESC LIMIT ${TOPE}`).bind(desde, hasta, listaUnidad(unidad)).all<Registro>()).results;
}

async function foto(db: D1Database, fuente: string, unidad: string | null) {
  if (fuente === 'venta_probable') return (await inicioVendedora(db, null)).estimacion.mes;
  return (await db.prepare(`SELECT COUNT(*) AS n FROM no_conformidades WHERE estado != 'Cerrada' AND deleted_at IS NULL
    AND (?1 IS NULL OR UPPER(COALESCE(unidad, '')) IN (SELECT value FROM json_each(?1)))`).bind(listaUnidad(unidad)).first<number>('n')) ?? 0;
}

// Lo que da un número en cada una de esas semanas (el lunes en que empezó cada una). null: no hay con qué calcularlo.
export async function calcular(db: D1Database, fuente: string, unidad: string | null, semanas: string[], hoy: string) {
  const out = new Map<string, number | null>();
  if (!semanas.length) return out;
  if (FUENTES[fuente]?.foto) {
    const ultima = sumarDias(lunesDe(hoy), -7);
    if (semanas.includes(ultima)) out.set(ultima, await foto(db, fuente, unidad));
    return out;
  }
  const orden = [...semanas].sort(), hasta = sumarDias(orden[orden.length - 1], 6);
  const desde = fuente === 'ventas_mes' ? [orden[0], `${sumarDias(orden[0], 6).slice(0, 7)}-01`].sort()[0] : orden[0];
  const dias = await porDia(db, fuente, unidad, desde, hasta);
  for (const s of semanas) {
    const dom = sumarDias(s, 6), de = fuente === 'ventas_mes' ? `${dom.slice(0, 7)}-01` : s;
    const suyos = dias.filter((d) => d.dia >= de && d.dia <= dom), suma = (k: 'n' | 'monto' | 'tiempo' | 'pactados') => suyos.reduce((a, d) => a + Number(d[k] ?? 0), 0);
    out.set(s, fuente === 'entregas_a_tiempo' ? (suma('pactados') ? Math.round((1000 * suma('tiempo')) / suma('pactados')) / 10 : null)
      : fuente.startsWith('ventas_') ? Math.round(suma('monto')) : suma('n'));
  }
  return out;
}

export interface NumeroAuto { id: number; fuente: string | null; fuente_unidad: string | null }
// Completa las semanas que les faltan a los automáticos. Devuelve lo calculado que todavía no quedó fijo (antes del lunes a las 9).
export async function completarAutomaticos(db: D1Database, numeros: NumeroAuto[], ahora = Date.now()) {
  const autos = numeros.filter((n) => n.fuente && FUENTES[n.fuente]), sinFijar: Array<{ numero_id: number; semana: string; valor: number }> = [];
  if (!autos.length) return sinFijar;
  const hoy = diaAr(ahora), semanas = semanasCerradas(hoy), fija = ahora >= instanteAr(lunesDe(hoy), '09:00');
  const hay = new Set((await db.prepare('SELECT numero_id, semana FROM eos_valores WHERE numero_id IN (SELECT value FROM json_each(?)) AND semana >= ?')
    .bind(JSON.stringify(autos.map((n) => n.id)), semanas[semanas.length - 1]).all<{ numero_id: number; semana: string }>()).results.map((v) => `${v.numero_id}|${v.semana}`));
  const guardar: D1PreparedStatement[] = [], hechos = new Map<string, Map<string, number | null>>();
  for (const n of autos) {
    // De las fotos solo se puede sacar la de ahora: las semanas viejas que faltan quedan vacías y no se vuelven a pedir.
    const faltan = (FUENTES[n.fuente!].foto ? semanas.slice(0, 1) : semanas).filter((s) => !hay.has(`${n.id}|${s}`));
    if (!faltan.length) continue;
    const clave = `${n.fuente}|${n.fuente_unidad ?? ''}|${faltan.join()}`;   // el mismo número en dos equipos se calcula una vez
    if (!hechos.has(clave)) hechos.set(clave, await calcular(db, n.fuente!, n.fuente_unidad, faltan, hoy));
    for (const [semana, valor] of hechos.get(clave)!) {
      if (!fija && semana === semanas[0]) { if (valor != null) sinFijar.push({ numero_id: n.id, semana, valor }); continue; }
      guardar.push(db.prepare('INSERT OR IGNORE INTO eos_valores (numero_id, semana, valor, user_id, at) VALUES (?, ?, ?, NULL, ?)').bind(n.id, semana, valor, new Date(ahora).toISOString()));
    }
  }
  if (guardar.length) await db.batch(guardar);
  return sinFijar;
}

// La tarea de fondo: el lunes, a partir de las 9, deja fijos los de todos los equipos aunque nadie haya abierto EOS. Si ese día no
// corrió, los completa el primero que abra el tablero.
export async function fijarNumerosEos(env: { DB: D1Database }, ahora = Date.now()) {
  const hoy = diaAr(ahora);
  const lunes = lunesDe(hoy);
  if (hoy !== lunes || ahora < instanteAr(lunes, '09:00')) return 0;
  const { results } = await env.DB.prepare(`SELECT n.id, n.fuente, n.fuente_unidad FROM eos_numeros n JOIN eos_equipos e ON e.id = n.equipo_id AND e.activo = 1
    WHERE n.fuente IS NOT NULL AND n.archivado_at IS NULL AND NOT EXISTS (SELECT 1 FROM eos_valores v WHERE v.numero_id = n.id AND v.semana = ?)`)
    .bind(semanasCerradas(hoy, 1)[0]).all<NumeroAuto>();
  if (results.length) await completarAutomaticos(env.DB, results, ahora);
  return results.length;
}
