import type { Ctx, Env, User } from './env';
import { conPerfilSql } from './alcance';
import { API, finnegansToken, pedidoIds } from './finnegans';
import { Budget, OutOfBudget } from './budget';
import { ORDER_ANULADO, ORDER_ENTREGADO, updateRecord } from './records';
import { lista, replicaClickup } from './produccion';
import { procesarSalidaClickup } from './clickup';
import { montosDesdePedidos } from './montos';
import { ocsDePedidos } from './ordenescompra';
import { clavePedido } from './totales';
import { anotarFalta, confirmarEliminados, enEspera, estabaEnFinnegans, olvidarFalta, recargasTardias, vistosFaltar } from './eliminadosFin';

// Pedidos que se anulan en Finnegans (pedido de Rodrigo del 21/12/2026: «si se anula un pedido en Finnegans debería anularse en
// el Hub casi inmediatamente»). El aviso de Finnegans ya anulaba el pedido en el momento, pero solo el pedido: su PDV y sus
// artículos seguían vivos en Producción, y el primer cambio de estado de un artículo lo volvía a poner «En producción».
//
// - Se anula entero: el pedido, su PDV y sus artículos no entregados, como cuando lo anula un administrador a mano (la misma
//   cola, clickup_salida), y así se puede desanular igual: un administrador cambia la etapa y todo vuelve a como estaba.
// - Producción no lo revive: con el pedido anulado (por Finnegans o por administración) no se cambia el estado de sus artículos.
// - Avisa (`pdv_anulado_fin`) al comercial, a quien lo tiene en Producción (si nadie, a todo el perfil) y, si tenía entrega, a
//   Logística; con la OC, para frenar al proveedor.
// - Control de respaldo, por si el aviso de Finnegans no llega: revisarAnulados.
// - Los que se eliminan (Finnegans los borra y contesta 404) los encuentra el mismo control: eliminadosFin.ts.

// Los anulados no están en los informes de Finnegans (no salen con estado «Anulada»: directamente no salen). El documento
// sigue estando, con su número y sin renglones ni conceptos (verificado el 21/12/2026 con anulados y activos). Que no conteste,
// dé error o 404 no dice nada: tiene que volver el documento, con su número, y con las dos listas presentes y vacías.
export function documentoVacio(d: unknown): boolean {
  const x = d as { IdentificacionExterna?: unknown; Items?: unknown; Conceptos?: unknown } | null;
  return !!x && typeof x === 'object' && !!x.IdentificacionExterna && Array.isArray(x.Items) && !x.Items.length && Array.isArray(x.Conceptos) && !x.Conceptos.length;
}

// `null`: Finnegans dijo que no existe (404). `undefined`: no contestó bien, no se sabe nada.
async function leerDocumento(env: Env, token: string, path: string, b: Budget) {
  b.take();
  const res = await fetch(`${API(env)}/${path}?ACCESS_TOKEN=${encodeURIComponent(token)}`);
  if (res.status === 404) return null;
  if (!res.ok) return undefined;
  try { return await res.json() as Record<string, unknown>; } catch { return undefined; }
}

// El pedido está anulado como pedido (por Finnegans o por un administrador), no porque Producción anuló todos sus artículos.
// Se pregunta solo con la etapa ya en «Anulado».
export async function anuladoComoPedido(db: D1Database, recordId: number) {
  const r = await db.prepare(`SELECT (SELECT source FROM changes WHERE record_id = ?1 AND prop = 'hs_pipeline_stage' ORDER BY id DESC LIMIT 1) AS origen,
      (SELECT action FROM clickup_salida WHERE record_id = ?1 AND action IN ('anular', 'desanular') ORDER BY id DESC LIMIT 1) AS accion`)
    .bind(recordId).first<{ origen: string | null; accion: string | null }>();
  return r?.origen === 'finnegans' || r?.accion === 'anular';
}

// `por`: si en Finnegans lo anularon o lo eliminaron (eliminadosFin.ts), para el historial y el aviso.
export async function anularPedidos(env: Env, ids: number[], por: 'anulado' | 'eliminado' = 'anulado') {
  const db = env.DB;
  const sys = await db.prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY (email = ?) DESC, id LIMIT 1").bind(env.ADMIN_EMAIL ?? '').first<User>();
  const ctx: Ctx = { user: sys!, source: 'finnegans', sourceDetail: `Pedido ${por} en Finnegans` };
  const sinReplica = !(await replicaClickup(db));
  let conPdv = 0;
  for (const id of ids) {
    // El aviso se arma antes: dice cómo estaba.
    const aviso = await prepararAviso(db, id).catch((e) => { console.error('anulados: aviso', id, (e as Error).message); return null; });
    // Primero a la cola: mientras está por salir, nadie le cambia la etapa (clickup.ts, anulacionPorSalir). Con la réplica a
    // ClickUp prendida, el PDV lo anula ClickUp por su lado.
    if (sinReplica && await db.prepare('SELECT 1 FROM produccion WHERE record_id = ? AND es_pdv = 1 LIMIT 1').bind(id).first()) {
      await db.prepare("INSERT INTO clickup_salida (record_id, action, user_id) VALUES (?, 'anular', NULL)").bind(id).run();
      conPdv++;
    }
    await updateRecord(db, ctx, 'order', id, { hs_pipeline_stage: ORDER_ANULADO }, { system: true, strict: false });
    if (aviso) await avisar(db, id, por === 'eliminado' ? { ...aviso, detalle: `Lo eliminaron en Finnegans · ${aviso.detalle}`.slice(0, 300) } : aviso);
  }
  // El monto de su negocio se vuelve a sumar sin este pedido (montos.ts).
  await montosDesdePedidos(db, ids, ctx);
  // Los artículos, ya; si algo falla, sigue en la corrida de cada 10 minutos.
  if (conPdv) await procesarSalidaClickup(env).catch((e) => console.error('anulados: producción', (e as Error).message));
}

const diaCorto = (d: unknown) => { const m = String(d ?? '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${Number(m[2])}/${Number(m[1])}` : null; };

export async function prepararAviso(db: D1Database, id: number) {
  const rec = await db.prepare("SELECT props, owner_id FROM records WHERE id = ? AND object_type = 'order'").bind(id).first<{ props: string; owner_id: number | null }>();
  if (!rec) return null;
  const props = JSON.parse(rec.props) as Record<string, unknown>;
  const filas = (await db.prepare(`SELECT es_pdv, estado, asignados FROM produccion WHERE pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?1)
      OR (es_pdv = 1 AND record_id = ?1)`).bind(id).all<{ es_pdv: number; estado: string; asignados: string | null }>()).results;
  const entregado = props.hs_pipeline_stage === ORDER_ENTREGADO;
  const entrega = entregado ? null : diaCorto(props.fecha_entrega_real ?? props.fecha_de_entrega);
  const estados = [...new Set(filas.filter((f) => !f.es_pdv && f.estado !== 'anulado').map((f) => f.estado))];
  const ocs = [...new Set(((await ocsDePedidos(db, [id])).get(id) ?? []).map((o) => o.numero))];
  const detalle = [
    entregado ? 'Ya figuraba entregado' : null,
    estados.length ? `Sus productos estaban en: ${estados.join(', ')}` : null,
    ocs.length ? `Tenía ${ocs.join(', ')}: avisale al proveedor si hay que frenarla` : null,
    entrega ? `Se entregaba el ${entrega}` : null,
  ].filter(Boolean).join(' · ').slice(0, 300) || 'Todavía no había arrancado';

  const ids = async (sql: string, ...v: unknown[]) => (await db.prepare(sql).bind(...v).all<{ id: number }>()).results.map((u) => u.id);
  const perfil = (p: 'produccion' | 'logistica') => ids(`SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' AND ${conPerfilSql(p)}`);
  const para: number[] = [];
  if (filas.length) {
    const cu = [...new Set(filas.flatMap((f) => lista(f.asignados).map(Number)))];
    const suyos = cu.length ? await ids(`SELECT DISTINCT u.id FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.active = 1 AND u.deleted_at IS NULL
      WHERE cp.clickup_id IN (SELECT value FROM json_each(?))`, JSON.stringify(cu)) : [];
    para.push(...(suyos.length ? suyos : await perfil('produccion')));
    if (entrega) para.push(...await perfil('logistica'));
  }
  if (rec.owner_id != null) para.push(...await ids('SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', rec.owner_id));
  return { detalle, para: [...new Set(para)] };
}

export async function avisar(db: D1Database, id: number, a: { detalle: string; para: number[] }, kind: 'pdv_anulado_fin' | 'pdv_recarga_fin' = 'pdv_anulado_fin') {
  if (!a.para.length) return;
  await db.batch(a.para.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, detalle) VALUES (?, ?, ?, ?)").bind(u, kind, id, a.detalle)));
}

// ---------- Control de respaldo ----------

// Lo que ya se consultó y no estaba anulado no se vuelve a consultar en un día (Finnegans cobra por consulta).
async function leerRevisados(db: D1Database, clave: string) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(clave).first<{ value: string }>();
  let v: Record<string, string> = {};
  try { v = r ? JSON.parse(r.value) as Record<string, string> : {}; } catch { /* vacío */ }
  const ayer = new Date(Date.now() - 24 * 3600_000).toISOString();
  return Object.fromEntries(Object.entries(v).filter(([, at]) => at > ayer));
}
const guardarRevisados = (db: D1Database, clave: string, v: Record<string, string>) =>
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(clave, JSON.stringify(v)).run();

const POR_CORRIDA = 8;
// Si de golpe faltan muchos, es que el informe vino cortado: no se toca nada.
const DEMASIADOS = 40;

// El administrador que lo desanuló en el Hub manda: el control no lo vuelve a anular.
// Función y no constante: records.ts y este módulo se importan en círculo (al cargar, ORDER_ANULADO todavía no existe).
const desanuladoPorAdminSql = () => `EXISTS (SELECT 1 FROM changes c JOIN users u ON u.id = c.user_id WHERE c.record_id = r.id AND c.prop = 'hs_pipeline_stage'
  AND c.old_value = '${ORDER_ANULADO}' AND c.source IN ('crm', 'mcp', 'api') AND u.role = 'admin')`;
export const desanuladoPorAdmin = async (db: D1Database, id: number) => !!(await db.prepare(`SELECT 1 FROM records r WHERE r.id = ? AND ${desanuladoPorAdminSql()}`).bind(id).first());

// `vivos`: los pedidos que trae el informe de Finnegans de ese rango («PEDVTASTP - 31277»). Los del Hub sin entregar, de esas
// fechas, que no están en el informe se consultan uno por uno. Se anulan los que Finnegans devuelve vacíos y, con más controles,
// los que ya no existen (eliminadosFin.ts).
export async function revisarAnulados(env: Env, vivos: string[], desde: string, hasta: string, budget?: Budget) {
  const db = env.DB;
  const out = { faltan: 0, consultados: 0, anulados: 0, eliminados: 0, recargas: 0, dudosos: 0 };
  const estan = new Set(vivos.map((v) => clavePedido(v)));
  if (!estan.size || !/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return out;
  out.recargas = await recargasTardias(db);
  const { results } = await db.prepare(`SELECT r.id, json_extract(r.props, '$.pedido_finnegans') AS pedido FROM records r
    WHERE r.object_type = 'order' AND r.archived = 0 AND json_extract(r.props, '$.pedido_finnegans') LIKE 'PEDVTA%'
      AND substr(json_extract(r.props, '$.fecha_pedido'), 1, 10) BETWEEN ?1 AND ?2
      AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') NOT IN (?3, ?4) AND NOT ${desanuladoPorAdminSql()}
    ORDER BY r.id DESC`).bind(desde, hasta, ORDER_ANULADO, ORDER_ENTREGADO).all<{ id: number; pedido: string }>();
  const faltan = results.filter((r) => { const k = clavePedido(r.pedido); return k && /^PEDVTA(STP|FP|NE) - /.test(k) && !estan.has(k); });
  out.faltan = faltan.length;
  if (!faltan.length || faltan.length > DEMASIADOS) return out;
  const revisados = await leerRevisados(db, 'anulados_fin_revisados');
  const vistos = await vistosFaltar(db, faltan.map((r) => r.id));
  // Primero los que ya faltaron una vez: su segunda lectura no espera un día.
  const pendientes = faltan.filter((r) => (vistos.has(r.id) ? !enEspera(vistos.get(r.id)) : !revisados[r.id]))
    .sort((x, y) => Number(vistos.has(y.id)) - Number(vistos.has(x.id))).slice(0, POR_CORRIDA);
  if (!pendientes.length) return out;
  const b = budget ?? Budget.of(env);
  const anulados: number[] = [];
  const noExisten: number[] = [];
  try {
    const token = await finnegansToken(env, b);
    if (!token) return out;
    for (const r of pendientes) {
      let d = await leerDocumento(env, token, `pedidoVenta/${encodeURIComponent(pedidoIds(r.pedido)[0])}`, b);
      // «No existe» vale solo si lo dice con las dos formas del número (con y sin ceros).
      for (const ie of pedidoIds(r.pedido).slice(1)) if (d === null) d = await leerDocumento(env, token, `pedidoVenta/${encodeURIComponent(ie)}`, b);
      out.consultados++;
      if (documentoVacio(d) && clavePedido(`${r.pedido.split(' - ')[0]} - ${d!.NumeroInterno}`) === clavePedido(r.pedido)) anulados.push(r.id);
      else if (d === null && await estabaEnFinnegans(db, r.id)) {
        await anotarFalta(db, r.id);
        if (vistos.has(r.id)) noExisten.push(r.id);
        continue;
      } else revisados[r.id] = new Date().toISOString();
      // Contestó: si alguna vez faltó, fue una falla de Finnegans.
      if (d && vistos.has(r.id)) await olvidarFalta(db, r.id);
    }
  } catch (e) { if (!(e instanceof OutOfBudget)) console.error('anulados: control', (e as Error).message); }
  await guardarRevisados(db, 'anulados_fin_revisados', revisados);
  if (anulados.length) await anularPedidos(env, anulados);
  out.anulados = anulados.length;
  if (noExisten.length) {
    const e = await confirmarEliminados(env, noExisten, estan as Set<string>);
    out.eliminados = e.eliminados; out.recargas += e.recargas; out.dudosos = e.dudosos;
  }
  return out;
}

// Las OC anuladas tampoco están en el informe: las que el Hub tiene de ese rango y no vinieron se consultan (pocas por
// corrida) y, si vuelven vacías, dejan de mostrarse en el pedido.
export async function sacarOcAnuladas(env: Env, token: string, estan: Set<string>, desde: string, b: Budget) {
  if (!estan.size) return 0;
  const db = env.DB;
  const faltan = (await db.prepare('SELECT DISTINCT ie FROM ordenes_compra WHERE fecha >= ?').bind(desde).all<{ ie: string }>()).results.map((r) => r.ie).filter((ie) => !estan.has(ie));
  if (!faltan.length || faltan.length > DEMASIADOS) return 0;
  const revisadas = await leerRevisados(db, 'oc_anuladas_revisadas');
  const sacar: string[] = [];
  for (const ie of faltan.filter((x) => !revisadas[x]).slice(0, 4)) {
    if (b.left() < 3) break;
    const d = await leerDocumento(env, token, `ordenCompra/${encodeURIComponent(ie)}`, b);
    if (documentoVacio(d)) sacar.push(ie); else revisadas[ie] = new Date().toISOString();
  }
  await guardarRevisados(db, 'oc_anuladas_revisadas', revisadas);
  if (sacar.length) await db.prepare('DELETE FROM ordenes_compra WHERE ie IN (SELECT value FROM json_each(?))').bind(JSON.stringify(sacar)).run();
  return sacar.length;
}
