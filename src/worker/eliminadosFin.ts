import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { ORDER_ANULADO, ORDER_ENTREGADO, mergeRecords, updateRecord } from './records';
import { anularPedidos, avisar, prepararAviso } from './anuladosFin';
import { clavePedido } from './totales';
import { SIN_ARRANCAR } from './estadoVentas';
import { procesarSalidaClickup } from './clickup';
import { puedeEditarProduccion, replicaClickup } from './produccion';
import { orderProducts } from './productos';
import { montosDesdePedidos } from './montos';
import { ocsDePedidos } from './ordenescompra';
import { FACTURACION_ABIERTA } from './combinar';

// Pedidos ELIMINADOS en Finnegans (28/12/2026). Anular deja el documento, vacío (anuladosFin.ts); eliminar lo borra: Finnegans
// contesta 404 y el pedido no está en el informe. El control lo tomaba por «no anulado» y seguía vivo en el Hub.
//
// Un 404 solo no prueba nada (hay pedidos activos que lo dan), así que se da por eliminado recién cuando:
//   - Finnegans lo había informado antes (su total o sus renglones salieron de ahí) y ahora no está en el informe;
//   - contesta 404 con las dos formas de su número, en dos corridas separadas por 30 minutos o más;
//   - los pedidos de sus mismos días sí están en el informe (si no, es el informe el que vino cortado);
//   - no son más de MAX_JUNTOS a la vez: con más, no se anula ninguno y queda en Salud del Hub para revisarlo.
// Si en su lugar cargaron otro igual (mismo CUIT, unidad e importe, número mayor, sin arrancar), no se anula solo: se avisa, y
// Producción o un administrador le pasa todo al nuevo o dice que no es el mismo.

const ESPERA_MS = 30 * 60_000;
const MAX_JUNTOS = 3;
const DIAS_RECARGA = 30;
const VECINOS_DIAS = 3;

export interface Eliminado { record_id: number; visto_at: string; veces: number; confirmado_at: string | null; recarga_id: number | null; resuelto: 'anulado' | 'pasado' | null; resuelto_por: number | null; resuelto_at: string | null }

// Los que ya se vieron faltar y siguen sin resolver, de esa lista.
export async function vistosFaltar(db: D1Database, ids: number[]) {
  const { results } = await db.prepare('SELECT * FROM pedidos_eliminados WHERE resuelto IS NULL AND record_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<Eliminado>();
  return new Map(results.map((r) => [r.record_id, r]));
}
// Todavía no toca volver a preguntar por él: recién se vio faltar, o ya está confirmado y espera a una persona.
export const enEspera = (e: Eliminado | undefined) => !!e && (!!e.confirmado_at || Date.now() - Date.parse(e.visto_at) < ESPERA_MS);

// Finnegans lo había informado: el total lo escribió su informe, o sus renglones se leyeron de ahí.
export const estabaEnFinnegans = async (db: D1Database, id: number) => !!(await db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM changes WHERE record_id = ?1 AND prop = 'hs_total_price' AND source = 'finnegans')
  OR EXISTS (SELECT 1 FROM line_item_sync WHERE record_id = ?1 AND source = 'finnegans')`).bind(id).first());

export const anotarFalta = (db: D1Database, id: number) => db.prepare(`INSERT INTO pedidos_eliminados (record_id, visto_at) VALUES (?, ?)
  ON CONFLICT(record_id) DO UPDATE SET veces = veces + 1 WHERE resuelto IS NULL`).bind(id, now()).run();
// Volvió a contestar: no estaba eliminado.
export const olvidarFalta = (db: D1Database, id: number) => db.prepare('DELETE FROM pedidos_eliminados WHERE record_id = ? AND resuelto IS NULL').bind(id).run();

// Los que faltaron por segunda vez en esta corrida. `estan`: los pedidos del informe.
export async function confirmarEliminados(env: Env, ids: number[], estan: Set<string>) {
  const db = env.DB;
  const out = { eliminados: 0, recargas: 0, dudosos: 0 };
  const listos: number[] = [];
  for (const id of ids) {
    const { results } = await db.prepare(`SELECT json_extract(r.props, '$.pedido_finnegans') AS pedido FROM records r, records x
      WHERE x.id = ?1 AND r.id != x.id AND r.object_type = 'order' AND r.archived = 0 AND json_extract(r.props, '$.pedido_finnegans') LIKE 'PEDVTA%'
        AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?2
        AND substr(json_extract(r.props, '$.fecha_pedido'), 1, 10) BETWEEN date(substr(json_extract(x.props, '$.fecha_pedido'), 1, 10), ?3) AND date(substr(json_extract(x.props, '$.fecha_pedido'), 1, 10), ?4)`)
      .bind(id, ORDER_ANULADO, `-${VECINOS_DIAS} days`, `+${VECINOS_DIAS} days`).all<{ pedido: string }>();
    const adentro = results.filter((r) => estan.has(clavePedido(r.pedido) ?? '')).length;
    if (adentro && adentro > results.length - adentro) listos.push(id); else out.dudosos++;
  }
  if (listos.length > MAX_JUNTOS) { out.dudosos += listos.length; return out; }
  for (const id of listos) {
    const recarga = await buscarRecarga(db, id);
    if (recarga) {
      await db.prepare('UPDATE pedidos_eliminados SET confirmado_at = ?, recarga_id = ? WHERE record_id = ?').bind(now(), recarga.id, id).run();
      await avisarRecarga(db, id, recarga);
      out.recargas++;
    } else {
      await anularPedidos(env, [id], 'eliminado');
      await db.prepare("UPDATE pedidos_eliminados SET confirmado_at = ?1, resuelto = 'anulado', resuelto_at = ?1 WHERE record_id = ?2").bind(now(), id).run();
      out.eliminados++;
    }
  }
  return out;
}

// Los que se anularon solos y recién después cargaron de nuevo.
export async function recargasTardias(db: D1Database) {
  const { results } = await db.prepare(`SELECT e.record_id FROM pedidos_eliminados e JOIN records r ON r.id = e.record_id AND r.archived = 0
    WHERE e.resuelto = 'anulado' AND e.resuelto_por IS NULL AND e.recarga_id IS NULL AND e.confirmado_at > ? AND json_extract(r.props, '$.hs_pipeline_stage') = ? LIMIT 10`)
    .bind(new Date(Date.now() - DIAS_RECARGA * 86_400_000).toISOString(), ORDER_ANULADO).all<{ record_id: number }>();
  let n = 0;
  for (const { record_id: id } of results) {
    const recarga = await buscarRecarga(db, id);
    if (!recarga) continue;
    await db.prepare('UPDATE pedidos_eliminados SET recarga_id = ?, resuelto = NULL, resuelto_at = NULL WHERE record_id = ?').bind(recarga.id, id).run();
    await avisarRecarga(db, id, recarga);
    n++;
  }
  return n;
}

// Producción todavía no movió nada del pedido `r`.
const SIN_ARRANCAR_SQL = `NOT EXISTS (SELECT 1 FROM produccion a WHERE a.record_id = r.id AND a.estado NOT IN (${SIN_ARRANCAR.map((e) => `'${e}'`).join(', ')}))
  AND NOT EXISTS (SELECT 1 FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task WHERE p.record_id = r.id AND a.estado NOT IN (${SIN_ARRANCAR.map((e) => `'${e}'`).join(', ')}))`;

interface Recarga { id: number; name: string; pdv: string }
async function buscarRecarga(db: D1Database, id: number) {
  return db.prepare(`SELECT r.id, r.name, json_extract(r.props, '$.pdv_finnegans') AS pdv FROM records r, records x, pedidos_eliminados e
    WHERE x.id = ?1 AND e.record_id = x.id AND r.object_type = 'order' AND r.archived = 0 AND r.id != x.id
      AND COALESCE(json_extract(x.props, '$.cuit'), '') != '' AND json_extract(r.props, '$.cuit') = json_extract(x.props, '$.cuit')
      AND UPPER(json_extract(r.props, '$.unidad_de_negocio')) = UPPER(json_extract(x.props, '$.unidad_de_negocio'))
      AND json_extract(x.props, '$.hs_total_price') > 0 AND ABS(json_extract(r.props, '$.hs_total_price') - json_extract(x.props, '$.hs_total_price')) < 1
      AND CAST(json_extract(r.props, '$.pdv_finnegans') AS INTEGER) > CAST(json_extract(x.props, '$.pdv_finnegans') AS INTEGER)
      AND r.created_at > datetime(e.visto_at, '-10 days')
      AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') NOT IN (?2, ?3)
      AND NOT EXISTS (SELECT 1 FROM pedidos_eliminados y WHERE y.record_id = r.id OR (y.recarga_id = r.id AND y.record_id != x.id))
      AND ${SIN_ARRANCAR_SQL}
    ORDER BY CAST(json_extract(r.props, '$.pdv_finnegans') AS INTEGER) LIMIT 1`).bind(id, ORDER_ANULADO, ORDER_ENTREGADO).first<Recarga>();
}

async function avisarRecarga(db: D1Database, id: number, recarga: Recarga) {
  const a = await prepararAviso(db, id);
  if (a) await avisar(db, id, { ...a, detalle: `Parece que lo cargaron de nuevo como PDV ${recarga.pdv}: es del mismo cliente y por el mismo importe. En el pedido, Producción puede pasarle todo o anular este.` }, 'pdv_recarga_fin');
}

// Lo que muestra la ficha: del eliminado (`rol: 'eliminado'`) y del que cargaron en su lugar (`rol: 'recarga'`).
export async function eliminadoDe(db: D1Database, ctx: Ctx, id: number) {
  const e = await db.prepare(`SELECT e.*, o.name AS otro_nombre, json_extract(o.props, '$.pdv_finnegans') AS otro_pdv FROM pedidos_eliminados e
    LEFT JOIN records o ON o.id = CASE WHEN e.record_id = ?1 THEN e.recarga_id ELSE e.record_id END
    WHERE (e.record_id = ?1 OR e.recarga_id = ?1) AND e.confirmado_at IS NOT NULL AND (e.resuelto IS NULL OR e.resuelto = 'anulado' AND e.record_id = ?1) LIMIT 1`)
    .bind(id).first<Eliminado & { otro_nombre: string | null; otro_pdv: string | null }>();
  if (!e) return null;
  return { rol: e.record_id === id ? 'eliminado' as const : 'recarga' as const, desde: e.visto_at, resuelto: e.resuelto,
    otro: e.recarga_id ? { id: e.record_id === id ? e.recarga_id : e.record_id, nombre: e.otro_nombre, pdv: e.otro_pdv } : null,
    puede: !e.resuelto && puedeEditarProduccion(ctx.user) };
}

const exigir = (ctx: Ctx) => { if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Los pedidos eliminados en Finnegans los resuelven Producción y los administradores.'); };

// Los que esperan que alguien decida (con `recarga`) y los que todavía se están confirmando.
export async function listaEliminados(db: D1Database, ctx: Ctx) {
  exigir(ctx);
  const { results } = await db.prepare(`SELECT e.record_id AS id, r.name AS nombre, e.visto_at, e.confirmado_at, e.recarga_id, o.name AS recarga_nombre FROM pedidos_eliminados e
    JOIN records r ON r.id = e.record_id AND r.archived = 0 LEFT JOIN records o ON o.id = e.recarga_id WHERE e.resuelto IS NULL ORDER BY e.visto_at DESC LIMIT 100`)
    .all<{ id: number; nombre: string; visto_at: string; confirmado_at: string | null; recarga_id: number | null; recarga_nombre: string | null }>();
  return { pedidos: results.map((r) => ({ id: r.id, nombre: r.nombre, no_esta_desde: r.visto_at, confirmado: !!r.confirmado_at, recarga: r.recarga_id ? { id: r.recarga_id, nombre: r.recarga_nombre } : null })) };
}

export async function resolverEliminado(env: Env, ctx: Ctx, id: number, accion: unknown) {
  exigir(ctx);
  const db = env.DB;
  if (accion !== 'pasar' && accion !== 'anular') throw new HttpError(400, 'accion: pasar o anular.');
  const e = await db.prepare('SELECT * FROM pedidos_eliminados WHERE record_id = ?').bind(id).first<Eliminado>();
  if (!e?.confirmado_at || !e.recarga_id) throw new HttpError(404, 'Este pedido no está esperando que se decida qué hacer con él.');
  if (e.resuelto) throw new HttpError(409, 'Este pedido ya se resolvió.');
  if (accion === 'pasar') return pasarALaRecarga(env, ctx, id, e.recarga_id);
  const etapa = await db.prepare("SELECT json_extract(props, '$.hs_pipeline_stage') AS e FROM records WHERE id = ?").bind(id).first<{ e: string | null }>();
  if (etapa?.e !== ORDER_ANULADO) await anularPedidos(env, [id], 'eliminado');
  await db.prepare("UPDATE pedidos_eliminados SET resuelto = 'anulado', resuelto_por = ?, resuelto_at = ? WHERE record_id = ?").bind(ctx.user.id, now(), id).run();
  return { ok: true, accion, pedido: id, ocs: [] as string[] };
}

// Todo lo del eliminado pasa al nuevo, que conserva lo que viene de Finnegans (número, fechas, importes y productos). Es una
// combinación (mergeRecords): no se deshace, y el link del viejo lleva al nuevo.
async function pasarALaRecarga(env: Env, ctx: Ctx, viejo: number, nuevo: number) {
  const db = env.DB;
  if (await replicaClickup(db)) throw new HttpError(409, 'Con la réplica a ClickUp prendida, esto se hace en ClickUp.');
  const n = await db.prepare(`SELECT r.props, ${SIN_ARRANCAR_SQL} AS sin_arrancar FROM records r WHERE r.id = ? AND r.archived = 0`).bind(nuevo).first<{ props: string; sin_arrancar: number }>();
  const v = await db.prepare('SELECT props FROM records WHERE id = ? AND archived = 0').bind(viejo).first<{ props: string }>();
  if (!n || !v) throw new HttpError(409, 'Uno de los dos pedidos ya no está en el Hub.');
  const np = JSON.parse(n.props) as Record<string, unknown>, vp = JSON.parse(v.props) as Record<string, unknown>;
  if (np.hs_pipeline_stage === ORDER_ANULADO) throw new HttpError(409, 'El pedido nuevo está anulado.');
  if (!n.sin_arrancar) throw new HttpError(409, 'Producción ya arrancó el pedido nuevo: pasarle lo del viejo pisaría ese trabajo. Hay que revisarlo a mano.');
  if (np.factura_numero || vp.factura_numero || await db.prepare(`SELECT 1 FROM facturaciones WHERE record_id IN (?, ?) AND (${FACTURACION_ABIERTA} OR estado = 'emitida') LIMIT 1`).bind(viejo, nuevo).first()) {
    throw new HttpError(409, 'Uno de los dos tiene factura o una facturación en curso: hay que revisarlo a mano.');
  }
  // Si ya se había anulado, primero vuelve a como estaba, con sus artículos.
  let etapa = vp.hs_pipeline_stage;
  let detalle = vp.detalle_produccion;
  if (etapa === ORDER_ANULADO) {
    const c = await db.prepare("SELECT old_value FROM changes WHERE record_id = ? AND prop = 'hs_pipeline_stage' AND new_value = ? ORDER BY id DESC LIMIT 1").bind(viejo, ORDER_ANULADO).first<{ old_value: string | null }>();
    etapa = c?.old_value ?? np.hs_pipeline_stage;
    await updateRecord(db, ctx, 'order', viejo, { hs_pipeline_stage: etapa }, { system: true, strict: false });
    await db.prepare("INSERT INTO clickup_salida (record_id, action, user_id) VALUES (?, 'desanular', ?)").bind(viejo, ctx.user.id).run();
    await procesarSalidaClickup(env);
    const d = await db.prepare("SELECT json_extract(props, '$.detalle_produccion') AS d FROM records WHERE id = ?").bind(viejo).first<{ d: string | null }>();
    detalle = d?.d ?? null;
  }
  const ocs = [...new Set(((await ocsDePedidos(db, [viejo])).get(viejo) ?? []).map((o) => o.numero))];
  const conPdv = !!(await db.prepare('SELECT 1 FROM produccion WHERE record_id = ? AND es_pdv = 1 LIMIT 1').bind(viejo).first());
  if (conPdv) {
    // El PDV del nuevo, vacío y sin arrancar, deja su lugar al que ya venía trabajando Producción.
    const suyos = '(SELECT task_id FROM produccion WHERE pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?1))';
    const num = String(np.pdv_finnegans ?? ''), cliente = String(np.cliente_clickup ?? '').trim();
    await db.batch([
      ...['produccion_foto', 'produccion_boceto', 'produccion_auto_asignado'].map((t) => db.prepare(`DELETE FROM ${t} WHERE ${t === 'produccion_auto_asignado' ? 'pdv_task' : 'task_id'} IN ${suyos}`).bind(nuevo)),
      db.prepare('UPDATE line_items SET clickup_task = NULL, status = NULL WHERE record_id = ?').bind(nuevo),
      db.prepare(`DELETE FROM produccion WHERE task_id IN ${suyos}`).bind(nuevo),
      db.prepare(`UPDATE produccion SET npdv = ?2, vence = COALESCE(?3, vence), nombre = CASE WHEN es_pdv = 1 THEN ?4 ELSE nombre END
        WHERE pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?1)`)
        .bind(viejo, num, typeof np.fecha_de_entrega === 'string' ? np.fecha_de_entrega.slice(0, 10) : null, `PDV ${num}${cliente ? ` - ${cliente}` : ''}`),
    ]);
  }
  await mergeRecords(db, ctx, 'order', nuevo, viejo);
  await updateRecord(db, ctx, 'order', nuevo, { hs_pipeline_stage: etapa, ...(detalle ? { detalle_produccion: detalle } : {}) }, { system: true, strict: false });
  await db.prepare("UPDATE pedidos_eliminados SET resuelto = 'pasado', resuelto_por = ?, resuelto_at = ? WHERE record_id = ?").bind(ctx.user.id, now(), viejo).run();
  await montosDesdePedidos(db, [nuevo], ctx);
  // Los renglones del nuevo, atados a los artículos que llegaron. Si Finnegans no contesta ahora, se atan al abrir la ficha.
  await orderProducts(env, nuevo, np, { refresh: true }).catch((err) => console.error('eliminados: productos', nuevo, (err as Error).message));
  return { ok: true, accion: 'pasar' as const, pedido: nuevo, ocs };
}
