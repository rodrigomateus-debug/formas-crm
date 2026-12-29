import { now } from './env';
import { TAREAS_SERVICIO_SQL } from './servicios';

// La «Entrega real» del PDV se calcula sola (desde el 22/12/2026): es la más alta de las fechas de sus
// artículos. Antes se cambiaba a mano en el PDV y en cada artículo, y quedaban distintas.
//
// - Cuentan los artículos que faltan entregar, los mismos que se ven en el tablero y los mismos de la «Fecha real de
//   entrega» del pedido (entregaReal.ts). Con todo entregado, queda la más alta de los entregados.
// - Los anulados y los servicios (envío, setup) no cuentan. Los que no tienen fecha tampoco.
// - Un PDV sin artículos no tiene de dónde calcularla: se le pone a él, como antes.
// - Un artículo sin fecha propia va con la del PDV en el Cronograma, como siempre.
//
// Todo va en SQL, en la misma tanda (atómica) que el cambio del artículo: así varios a la vez (en lote, los talles) no se
// pisan entre sí.

const ANULADOS_SQL = "('anulado', 'anulada', 'cancelado')";
// Los artículos que cuentan del PDV `pdv` (una expresión SQL con su task_id), con el alias `h`.
const CUENTAN = (pdv: string) => `FROM produccion h WHERE h.pdv_task = ${pdv} AND h.es_pdv = 0 AND h.estado NOT IN ${ANULADOS_SQL}
  AND h.task_id NOT IN ${TAREAS_SERVICIO_SQL(`(SELECT q.record_id FROM produccion q WHERE q.task_id = ${pdv})`)}`;
const CALCULADA = (pdv: string) => `COALESCE((SELECT MAX(h.entrega_real) ${CUENTAN(pdv)} AND h.estado != 'entregados'), (SELECT MAX(h.entrega_real) ${CUENTAN(pdv)}))`;

// Deja la fecha del PDV como sale de sus artículos. `conservar`: si ninguno tiene fecha, queda la que tenía el PDV (para
// cuando lo que cambió no fue una fecha).
export const calcularEntregaPdv = (db: D1Database, pdvTask: string, conservar = false) =>
  db.prepare(`UPDATE produccion SET entrega_real = ${conservar ? `COALESCE(${CALCULADA('?1')}, entrega_real)` : CALCULADA('?1')}, leido_at = ?2
    WHERE task_id = ?1 AND es_pdv = 1 AND EXISTS (SELECT 1 ${CUENTAN('?1')})
      AND entrega_real IS NOT ${conservar ? `COALESCE(${CALCULADA('?1')}, entrega_real)` : CALCULADA('?1')}`).bind(pdvTask, now());

// Antes de cambiarle la fecha a unos artículos (`cambian`): los demás que no tienen una propia iban con la del PDV, y se
// quedan con ese día en vez de irse atrás de los que se mueven. `siempre` en el Cronograma, donde cada uno se ve en su día;
// desde Producción, solo si la del PDV no salía de sus artículos (la habían puesto a mano, antes de este cambio).
export const fijarSinFecha = (db: D1Database, pdvTask: string, cambian: string[], siempre: boolean) =>
  db.prepare(`UPDATE produccion SET entrega_real = COALESCE((SELECT k.entrega_real FROM produccion k WHERE k.task_id = produccion.kit_task), (SELECT p.entrega_real FROM produccion p WHERE p.task_id = ?1)), leido_at = ?3
    WHERE pdv_task = ?1 AND es_pdv = 0 AND entrega_real IS NULL AND estado NOT IN ${ANULADOS_SQL} AND task_id NOT IN (SELECT value FROM json_each(?2))
      AND (SELECT p.entrega_real FROM produccion p WHERE p.task_id = ?1) IS NOT NULL
      ${siempre ? '' : `AND (SELECT p.entrega_real FROM produccion p WHERE p.task_id = ?1) IS NOT ${CALCULADA('?1')}`}`).bind(pdvTask, JSON.stringify(cambian), now());

// Los artículos a los que va una fecha puesta en el PDV: los que faltan entregar o, si no falta ninguno, los entregados.
// `productos`: cuántos productos distintos son (los talles de una prenda son uno). Con uno solo, cambiar la del PDV es
// cambiar la de ese producto; con varios, no se sabe a cuál va y se cambia en cada uno. Las piezas van con su artículo (kits.ts).
type Art = { task_id: string; estado: string; grupo_talle?: string | null; kit_task?: string | null };
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
export function paraEntregaPdv<T extends Art>(arts: T[]) {
  const ids = new Set(arts.map((a) => a.task_id));
  const vivos = arts.filter((a) => !ANULADOS.includes(a.estado) && !(a.kit_task && ids.has(a.kit_task)));
  const abiertos = vivos.filter((a) => a.estado !== 'entregados');
  const van = abiertos.length ? abiertos : vivos;
  return { van, productos: new Set(van.map((a) => a.grupo_talle || a.task_id)).size };
}
export const ENTREGA_PDV_CALCULADA = 'La entrega real del PDV se calcula sola: es la más alta de sus artículos. Cambiá la de cada artículo.';
