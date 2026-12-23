import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { conPerfilSql } from './alcance';
import { ORDER_ANULADO, ORDER_ENTREGADO, ORDER_READY } from './records';
import { lista, produccionConfig, UNIDADES_PEC } from './produccion';
import { tareasServicio } from './servicios';

// Responsable de Producción automático (pedido de Rodrigo del 18/12/2026; desde el 21/12, apenas entra el PDV, en
// cualquier etapa): cuando el PDV de un pedido entra a Producción (o el pedido llega a «Listo para producción»), queda asignado solo a la persona de Producción de su unidad (el «Asignado» de la pantalla de
// Producción). Por defecto Formas Shop, NoEstres y Mercado Libre van a Cecilia y Corporate a Soledad; se cambia en
// Configuración → Integraciones → «Producción: responsable automático» (y con el conector, produccion_asignar_config).
// - Una sola vez por PDV (`produccion_auto_asignado`): si después lo reasignan o le sacan la asignación, no se vuelve a
//   pisar, ni aunque el pedido vuelva a una etapa anterior y otra vez a Listo.
// - Si el PDV ya tenía a alguien (se asignó a mano antes), no se toca.
// - El PDV y sus artículos abiertos sin nadie (sin los servicios, que no se producen), como cuando se reasigna el PDV en la
//   pantalla. Un artículo que ya tenía a alguien queda como estaba.
// - Sale enseguida cuando el Hub arma el PDV (crearPdvsDelHub, también «Traer pedidos nuevos»), cuando el pedido pasa a
//   Listo (api.ts) y, por las dudas, en la corrida de cada 10 minutos.
// - Lo que ya estaba abierto antes de que exista esto (`desde`) no se toca solo: se completa a mano
//   («Completar los que faltan», solo administradores).

const CLAVE = 'produccion_asignar';
const norm = (u: unknown) => String(u ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
export interface AsignarConfig { por_unidad: Record<string, number | null>; desde: string | null }

export async function asignarConfig(db: D1Database): Promise<AsignarConfig> {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CLAVE).first<{ value: string }>();
  let c: Partial<AsignarConfig> = {};
  try { c = r ? JSON.parse(r.value) : {}; } catch { /* rota: vacía */ }
  const por = c.por_unidad ?? {};
  return { por_unidad: Object.fromEntries(UNIDADES_PEC.map((u) => [u, por[u] != null ? Number(por[u]) : null])), desde: c.desde ?? null };
}

// Quiénes pueden ser responsables: usuarios activos con perfil Producción que tienen su persona de Producción
// (clickup_personas, la lista del «Asignado»). MAX: si además del suyo de ClickUp tuviera el que suma el Hub (negativo), vale el de ClickUp.
async function responsables(db: D1Database) {
  return (await db.prepare(`SELECT u.id, u.name, MAX(cp.clickup_id) AS clickup_id FROM users u JOIN clickup_personas cp ON cp.user_id = u.id
      WHERE u.active = 1 AND u.deleted_at IS NULL AND u.role != 'viewer' AND ${conPerfilSql('produccion', 'u')} GROUP BY u.id ORDER BY u.name`)
    .all<{ id: number; name: string; clickup_id: number }>()).results;
}

export async function guardarAsignarConfig(db: D1Database, cambio: { por_unidad?: Record<string, unknown> }) {
  const antes = await asignarConfig(db);
  const posibles = new Map((await responsables(db)).map((r) => [r.id, r]));
  const por = { ...antes.por_unidad };
  for (const [k, v] of Object.entries(cambio?.por_unidad ?? {})) {
    const unidad = UNIDADES_PEC.find((u) => norm(u) === norm(k));
    if (!unidad) throw new HttpError(400, `«${k}» no es una unidad de Producción (${UNIDADES_PEC.join(', ')}).`);
    if (v == null || v === '') { por[unidad] = null; continue; }
    const id = Number(v);
    if (!posibles.has(id)) throw new HttpError(400, 'El responsable tiene que ser una persona activa con perfil Producción (y estar en la lista del «Asignado» de Producción).');
    por[unidad] = id;
  }
  const out: AsignarConfig = { por_unidad: por, desde: antes.desde ?? now() };
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify(out)).run();
  return estadoAsignar(db);
}

// Los PDV abiertos (de pedidos en cualquier etapa, sin anulados ni entregados) que la asignación automática todavía no
// revisó. Desde el 21/12/2026 (Rodrigo: «como teníamos pactado») se asigna apenas el PDV entra a Producción, en
// «Ingreso de pedido», y no recién en Listo. `recordId`: uno solo. `anteriores`: también los de antes de `desde` (cuenta
// lo último entre el alta del pedido en el Hub y su paso a Listo).
async function candidatos(db: D1Database, desde: string, opts: { recordId?: number; anteriores?: boolean }) {
  const fuera = [ORDER_ANULADO, ORDER_ENTREGADO];
  return (await db.prepare(`SELECT * FROM (SELECT p.task_id, p.record_id, p.npdv, p.asignados,
        COALESCE(NULLIF(p.unidad, ''), upper(json_extract(r.props, '$.unidad_de_negocio'))) AS unidad,
        MAX(r.created_at, COALESCE((SELECT MAX(c.changed_at) FROM changes c WHERE c.record_id = r.id AND c.prop = 'hs_pipeline_stage' AND c.new_value = ?1), '')) AS listo_desde
      FROM produccion p JOIN records r ON r.id = p.record_id AND r.archived = 0 AND r.object_type = 'order'
      WHERE p.es_pdv = 1 AND (?3 IS NULL OR p.record_id = ?3)
        AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != '' AND json_extract(r.props, '$.hs_pipeline_stage') NOT IN (SELECT value FROM json_each(?2))
        AND p.estado NOT IN ('anulado', 'anulada', 'cancelado', 'entregados')
        AND NOT EXISTS (SELECT 1 FROM produccion_auto_asignado x WHERE x.pdv_task = p.task_id))
      WHERE ?4 = 1 OR listo_desde >= ?5 ORDER BY record_id LIMIT 300`).bind(ORDER_READY, JSON.stringify(fuera), opts.recordId ?? null, opts.anteriores ? 1 : 0, desde)
    .all<{ task_id: string; record_id: number; npdv: string | null; asignados: string; unidad: string | null; listo_desde: string }>()).results;
}

// La asignación: de un pedido (recién pasado a Listo) o de todos los que falten. `anteriores` (solo a mano): también los
// que ya estaban antes de que existiera esto.
export async function asignarAlListo(env: Env, opts: { recordId?: number; anteriores?: boolean; ctx?: Ctx } = {}) {
  const db = env.DB;
  if ((await produccionConfig(db)).replica_clickup) return { skipped: 'Réplica a ClickUp prendida: la asignación sale de ClickUp.' };
  const cfg = await asignarConfig(db);
  let desde = cfg.desde;
  if (!desde) {
    desde = now();
    await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(CLAVE, JSON.stringify({ ...cfg, desde })).run();
  }
  const pdvs = await candidatos(db, desde, opts);
  if (!pdvs.length) return { asignados: 0, ya_tenian: 0, sin_responsable: [] as string[] };
  const gente = new Map((await responsables(db)).map((r) => [r.id, r]));
  const porUnidad = new Map(Object.entries(cfg.por_unidad).map(([u, id]) => [norm(u), id != null ? gente.get(id) ?? null : null]));
  const servicios = await tareasServicio(db, pdvs.map((p) => p.record_id));
  const ts = now();
  const quien = opts.ctx ? opts.ctx.user.id : null;
  let asignados = 0, yaTenian = 0;
  const sinResponsable: string[] = [];
  for (const p of pdvs) {
    if (lista(p.asignados).length) {
      await db.prepare(`INSERT OR IGNORE INTO produccion_auto_asignado (pdv_task, record_id, user_id, clickup_id, resultado, at, por) VALUES (?, ?, NULL, NULL, 'ya_tenia', ?, ?)`)
        .bind(p.task_id, p.record_id, ts, quien).run();
      yaTenian++;
      continue;
    }
    const r = porUnidad.get(norm(p.unidad));
    // Sin responsable para la unidad (o el que estaba ya no es de Producción): queda para cuando se configure.
    if (!r) { sinResponsable.push(p.npdv ? `PDV ${p.npdv} (${p.unidad ?? 'sin unidad'})` : `pedido ${p.record_id}`); continue; }
    const arts = (await db.prepare(`SELECT task_id, asignados FROM produccion WHERE es_pdv = 0 AND pdv_task = ?
        AND estado NOT IN ('entregados', 'anulado', 'anulada', 'cancelado')`).bind(p.task_id).all<{ task_id: string; asignados: string }>()).results
      .filter((a) => !lista(a.asignados).length && !servicios.has(a.task_id));
    const valor = JSON.stringify([r.clickup_id]);
    await db.batch([
      // Solo si sigue sin nadie (alguien pudo asignarlo a mano mientras tanto).
      db.prepare(`UPDATE produccion SET asignados = ?, leido_at = ? WHERE task_id = ? AND COALESCE(asignados, '[]') = '[]'`).bind(valor, ts, p.task_id),
      ...arts.map((a) => db.prepare(`UPDATE produccion SET asignados = ?, leido_at = ? WHERE task_id = ? AND COALESCE(asignados, '[]') = '[]'`).bind(valor, ts, a.task_id)),
      db.prepare(`INSERT OR IGNORE INTO produccion_auto_asignado (pdv_task, record_id, user_id, clickup_id, resultado, at, por) VALUES (?, ?, ?, ?, 'asignado', ?, ?)`)
        .bind(p.task_id, p.record_id, r.id, r.clickup_id, ts, quien),
    ]);
    asignados++;
  }
  return { asignados, ya_tenian: yaTenian, sin_responsable: sinResponsable };
}

// Lo que muestra Configuración y el conector: la configuración, quiénes pueden ser responsables, los PDV que ya pasaron
// abiertos y siguen sin nadie (los de antes, para completar a mano) y las últimas asignaciones automáticas.
export async function estadoAsignar(db: D1Database) {
  const cfg = await asignarConfig(db);
  const gente = await responsables(db);
  const sinNadie = (await candidatos(db, cfg.desde ?? now(), { anteriores: true })).filter((p) => !lista(p.asignados).length)
    .map((p) => ({ record_id: p.record_id, npdv: p.npdv, unidad: p.unidad, listo_desde: p.listo_desde, anterior: !cfg.desde || p.listo_desde < cfg.desde }));
  const ultimas = (await db.prepare(`SELECT x.pdv_task, x.record_id, p.npdv, x.resultado, x.at, u.name AS responsable FROM produccion_auto_asignado x
      LEFT JOIN produccion p ON p.task_id = x.pdv_task LEFT JOIN users u ON u.id = x.user_id ORDER BY x.at DESC LIMIT 20`).all()).results;
  return { ...cfg, responsables: gente.map((g) => ({ id: g.id, name: g.name })), sin_asignar: sinNadie, ultimas };
}
