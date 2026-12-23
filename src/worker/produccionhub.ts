import { NOMBRE_RENGLON_SQL } from './genericos';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { updateRecord, ORDER_READY } from './records';
import { anulacionPorSalir, readPdv, STAGE, type CuTask } from './clickup';
import { CAMPOS, completarProveedoresHub, enlazarPedido, puedeEditarProduccion, type FilaDb, estadoDeKit, estadosPec, guardarTareas, mailDeEmpresaSql, msDe, produccionConfig, UNIDADES_PEC } from './produccion';
import { articulosServicio, TIPO_SQL } from './servicios';
import { orderProducts } from './productos';
import { anuladoComoPedido } from './anuladosFin';
import { tareasAlEntregar } from './postentrega';
import { montosDesdePedidos } from './montos';
import { recalcularEntrega } from './remitos';
import { OutOfBudget, type Budget } from './budget';
import { asignarAlListo } from './produccionAsignar';
import { ETAPAS_CON_PRODUCCION, PDV_EN_OTRO_PEDIDO_SQL, SIN_PDV_SQL } from './pedidosSinPdv';

// El Hub como fuente de Producción (pedido de Rodrigo del 07/12/2026: desde el 09/12 Producción trabaja solo en el Hub).
// Con la réplica a ClickUp apagada (Configuración de Producción, `replica_clickup`):
//   - lo que se edita en Producción queda solo en el Hub (produccion.ts, `escribir` no sale);
//   - la etapa del pedido sale de los estados guardados acá (etapaDesdeProduccion), no de releer ClickUp;
//   - los PDV de los pedidos nuevos los arma el Hub con los productos del pedido de Finnegans (crearPdvsDelHub);
//   - pasar a «pdv», anular y desanular el pedido cambian los estados acá (salidaLocal);
//   - la sincronización con ClickUp no corre. Volver a prenderla deja todo como antes: lo que nació en el Hub (id «hub-…»)
//     sigue solo en el Hub.

// Literales: este módulo y produccion.ts se importan entre sí (CERRADOS todavía no existe al cargar).
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const NO_SE_ANULAN = ['entregados', 'parcial entregado', ...ANULADOS];
export const esDelHub = (taskId: string) => taskId.startsWith('hub-');
const idNuevo = () => `hub-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

// Lo que se le mandaría a ClickUp para crear una tarea (produccion.ts, agregarPieza).
export interface TareaNueva {
  name: string; parent?: string; status?: string; assignees?: number[]; due_date?: number; description?: string;
  custom_fields?: Array<{ id: string; value: unknown }>;
}
// La misma tarea, nacida en el Hub: con su id propio y la forma que guardarTareas sabe leer.
export function tareaDelHub(t: TareaNueva, id = idNuevo()): CuTask {
  const ms = String(Date.now());
  return {
    id, name: t.name, parent: t.parent ?? null, url: '', status: { status: t.status ?? 'ingreso de pedido' }, description: t.description ?? '',
    text_content: t.description ?? '', due_date: t.due_date ? String(t.due_date) : null, date_created: ms, date_updated: ms,
    assignees: (t.assignees ?? []).map((a) => ({ id: a })),
    custom_fields: (t.custom_fields ?? []).map((c) => ({ id: c.id, name: '', type: 'text', value: c.value })),
  };
}

interface FilaHub { task_id: string; pdv_task: string; es_pdv: number; estado: string; npdv: string | null; codigo: string | null; kit_task: string | null;
  record_id: number | null; entrega_real: string | null; url: string | null; cliente: string | null; vendedor: string | null }

// El estado del PDV y la etapa del pedido, con lo que está en el Hub (lo que hacían las automatizaciones de ClickUp con el
// estado del PDV y la sincronización con el pedido: clickup.ts, upsertPdv).
export async function etapaDesdeProduccion(env: Env, ctx: Ctx, pdvTask: string) {
  const db = env.DB;
  const pdv = await db.prepare('SELECT * FROM produccion WHERE task_id = ? AND es_pdv = 1').bind(pdvTask).first<FilaHub>();
  if (!pdv) return 'omitido';
  const arts = (await db.prepare('SELECT task_id, estado, codigo, kit_task FROM produccion WHERE pdv_task = ? AND es_pdv = 0').bind(pdvTask)
    .all<Pick<FilaHub, 'task_id' | 'estado' | 'codigo' | 'kit_task'>>()).results.filter((a) => !a.kit_task);
  const servicios = await articulosServicio(db, pdv.record_id, arts.map((a) => ({ task_id: a.task_id, code: a.codigo })));
  // El estado del PDV sale de sus artículos (sin los servicios), como el de un kit; anulado queda anulado.
  let estado = pdv.estado;
  const reales = arts.filter((a) => !servicios.has(a.task_id));
  if (!ANULADOS.includes(estado) && reales.length) {
    const e = estadoDeKit(reales.map((a) => a.estado), (await estadosPec(db)).map((x) => x.status));
    if (e && e !== estado) {
      await db.prepare('UPDATE produccion SET estado = ?, actualizado = ?, leido_at = ? WHERE task_id = ?').bind(e, Date.now(), now(), pdvTask).run();
      estado = e;
    }
  }
  if (!pdv.record_id) return 'omitido';
  const rec = await db.prepare("SELECT props FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(pdv.record_id).first<{ props: string }>();
  if (!rec) return 'omitido';
  const grupos = new Map((await db.prepare('SELECT task_id, grupo_talle FROM produccion WHERE pdv_task = ? AND grupo_talle IS NOT NULL').bind(pdvTask)
    .all<{ task_id: string; grupo_talle: string }>()).results.map((r) => [r.task_id, r.grupo_talle]));
  const t: CuTask = {
    id: pdvTask, name: `PDV ${pdv.npdv ?? ''}`, url: pdv.url ?? '', status: { status: estado },
    custom_fields: pdv.entrega_real ? [{ name: 'ENTREGAS (FECHA REAL)', type: 'text', value: pdv.entrega_real }] : [],
    subtasks: arts.map((a) => ({ id: a.task_id, name: '', url: '', status: { status: a.estado } })),
  };
  const r = readPdv(t, servicios, grupos);
  const cur = JSON.parse(rec.props) as Record<string, unknown>;
  const change: Record<string, unknown> = {};
  if (r.detalle && r.detalle !== cur.detalle_produccion) change.detalle_produccion = r.detalle;
  const entregado = r.stage === STAGE.entregado || r.stage === STAGE.parcial ? r.entregado : null;
  if (entregado && entregado !== cur.entregado_el) change.entregado_el = entregado;
  // Un pedido anulado (en Finnegans o por administración) no lo revive un cambio en Producción (anuladosFin.ts).
  if (r.stage && r.stage !== cur.hs_pipeline_stage && !(await anulacionPorSalir(db, pdv.record_id))
    && !(cur.hs_pipeline_stage === STAGE.anulado && await anuladoComoPedido(db, pdv.record_id))) change.hs_pipeline_stage = r.stage;
  if (!Object.keys(change).length) return 'igual';
  const actor = ctx.actor ?? { name: ctx.user.name, userId: ctx.user.id };
  await updateRecord(db, { ...ctx, actor }, 'order', pdv.record_id, change, { system: true, strict: false });
  if ('hs_pipeline_stage' in change) {
    if (change.hs_pipeline_stage === STAGE.anulado || cur.hs_pipeline_stage === STAGE.anulado) await montosDesdePedidos(db, [pdv.record_id], ctx);
    if (change.hs_pipeline_stage === STAGE.entregado) {
      await tareasAlEntregar(db, ctx, pdv.record_id, { npdv: pdv.npdv ?? '', cliente: pdv.cliente ?? '', vendedor: pdv.vendedor ?? '', recibido: entregado,
        ownerId: (cur.owner_id ?? null) as number | null }).catch((e) => console.error('post-entrega', pdv.npdv, (e as Error).message));
    }
    await recalcularEntrega(env, pdv.record_id).catch((e) => console.error('entrega', pdv.npdv, (e as Error).message));
  }
  return 'actualizado';
}

// ---------- Lo que el pedido le pedía a ClickUp, hecho en el Hub ----------

type CambioEstado = { id: string; antes: string; despues: string };
// Una acción de la cola clickup_salida sin réplica: devuelve el resultado (el mismo formato que contra ClickUp) y los PDV
// del pedido, para releer su etapa.
export async function salidaLocal(db: D1Database, recordId: number, action: string, antes: Record<string, string>) {
  const filas = (await db.prepare(`SELECT task_id, estado, es_pdv FROM produccion
      WHERE pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?)`).bind(recordId)
    .all<{ task_id: string; estado: string; es_pdv: number }>()).results;
  const pdvs = filas.filter((f) => f.es_pdv).map((f) => f.task_id);
  const cambios: CambioEstado[] = [];
  if (action === 'adjuntar_boceto' || action === 'adjuntar_logo') return { result: { omitido: 'Sin réplica a ClickUp: el boceto y el logo quedan en el Hub.' }, cambios, pdvs };
  if (!pdvs.length) return { result: { sin_pdv: true }, cambios, pdvs };
  if (action === 'pasar_a_pdv') {
    for (const f of filas) if (f.estado === 'ingreso de pedido') cambios.push({ id: f.task_id, antes: f.estado, despues: 'pdv' });
    return { result: { movidas: cambios.length }, cambios, pdvs };
  }
  if (action === 'anular') {
    for (const f of filas) if (f.es_pdv ? !ANULADOS.includes(f.estado) : !NO_SE_ANULAN.includes(f.estado)) cambios.push({ id: f.task_id, antes: f.estado, despues: 'anulado' });
    return { result: { anuladas: cambios.length, antes: Object.fromEntries(cambios.map((c) => [c.id, c.antes])), cambios }, cambios, pdvs };
  }
  // Desanular: cada una vuelve al estado que tenía, si sigue anulada.
  for (const f of filas) if (antes[f.task_id] && ANULADOS.includes(f.estado)) cambios.push({ id: f.task_id, antes: f.estado, despues: antes[f.task_id] });
  return { result: { vueltas: cambios.length, cambios }, cambios, pdvs };
}

// ---------- Los PDV de los pedidos nuevos ----------

// Los pedidos de Finnegans creados desde que se apagó la réplica que todavía no tienen PDV en Producción: el Hub les arma
// el PDV (con el número de PDV de Finnegans) y un artículo por cada producto del pedido (los servicios no se producen).
// Arrancan en «ingreso de pedido», o en «pdv» si el pedido ya está listo para producción. De a pocos por corrida.
// `budget`: el tope de consultas de quien lo llama (el botón «Traer pedidos nuevos», produccionSincro.ts): si se acaba,
// los que faltan quedan para la próxima corrida y `quedan` lo dice.
// Desde el día del corte entero, no desde la hora: Finnegans da de alta los pedidos con su fecha a las 12:00 UTC
// (created_at = fecha_pedido al mediodía) y la réplica se apagó el 10/12/2026 a las 12:08 UTC, así que los pedidos del
// 10/12 que entraron después quedaban «viejos» y sin PDV en ningún lado (PDV 32041, 18/12). Los de ese día que ya tienen
// su PDV de ClickUp no se repiten: los filtra el NOT EXISTS.
// Red de seguridad (pedido de Rodrigo del 18/12/2026: «que no vuelva a pasar»): además, cualquier pedido en «Listo para
// producción» o más adelante sin PDV, aunque sea de antes del corte (de los últimos 180 días), porque ya lo están
// esperando. Lo que igual quede afuera (sin N° de PDV, sin unidad, sin productos) lo muestra el chequeo de Salud del Hub
// «pedido_sin_pdv» (chequeos.ts), que mira la guardia todos los días.
// Los que ya tienen productos leídos van primero: un pedido sin productos se vuelve a revisar en cada corrida y, si hay
// muchos, tapaban a los que sí se pueden armar.
export async function crearPdvsDelHub(env: Env, limite = 10, budget?: Budget, ids?: number[]) {
  const db = env.DB;
  const cfg = await produccionConfig(db);
  if (cfg.replica_clickup || !cfg.hub_desde) return { skipped: 'La réplica a ClickUp está prendida: los PDV vienen de ClickUp.' };
  // Con `ids` (el «Arreglar» del chequeo), esos pedidos aunque no entren por fecha.
  const cuales = ids ? `r.id IN (SELECT value FROM json_each(?5))`
    : `(r.created_at >= substr(?1, 1, 10) OR (COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') IN (SELECT value FROM json_each(?5))
        AND r.created_at >= datetime('now', '-180 days')))`;
  const { results } = await db.prepare(`SELECT r.id, r.name, r.owner_id, r.props FROM records r
    WHERE ${SIN_PDV_SQL} AND ${cuales} AND NOT ${PDV_EN_OTRO_PEDIDO_SQL}
      AND json_extract(r.props, '$.pdv_finnegans') IS NOT NULL AND json_extract(r.props, '$.pedido_finnegans') IS NOT NULL
      AND upper(json_extract(r.props, '$.unidad_de_negocio')) IN (SELECT value FROM json_each(?2))
      AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') NOT IN (SELECT value FROM json_each(?3))
    ORDER BY EXISTS (SELECT 1 FROM line_items li WHERE li.record_id = r.id) DESC, r.id DESC LIMIT ?4`)
    // ?5: los ids con `ids`; las etapas sin. ?1 (el corte) no se usa con `ids`.
    .bind(...(ids ? [null, JSON.stringify(UNIDADES_PEC), JSON.stringify([STAGE.anulado, STAGE.entregado]), limite, JSON.stringify(ids)]
      : [cfg.hub_desde, JSON.stringify(UNIDADES_PEC), JSON.stringify([STAGE.anulado, STAGE.entregado]), limite, JSON.stringify(ETAPAS_CON_PRODUCCION)]))
    .all<{ id: number; name: string; owner_id: number | null; props: string }>();
  let creados = 0, sinProductos = 0, cortado = false;
  for (const r of results) {
    const props = JSON.parse(r.props) as Record<string, unknown>;
    // Los productos del pedido, de Finnegans (si todavía no se leyeron).
    try { await orderProducts(env, r.id, props, budget ? { budget } : {}); } catch (e) {
      if (e instanceof OutOfBudget) { cortado = true; break; }
      console.error('produccion hub: productos', r.id, (e as Error).message);
    }
    // El nombre del artículo: el de la ficha o, en un SKU genérico, lo que escribió la vendedora en el renglón (genericos.ts).
    const renglones = (await db.prepare(`SELECT li.id, li.code, li.quantity, ${NOMBRE_RENGLON_SQL()} AS nombre
        FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id = ? AND ${TIPO_SQL()} = 'producto' ORDER BY li.position`)
      .bind(r.id).all<{ id: number; code: string | null; quantity: number | null; nombre: string }>()).results;
    if (!renglones.length) { sinProductos++; continue; }
    await armarPdv(db, r.id, props, renglones);
    creados++;
  }
  // El proveedor de cada artículo, por su SKU.
  if (creados) await completarProveedoresHub(db).catch((e) => console.error('produccion hub: proveedores', (e as Error).message));
  // Los PDV nuevos quedan asignados a la responsable de Producción de su unidad (produccionAsignar.ts).
  if (creados) await asignarAlListo(env).catch((e) => console.error('produccion hub: asignar', (e as Error).message));
  return { creados, sin_productos: sinProductos, revisados: results.length, quedan: cortado || results.length === limite };
}

type Renglon = { id: number; code: string | null; quantity: number | null; nombre: string };

// Lo que comparten el PDV y sus artículos (los mismos campos que traían las tareas de ClickUp, produccion.ts CAMPOS: N° PDV,
// unidad, cliente, vendedor) y cómo arrancan.
async function datosDelPedido(db: D1Database, props: Record<string, unknown>) {
  const npdv = String(props.pdv_finnegans ?? '').match(/(\d+)/)?.[1] ?? '';
  const unidad = String(props.unidad_de_negocio ?? '').toUpperCase();
  const estado = props.hs_pipeline_stage === ORDER_READY ? 'pdv' : 'ingreso de pedido';
  const vence = typeof props.fecha_de_entrega === 'string' && /^\d{4}-\d{2}-\d{2}/.test(props.fecha_de_entrega) ? msDe(props.fecha_de_entrega.slice(0, 10)) : undefined;
  const cliente = String(props.cliente_clickup ?? '').trim() || null;
  const vendedor = props.owner_id != null ? (await db.prepare('SELECT name FROM users WHERE id = ?').bind(props.owner_id).first<{ name: string }>())?.name ?? null : null;
  const comunes = [
    { id: CAMPOS.npdv.id, value: `PDV - ${npdv}` }, { id: CAMPOS.unidad.id, value: unidad },
    ...(cliente ? [{ id: CAMPOS.cliente.id, value: cliente }] : []), ...(vendedor ? [{ id: CAMPOS.vendedor.id, value: vendedor }] : []),
  ];
  return { npdv, estado, vence, cliente, comunes };
}
// Un artículo por renglón, colgado del PDV.
function articulosDeRenglones(pdvTask: string, renglones: Renglon[], d: Awaited<ReturnType<typeof datosDelPedido>>, asignados: number[] = []) {
  return renglones.map((li) => ({ li, t: tareaDelHub({
    name: li.nombre, parent: pdvTask, status: d.estado, due_date: d.vence, assignees: asignados,
    description: `Producto: ${li.nombre}\nCódigo: ${li.code ?? ''}\nCantidad: ${li.quantity ?? ''}`,
    custom_fields: [...d.comunes, ...(li.quantity != null ? [{ id: CAMPOS.cantidad.id, value: li.quantity }] : [])],
  }) }));
}

async function armarPdv(db: D1Database, recordId: number, props: Record<string, unknown>, renglones: Renglon[]) {
  const d = await datosDelPedido(db, props);
  const pdv = tareaDelHub({ name: `PDV ${d.npdv}${d.cliente ? ` - ${d.cliente}` : ''}`, status: d.estado, due_date: d.vence, custom_fields: d.comunes });
  const arts = articulosDeRenglones(pdv.id, renglones, d);
  await guardarTareas(db, [pdv, ...arts.map((a) => ({ ...a.t, top_level_parent: pdv.id }))]);
  await enlazarPedido(db, pdv.id, recordId);
  // Cada renglón del pedido con su artículo (como con las subtareas de ClickUp): estado, notas, OC y fotos.
  await db.batch(arts.map((a) => db.prepare('UPDATE line_items SET clickup_task = ?, status = ? WHERE id = ?').bind(a.t.id, d.estado, a.li.id)));
  return pdv.id;
}

// Productos que se sumaron al pedido de Finnegans después de armado el PDV (cambiosFinnegans.ts): un artículo nuevo por
// cada renglón, en el PDV que ya está, atado a su renglón. Arrancan como los del PDV recién armado, con quien tiene el PDV.
export async function sumarArticulos(db: D1Database, pdvTask: string, recordId: number, props: Record<string, unknown>, renglones: Renglon[], asignados: number[] = []) {
  if (!renglones.length) return [];
  const d = await datosDelPedido(db, props);
  const arts = articulosDeRenglones(pdvTask, renglones, d, asignados);
  await guardarTareas(db, arts.map((a) => ({ ...a.t, top_level_parent: pdvTask })));
  await enlazarPedido(db, pdvTask, recordId);
  await db.batch(arts.map((a) => db.prepare('UPDATE line_items SET clickup_task = ?, status = ? WHERE id = ?').bind(a.t.id, d.estado, a.li.id)));
  await completarProveedoresHub(db).catch((e) => console.error('produccion hub: proveedores', (e as Error).message));
  return arts.map((a) => ({ task_id: a.t.id, nombre: a.li.nombre }));
}

// ---------- Recordatorio por fecha límite ----------

// Lo que hacía la automatización «Recordatorio por fecha límite» de ClickUp: una vez por día hábil (desde las 9 de Buenos
// Aires), a quienes tienen asignado el PDV o algún artículo abierto, los PDV que vencen el próximo día y todavía no están
// listos para entregar. Solo con la réplica a ClickUp apagada (prendida, lo sigue haciendo ClickUp).
export async function recordatoriosProduccion(env: Env, ahora = new Date()) {
  const db = env.DB;
  if ((await produccionConfig(db)).replica_clickup) return { skipped: 'Réplica a ClickUp prendida.' };
  const local = new Date(ahora.getTime() - 3 * 3600_000);
  const hoy = local.toISOString().slice(0, 10);
  const dia = local.getUTCDay();
  if (dia === 0 || dia === 6 || local.getUTCHours() < 9) return { skipped: 'Fuera de horario.' };
  const hecho = await db.prepare("SELECT value FROM settings WHERE key = 'produccion_recordatorio'").first<{ value: string }>();
  if (hecho?.value === hoy) return { skipped: 'Ya salió hoy.' };
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('produccion_recordatorio', ?)").bind(hoy).run();
  // El próximo día hábil (el viernes avisa lo del lunes).
  const prox = new Date(Date.parse(`${hoy}T12:00:00Z`) + (dia === 5 ? 3 : 1) * 86_400_000).toISOString().slice(0, 10);
  const pdvs = (await db.prepare(`SELECT p.task_id, p.record_id, p.asignados FROM produccion p
      LEFT JOIN records r ON r.id = p.record_id AND r.archived = 0
      WHERE p.es_pdv = 1 AND p.record_id IS NOT NULL AND p.estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado', 'listo para entergar', 'listo para entregar')
        AND COALESCE(json_extract(r.props, '$.fecha_de_entrega'), p.vence) = ?`).bind(prox)
    .all<{ task_id: string; record_id: number; asignados: string }>()).results;
  let n = 0;
  for (const p of pdvs) {
    const arts = (await db.prepare(`SELECT estado, asignados FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND kit_task IS NULL
        AND estado NOT IN ('anulado', 'anulada', 'cancelado')`).bind(p.task_id).all<{ estado: string; asignados: string }>()).results;
    const listos = arts.filter((a) => /^listo para ent|^entregados$/.test(a.estado)).length;
    if (arts.length && listos === arts.length) continue;
    const cu = new Set<number>();
    for (const x of [p.asignados, ...arts.filter((a) => !/^listo para ent|^entregados$/.test(a.estado)).map((a) => a.asignados)]) {
      try { for (const id of JSON.parse(x ?? '[]') as number[]) cu.add(Number(id)); } catch { /* sin asignados */ }
    }
    if (!cu.size) continue;
    const users = (await db.prepare(`SELECT DISTINCT cp.user_id FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.active = 1 AND u.deleted_at IS NULL
        WHERE cp.clickup_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...cu])).all<{ user_id: number }>()).results;
    const detalle = `Vence el ${prox.split('-').reverse().slice(0, 2).join('/')} · ${listos} de ${arts.length} artículos listos.`;
    if (users.length) await db.batch(users.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle) VALUES (?, 'pdv_vence', ?, NULL, ?)").bind(u.user_id, p.record_id, detalle)));
    n += users.length;
  }
  return { pdvs: pdvs.length, avisos: n };
}

// ---------- Borrador de mail al impresor ----------

// Lo que hacía el bot de ClickUp para Ceci y Sole: el mail al impresor con lo que tiene que imprimir de un PDV. Desde el
// artículo, junta los artículos abiertos del mismo PDV que van a ese impresor, con su cantidad, talle, boceto aprobado y
// fechas, y devuelve el mail armado y el link que abre Gmail con el mail listo para revisar y mandar (desde la casilla de
// quien lo abre: el Hub no manda nada). Producción y administradores.
export async function borradorImpresor(db: D1Database, user: User, artTask: string) {
  if (!puedeEditarProduccion(user)) throw new HttpError(403, 'El mail al impresor lo arman las usuarias con perfil Producción y los administradores.');
  const art = await db.prepare('SELECT * FROM produccion WHERE task_id = ? AND es_pdv = 0').bind(artTask).first<FilaDb>();
  if (!art) throw new HttpError(404, 'No está ese artículo.');
  if (!art.impresor) throw new HttpError(400, 'Ese artículo todavía no tiene impresor.');
  const pdv = await db.prepare('SELECT * FROM produccion WHERE task_id = ?').bind(art.pdv_task).first<FilaDb>();
  // Para quién: el «Mail para Producción» de la empresa del impresor y, si no tiene, su contacto o su mail (produccion.ts).
  const imp = await db.prepare(`SELECT o.nombre, o.company_id, CASE WHEN e.id IS NULL THEN NULL ELSE ${mailDeEmpresaSql('e')} END AS email
    FROM produccion_opciones o LEFT JOIN records e ON e.id = o.company_id AND e.archived = 0 WHERE o.campo = 'impresor' AND o.option_id = ?`).bind(art.impresor).first<{ nombre: string; company_id: number | null; email: string | null }>();
  // Un subartículo (pieza de un kit) tiene su propio mail (Rodrigo 17/12/2026: «lo dividen justamente para manejarlos por
  // separado»): solo él. Desde un artículo, los del PDV que van a ese impresor, sin los subartículos (cada uno tiene el suyo).
  const kit = art.kit_task ? await db.prepare('SELECT nombre FROM produccion WHERE task_id = ?').bind(art.kit_task).first<{ nombre: string }>() : null;
  const arts = kit ? [art] : (await db.prepare(`SELECT * FROM produccion WHERE pdv_task = ? AND es_pdv = 0 AND impresor = ? AND estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')
      AND (kit_task IS NULL OR kit_task NOT IN (SELECT task_id FROM produccion WHERE pdv_task = ?1)) ORDER BY orden`).bind(art.pdv_task, art.impresor).all<FilaDb>()).results;
  const recordId = art.record_id ?? pdv?.record_id ?? null;
  const bocetos = recordId ? (await db.prepare(`SELECT producto, producto_nombre, nombre, drive_link, drive_id FROM bocetos WHERE record_id = ? AND estado = 'aprobado' ORDER BY version DESC`)
    .bind(recordId).all<{ producto: string | null; producto_nombre: string | null; nombre: string; drive_link: string | null; drive_id: string }>()).results : [];
  const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const dia = (d: string | null) => (d ? d.split('-').reverse().slice(0, 2).join('/') : '');
  const lineas = arts.map((a) => {
    const b = bocetos.find((x) => (a.codigo && x.producto === a.codigo) || (x.producto_nombre && norm(a.nombre).startsWith(norm(x.producto_nombre))));
    const link = b ? b.drive_link ?? `https://drive.google.com/file/d/${b.drive_id}/view` : null;
    return `- ${a.nombre}${kit ? ` (del kit ${kit.nombre})` : ''}${a.talle ? ` (talle ${a.talle})` : ''}: ${a.cantidad ?? '?'} u.${link ? `\n  Boceto: ${link}` : ''}`;
  });
  const egreso = arts.map((a) => a.egreso_impresor).filter(Boolean).sort()[0] ?? null;
  const retiro = arts.map((a) => a.retiro_impresor).filter(Boolean).sort()[0] ?? null;
  const subject = `PDV ${pdv?.npdv ?? ''}${pdv?.cliente ? ` · ${pdv.cliente}` : ''}${kit ? ` · ${art.nombre}` : ''} · para imprimir`;
  const body = [`Hola${imp?.nombre ? ` ${imp.nombre}` : ''}, ¿cómo estás?`, '', `Te paso lo del PDV ${pdv?.npdv ?? ''} para imprimir:`, '', ...lineas, '',
    egreso ? `Les llega el ${dia(egreso)}.` : '', retiro ? `Lo pasamos a retirar el ${dia(retiro)}.` : '', 'Cualquier duda, avisame.', '', 'Gracias,', user.name]
    .filter((l, i, xs) => l !== '' || xs[i - 1] !== '').join('\n');
  const q = new URLSearchParams({ view: 'cm', fs: '1', su: subject, body, ...(imp?.email ? { to: imp.email } : {}) });
  return { impresor: imp?.nombre ?? null, para: imp?.email ?? null, asunto: subject, cuerpo: body, articulos: arts.length, gmail_url: `https://mail.google.com/mail/?${q}` };
}
