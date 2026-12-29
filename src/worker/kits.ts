import { now } from './env';

// Un artículo desglosado en piezas (kit_task; desde el 29/12/2026): el original es el resumen de sus piezas, como el PDV el
// de sus artículos (entregaPdv.ts). Se carga en las piezas; lo que se toca en el original va a todas (editarProduccion).
//
// - Cuentan las piezas que faltan entregar o, si no falta ninguna, las entregadas. Las anuladas, no.
// - La entrega real es la más alta: el producto sale armado. Proveedor, impresor y las demás fechas, el valor si todas tienen
//   el mismo; si no, «Varios» (en la base, vacío: así ninguna otra pantalla toma el de una sola pieza).
// - Queda guardado en el original. Al borrar la última pieza, el original sigue con esos datos y se vuelve a editar.
// - Entregas (Cronograma, Depósito, rótulos): solo el original. Ingresos, egresos y retiros: solo las piezas.

export const FECHAS_KIT = ['ingreso_proveedor', 'retiro_proveedor', 'egreso_impresor', 'retiro_impresor', 'ingreso_impresor'] as const;
export const COMUNES_KIT = ['proveedor', 'impresor', ...FECHAS_KIT] as const;
export const CAMPOS_KIT = ['entrega_real', ...COMUNES_KIT] as const;
type CampoKit = (typeof CAMPOS_KIT)[number];
type ComunKit = (typeof COMUNES_KIT)[number];
export const esCampoKit = (c: string): c is CampoKit => (CAMPOS_KIT as readonly string[]).includes(c);

const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const ANULADOS_SQL = "('anulado', 'anulada', 'cancelado')";
const CUENTAN = `FROM produccion h WHERE h.kit_task = ?1 AND h.estado NOT IN ${ANULADOS_SQL}
  AND (h.estado != 'entregados' OR NOT EXISTS (SELECT 1 FROM produccion o WHERE o.kit_task = ?1 AND o.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')))`;

// `a` no es la pieza de un artículo que está en Producción (una pieza suelta, sin su artículo, cuenta como cualquiera).
export const SIN_PIEZAS_SQL = (a: string) => `(${a}.kit_task IS NULL OR NOT EXISTS (SELECT 1 FROM produccion kk WHERE kk.task_id = ${a}.kit_task))`;
// `a` no está desglosado: para lo que se hace pieza por pieza (mail al impresor, ficha del proveedor).
export const SIN_DESGLOSAR_SQL = (a: string) => `NOT EXISTS (SELECT 1 FROM produccion hh WHERE hh.kit_task = ${a}.task_id)`;

// Las piezas que cuentan, para el resumen y para lo que se carga desde el original. Si están todas anuladas, todas.
export function piezasQueVan<T extends { estado: string }>(piezas: T[]): T[] {
  const vivas = piezas.filter((p) => !ANULADOS.includes(p.estado));
  const abiertas = vivas.filter((p) => p.estado !== 'entregados');
  return abiertas.length ? abiertas : vivas.length ? vivas : piezas;
}

// Deja el original como sale de sus piezas, en la misma tanda que el cambio de la pieza (varias a la vez no se pisan).
// `conservar`: lo que ninguna pieza tiene queda como estaba (para cuando no se cambió ese dato: se entregó o se borró una).
export function resumirKit(db: D1Database, kitTask: string, campos: readonly CampoKit[], conservar = false) {
  const sale = (c: CampoKit) => {
    const v = c === 'entrega_real' ? `(SELECT MAX(h.entrega_real) ${CUENTAN})`
      : `(SELECT CASE WHEN COUNT(DISTINCT COALESCE(h.${c}, '')) = 1 THEN MIN(h.${c}) END ${CUENTAN})`;
    return conservar ? `CASE WHEN EXISTS (SELECT 1 ${CUENTAN} AND h.${c} IS NOT NULL) THEN ${v} ELSE ${c} END` : v;
  };
  return db.prepare(`UPDATE produccion SET ${campos.map((c) => `${c} = ${sale(c)}`).join(', ')}, leido_at = ?2
    WHERE task_id = ?1 AND EXISTS (SELECT 1 ${CUENTAN})`).bind(kitTask, now());
}

// Lo que se ve en el original: los datos comunes de sus piezas y en cuáles no coinciden (`varios`). Lo que ninguna tiene, el
// del original: se desglosó antes de este cambio y ese dato quedó cargado solo ahí.
export type ResumenKit = Record<ComunKit, string | null> & { asignados: string; varios: ComunKit[] };
type Pieza = Record<ComunKit, string | null> & { estado: string; asignados: string };
export function resumenDePiezas(kit: Pieza, piezas: Pieza[]): ResumenKit {
  const van = piezasQueVan(piezas);
  const varios: ComunKit[] = [];
  const out = {} as Record<ComunKit, string | null>;
  for (const c of COMUNES_KIT) {
    const vs = new Set(van.map((p) => p[c] || null));
    if (vs.size > 1) { varios.push(c); out[c] = null; } else out[c] = [...vs][0] ?? kit[c] ?? null;
  }
  const gente = new Set(van.flatMap((p) => { try { const l = JSON.parse(p.asignados || '[]'); return Array.isArray(l) ? l.map(Number) : []; } catch { return []; } }));
  return { ...out, varios, asignados: JSON.stringify([...gente]) };
}

// Al desglosar (y al borrar la última pieza) lo que ya se marcó hecho o quedó colgado en el Cronograma sigue con quien lleva
// ese movimiento. Las entregas no: son siempre del original.
export const pasarMarcas = (db: D1Database, de: string, a: string[]) => [
  db.prepare(`INSERT OR IGNORE INTO cronograma_hechos (task_id, tipo, estado_antes, user_id, at, chofer)
    SELECT j.value, h.tipo, h.estado_antes, h.user_id, h.at, h.chofer FROM cronograma_hechos h, json_each(?2) j WHERE h.task_id = ?1 AND h.tipo != 'entrega'`).bind(de, JSON.stringify(a)),
  db.prepare(`INSERT OR IGNORE INTO cronograma_colgados (task_id, tipo, dir, motivo, fecha, user_id, at)
    SELECT j.value, c.tipo, c.dir, c.motivo, c.fecha, c.user_id, c.at FROM cronograma_colgados c, json_each(?2) j WHERE c.task_id = ?1 AND c.tipo != 'entrega'`).bind(de, JSON.stringify(a)),
  db.prepare("DELETE FROM cronograma_colgados WHERE task_id = ? AND tipo != 'entrega'").bind(de),
];

// ---------- En el Cronograma ----------

// Las piezas vivas de un artículo desglosado, en una columna de la consulta de movimientos (por el índice de kit_task).
export const PIEZAS_SQL = (a: string) => `(SELECT json_group_array(json_object('task_id', pz.task_id, 'nombre', pz.nombre, 'estado', pz.estado,
    ${FECHAS_KIT.map((c) => `'${c}', pz.${c}`).join(', ')})) FROM produccion pz WHERE pz.kit_task = ${a}.task_id AND pz.estado NOT IN ${ANULADOS_SQL})`;
export type PiezaMov = { task_id: string; nombre: string; estado: string } & Record<(typeof FECHAS_KIT)[number], string | null>;
export function leerPiezas(json: string | null | undefined): PiezaMov[] {
  if (!json || json === '[]') return [];
  try { return JSON.parse(json) as PiezaMov[]; } catch { return []; }
}
