import { ORDER_ANULADO, UNIDADES } from './records';
import { UNIDADES_EOS, type UnidadEos } from './eos';

// «Plata» de Prioridades: la venta contra el año anterior, en pesos ajustados por IPC y en dólar MEP (pedido de Ro del
// 20/12/2026: «la comparación con mismo período YTD año anterior y mismo mes año anterior en pesos IPC y un toggle en dólar
// MEP»). Ver docs/PRIORIDADES.md.
// - La venta por unidad y día viene de Finnegans (scripts/pedidos-totales.mjs → tabla ventas_dia, migración 0182): el Hub
//   no tiene los pedidos del año pasado. Las dos puntas se miden igual, con esa misma tabla.
// - IPC: la inflación mensual del INDEC que publica ArgentinaDatos (api.argentinadatos.com/v1/finanzas/indices/inflacion).
//   Cada mes se lleva a pesos del último IPC publicado; los meses sin IPC todavía cuentan como ese último.
// - Dólar MEP: la cotización «bolsa» de cada día (api.argentinadatos.com/v1/cotizaciones/dolares/bolsa). Cada día se pasa
//   con su cotización (o la última anterior, los fines de semana y feriados).
// - Los dos índices se guardan en settings ('indices_plata') y se vuelven a pedir cada 12 horas. Si la consulta falla, sigue
//   lo guardado; si no hay nada guardado, la comparación sale sin IPC ni dólar.

const CLAVE = 'indices_plata';
const DESDE_INDICES = '2023-01-01';
const VIGENCIA = 12 * 3600_000;
const API = 'https://api.argentinadatos.com/v1';
export interface Indices { at: string; ipc: Record<string, number>; mep: Record<string, number> }

// La corrida de Finnegans manda {desde, hasta, dias: {shop: {"2025-12-19": {monto, pedidos}}}}: los días de ese rango se
// reemplazan (un pedido anulado después deja de contar). Devuelve solo cuántos días guardó (el repo es público).
export async function aplicarVentas(db: D1Database, entrada: unknown) {
  const e = entrada as { desde?: unknown; hasta?: unknown; dias?: Record<string, Record<string, { monto?: unknown; pedidos?: unknown }>> } | null;
  const fecha = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const desde = fecha(e?.desde), hasta = fecha(e?.hasta);
  if (!e || !desde || !hasta || !e.dias || typeof e.dias !== 'object') return { dias: 0 };
  const filas: Array<[UnidadEos, string, number, number]> = [];
  for (const k of UNIDADES_EOS) {
    for (const [dia, v] of Object.entries(e.dias[k] ?? {})) {
      const monto = Number(v?.monto), pedidos = Number(v?.pedidos);
      if (!fecha(dia) || dia < desde || dia > hasta || !Number.isFinite(monto) || !Number.isFinite(pedidos)) continue;
      filas.push([k, dia, Math.round(monto * 100) / 100, Math.max(0, Math.round(pedidos))]);
    }
  }
  const borrar = db.prepare('DELETE FROM ventas_dia WHERE dia BETWEEN ? AND ?').bind(desde, hasta);
  const ins = db.prepare('INSERT INTO ventas_dia (unidad, dia, monto, pedidos) VALUES (?, ?, ?, ?) ON CONFLICT(unidad, dia) DO UPDATE SET monto = excluded.monto, pedidos = excluded.pedidos');
  await db.batch([borrar, ...filas.slice(0, 50).map((f) => ins.bind(...f))]);
  for (let i = 50; i < filas.length; i += 100) await db.batch(filas.slice(i, i + 100).map((f) => ins.bind(...f)));
  const vendedoras = await aplicarVentasVendedoras(db, desde, hasta, (e as { vendedoras?: unknown }).vendedoras);
  return { dias: filas.length, vendedoras };
}

// La venta de cada vendedora por mes (scripts/pedidos-totales.mjs ventasPorVendedora), en settings ('ventas_vendedoras'):
// {shop: {"Ana Pérez": {"2026-03": {monto, pedidos}}}}. Solo se reemplazan los meses que el rango cubre enteros (la corrida de
// cada hora trae 120 días y empieza a mitad de un mes: ese mes queda como lo dejó la corrida diaria). Devuelve cuántos meses.
const CLAVE_VENDEDORAS = 'ventas_vendedoras';
type VentaMes = { monto: number; pedidos: number };
export type VentasVendedoras = Partial<Record<UnidadEos, Record<string, Record<string, VentaMes>>>>;
export async function leerVentasVendedoras(db: D1Database): Promise<VentasVendedoras> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE_VENDEDORAS).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}
async function aplicarVentasVendedoras(db: D1Database, desde: string, hasta: string, entrada: unknown) {
  if (!entrada || typeof entrada !== 'object') return 0;
  const primerMes = desde.endsWith('-01') ? desde.slice(0, 7) : (() => { const [a, m] = desde.split('-').map(Number); return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 7); })();
  const ultimoMes = hasta.slice(0, 7);
  const cubierto = (mes: string) => mes >= primerMes && mes <= ultimoMes;
  const actual = await leerVentasVendedoras(db);
  // Primero se vacían los meses cubiertos (una vendedora que ese mes ya no tiene ventas queda en 0), después se cargan.
  for (const k of UNIDADES_EOS) for (const meses of Object.values(actual[k] ?? {})) for (const mes of Object.keys(meses)) if (cubierto(mes)) delete meses[mes];
  let n = 0;
  for (const k of UNIDADES_EOS) {
    const porNombre = (entrada as Record<string, unknown>)[k];
    if (!porNombre || typeof porNombre !== 'object') continue;
    for (const [nombre, meses] of Object.entries(porNombre as Record<string, unknown>)) {
      const quien = nombre.trim().slice(0, 80);
      if (!quien || !meses || typeof meses !== 'object') continue;
      for (const [mes, v] of Object.entries(meses as Record<string, { monto?: unknown; pedidos?: unknown }>)) {
        const monto = Number(v?.monto), pedidos = Number(v?.pedidos);
        if (!/^\d{4}-\d{2}$/.test(mes) || !cubierto(mes) || !Number.isFinite(monto) || !Number.isFinite(pedidos)) continue;
        ((actual[k] ??= {})[quien] ??= {})[mes] = { monto: Math.round(monto * 100) / 100, pedidos: Math.max(0, Math.round(pedidos)) };
        n++;
      }
    }
  }
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(CLAVE_VENDEDORAS, JSON.stringify(actual)).run();
  return n;
}

async function leerIndices(db: D1Database): Promise<Indices | null> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : null; } catch { return null; }
}

async function traerJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// IPC como nivel por mes (enero de 2023 = 100, encadenando la inflación mensual) y MEP por día, desde 2023.
export async function indices(db: D1Database): Promise<Indices | null> {
  const guardado = await leerIndices(db);
  if (guardado && Date.now() - Date.parse(guardado.at) < VIGENCIA) return guardado;
  try {
    const [inf, bolsa] = await Promise.all([traerJson(`${API}/finanzas/indices/inflacion`), traerJson(`${API}/cotizaciones/dolares/bolsa`)]);
    const ipc: Record<string, number> = {};
    let nivel = 100;
    for (const x of (Array.isArray(inf) ? inf : []) as Array<{ fecha?: string; valor?: number }>) {
      const mes = String(x.fecha ?? '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mes) || mes < DESDE_INDICES.slice(0, 7) || !Number.isFinite(Number(x.valor))) continue;
      nivel = mes === DESDE_INDICES.slice(0, 7) ? 100 : nivel * (1 + Number(x.valor) / 100);
      ipc[mes] = Math.round(nivel * 10000) / 10000;
    }
    const mep: Record<string, number> = {};
    for (const x of (Array.isArray(bolsa) ? bolsa : []) as Array<{ fecha?: string; venta?: number }>) {
      const dia = String(x.fecha ?? '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(dia) && dia >= DESDE_INDICES && Number(x.venta) > 0) mep[dia] = Number(x.venta);
    }
    if (!Object.keys(ipc).length || !Object.keys(mep).length) throw new Error('vacío');
    const nuevo: Indices = { at: new Date().toISOString(), ipc, mep };
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(CLAVE, JSON.stringify(nuevo)).run();
    return nuevo;
  } catch {
    return guardado;
  }
}

type Medida = { ars: number; ipc: number | null; usd: number | null; pedidos: number };
export interface Comparacion { actual: Medida; anterior: Medida; desde: string; hasta: string; desde_anterior: string; hasta_anterior: string }

const menosUnAnio = (d: string) => {
  const a = Number(d.slice(0, 4)) - 1, m = d.slice(5, 7);
  const ultimo = new Date(Date.UTC(a, Number(m), 0)).getUTCDate();
  return `${a}-${m}-${String(Math.min(Number(d.slice(8, 10)), ultimo)).padStart(2, '0')}`;
};

// Conversores a partir de los índices: a pesos del último IPC y a dólares del día.
export function conversores(ix: Indices | null) {
  const meses = ix ? Object.keys(ix.ipc).sort() : [];
  const ultimoMes = meses[meses.length - 1] ?? null;
  const base = ultimoMes ? ix!.ipc[ultimoMes] : null;
  const dias = ix ? Object.keys(ix.mep).sort() : [];
  const mepDe = (dia: string): number | null => {
    if (!dias.length) return null;
    let lo = 0, hi = dias.length - 1, r = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (dias[mid] <= dia) { r = mid; lo = mid + 1; } else hi = mid - 1; }
    return ix!.mep[dias[r >= 0 ? r : 0]];
  };
  const factorIpc = (dia: string): number | null => {
    if (!base || !ultimoMes) return null;
    const mes = dia.slice(0, 7);
    const nivel = mes > ultimoMes ? base : ix!.ipc[mes];
    return nivel ? base / nivel : null;
  };
  const ultimoMep = dias.length ? { valor: ix!.mep[dias[dias.length - 1]], fecha: dias[dias.length - 1] } : null;
  return { mepDe, factorIpc, ipc_hasta: ultimoMes, mep: ultimoMep };
}

// Lo de Beneficios al personal por unidad y día, para restarlo de la venta que viene de Finnegans. Son pocos: arranca por ellos.
export async function beneficiosPorDia(db: D1Database, desde: string, hasta: string) {
  const { results } = await db.prepare(`SELECT UPPER(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), '')) AS unidad, json_extract(r.props, '$.fecha_pedido') AS dia,
      SUM(COALESCE(r.amount, 0)) AS monto, COUNT(*) AS pedidos
    FROM beneficio_pedido b CROSS JOIN records r ON r.id = b.record_id AND r.archived = 0
    WHERE b.estado = 'si' AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ? AND json_extract(r.props, '$.fecha_pedido') BETWEEN ? AND ? GROUP BY 1, 2`)
    .bind(ORDER_ANULADO, desde, hasta).all<{ unidad: string; dia: string; monto: number; pedidos: number }>();
  const de = (u: string) => (Object.keys(UNIDADES) as UnidadEos[]).find((k) => UNIDADES[k].pedido.includes(u));
  return results.map((x) => ({ ...x, unidad: de(x.unidad) }));
}

// La venta de cada unidad (del mes y del año a hoy) contra los mismos días del año anterior. Solo la unidad entera: la tabla
// no separa por vendedora.
export async function compararConAnioAnterior(db: D1Database, unidades: UnidadEos[], hoy: string) {
  const ix = await indices(db);
  const cv = conversores(ix);
  const inicioMes = `${hoy.slice(0, 7)}-01`, inicioAnio = `${hoy.slice(0, 4)}-01-01`;
  const hoyAnt = menosUnAnio(hoy), inicioMesAnt = menosUnAnio(inicioMes), inicioAnioAnt = menosUnAnio(inicioAnio);
  const { results } = await db.prepare(`SELECT unidad, dia, monto, pedidos FROM ventas_dia
    WHERE (dia BETWEEN ? AND ?) OR (dia BETWEEN ? AND ?)`).bind(inicioAnioAnt, hoyAnt, inicioAnio, hoy)
    .all<{ unidad: UnidadEos; dia: string; monto: number; pedidos: number }>();
  // Finnegans no sabe cuáles son Beneficios al personal (docs/BENEFICIOS.md): se restan de su día.
  const casa = await beneficiosPorDia(db, inicioAnioAnt, hoy);
  for (const x of results) for (const b of casa) if (b.unidad === x.unidad && b.dia === x.dia) { x.monto -= b.monto; x.pedidos -= b.pedidos; }
  const vacio = (): Medida => ({ ars: 0, ipc: 0, usd: 0, pedidos: 0 });
  const sumar = (m: Medida, x: { dia: string; monto: number; pedidos: number }) => {
    m.ars += x.monto; m.pedidos += x.pedidos;
    const f = cv.factorIpc(x.dia); m.ipc = f == null || m.ipc == null ? null : m.ipc + x.monto * f;
    const d = cv.mepDe(x.dia); m.usd = d == null || m.usd == null ? null : m.usd + x.monto / d;
  };
  const redondear = (m: Medida): Medida => ({ ars: Math.round(m.ars), ipc: m.ipc == null ? null : Math.round(m.ipc), usd: m.usd == null ? null : Math.round(m.usd), pedidos: m.pedidos });
  const out: Partial<Record<UnidadEos, { mes: Comparacion; anio: Comparacion }>> = {};
  // Solo las unidades con venta cargada del año anterior: sin eso, «2025: sin ventas» parecía un dato y era que la lectura
  // diaria de Finnegans todavía no la había traído (21/12/2026).
  const hay = new Set(results.filter((x) => x.dia <= hoyAnt).map((x) => x.unidad));
  for (const k of unidades) {
    if (!hay.has(k)) continue;
    const mes = { a: vacio(), b: vacio() }, anio = { a: vacio(), b: vacio() };
    for (const x of results) {
      if (x.unidad !== k) continue;
      if (x.dia >= inicioAnio && x.dia <= hoy) { sumar(anio.a, x); if (x.dia >= inicioMes) sumar(mes.a, x); }
      else if (x.dia >= inicioAnioAnt && x.dia <= hoyAnt) { sumar(anio.b, x); if (x.dia >= inicioMesAnt) sumar(mes.b, x); }
    }
    out[k] = {
      mes: { actual: redondear(mes.a), anterior: redondear(mes.b), desde: inicioMes, hasta: hoy, desde_anterior: inicioMesAnt, hasta_anterior: hoyAnt },
      anio: { actual: redondear(anio.a), anterior: redondear(anio.b), desde: inicioAnio, hasta: hoy, desde_anterior: inicioAnioAnt, hasta_anterior: hoyAnt },
    };
  }
  return { por_unidad: out, ipc_hasta: cv.ipc_hasta, mep: cv.mep };
}
