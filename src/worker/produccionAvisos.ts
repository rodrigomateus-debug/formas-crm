import type { Env } from './env';
import { now } from './env';
import { conPerfilSql } from './alcance';
import { ORDER_READY } from './records';

// Aviso a Producción de los pedidos nuevos (pedido de Rodrigo del 16/12/2026). Producción toma los pedidos cuando el
// comercial los pasa a «Listo para producción», y hasta ahora nadie se enteraba: no había aviso.
// - `pdv_nuevo`: el PDV de un pedido que llegó a «Listo para producción» y que Producción todavía no avanzó (ningún producto
//   salió de «pdv» o «ingreso de pedido»; el mismo criterio que «Listos para avanzar» en la pantalla, esParaAvanzar de produccion.ts). A todas
//   las personas con perfil Producción, en la campanita y, a quien tiene «Avisos por mail», por mail. Una sola vez por
//   pedido. Sale enseguida cuando el comercial lo pasa de etapa (api.ts) y, para los que nacen ya listos o se arman
//   después, en la corrida de cada 10 minutos.
// - `pdv_sin_avanzar`: el recordatorio. Una vez por día hábil (desde las 9 de Buenos Aires), los que siguen sin avanzar
//   desde antes de hoy. Una sola vez por pedido.
// Lo que ya esperaba antes de que existiera el aviso no se avisa como nuevo (`produccion_aviso_nuevo_desde`); sí entra en
// el recordatorio.

const SIN_ARRANCAR = ['ingreso de pedido', 'pdv'];
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const dia = (d: string) => `${DIAS[new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

interface ParaAvanzar { record_id: number; npdv: string | null; cliente: string | null; comercial: string | null; pactada: string | null; productos: number; listo_desde: string }

// Los PDV listos para avanzar (de un pedido o de todos), con desde cuándo esperan.
export async function pdvsParaAvanzar(db: D1Database, recordId?: number): Promise<ParaAvanzar[]> {
  const { results } = await db.prepare(`SELECT p.record_id, p.npdv, COALESCE(NULLIF(p.cliente, ''), NULLIF(json_extract(r.props, '$.cliente_clickup'), '')) AS cliente, u.name AS comercial,
      json_extract(r.props, '$.fecha_de_entrega') AS pactada,
      (SELECT COUNT(*) FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.kit_task IS NULL AND a.estado NOT IN (SELECT value FROM json_each(?3))) AS productos,
      COALESCE((SELECT MAX(c.changed_at) FROM changes c WHERE c.record_id = r.id AND c.prop = 'hs_pipeline_stage' AND c.new_value = ?1), r.created_at) AS listo_desde
    FROM produccion p JOIN records r ON r.id = p.record_id AND r.archived = 0 AND r.object_type = 'order' LEFT JOIN users u ON u.id = r.owner_id
    WHERE p.es_pdv = 1 AND json_extract(r.props, '$.hs_pipeline_stage') = ?1 AND (?4 IS NULL OR p.record_id = ?4)
      AND EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0 AND a.estado IN (SELECT value FROM json_each(?2)))
      AND NOT EXISTS (SELECT 1 FROM produccion a WHERE a.pdv_task = p.task_id AND a.es_pdv = 0
        AND a.estado NOT IN (SELECT value FROM json_each(?2)) AND a.estado NOT IN (SELECT value FROM json_each(?3)))
    ORDER BY listo_desde`).bind(ORDER_READY, JSON.stringify(SIN_ARRANCAR), JSON.stringify(ANULADOS), recordId ?? null).all<ParaAvanzar>();
  // Un pedido con dos PDV avisa una vez.
  const vistos = new Set<number>();
  return results.filter((r) => (vistos.has(r.record_id) ? false : (vistos.add(r.record_id), true)));
}

const detalleDe = (p: ParaAvanzar) => [p.npdv ? `PDV ${p.npdv}` : null, p.cliente, p.comercial ? `de ${p.comercial}` : null,
  p.pactada ? `entrega pactada ${dia(p.pactada)}` : null, p.productos ? `${p.productos} ${p.productos === 1 ? 'producto' : 'productos'}` : null].filter(Boolean).join(' · ');

async function gente(db: D1Database) {
  return (await db.prepare(`SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' AND ${conPerfilSql('produccion')}`).all<{ id: number }>()).results.map((u) => u.id);
}

// Una vez por pedido y tipo: a quien todavía no se le avisó.
async function anotar(db: D1Database, kind: 'pdv_nuevo' | 'pdv_sin_avanzar', pdvs: ParaAvanzar[], para: number[], texto: (p: ParaAvanzar) => string) {
  if (!pdvs.length || !para.length) return 0;
  const stmts = pdvs.flatMap((p) => para.map((u) => db.prepare(`INSERT INTO avisos (user_id, kind, record_id, detalle)
    SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM avisos WHERE user_id = ?1 AND kind = ?2 AND record_id = ?3)`).bind(u, kind, p.record_id, texto(p).slice(0, 300))));
  const res = await db.batch(stmts);
  return res.reduce((t, x) => t + (x.meta.changes ?? 0), 0);
}

// El aviso de los nuevos: de un pedido (recién pasado a «Listo para producción») o de todos los que falten.
export async function avisarPedidosNuevos(env: Env, opts: { recordId?: number } = {}) {
  const db = env.DB;
  let desde = (await db.prepare("SELECT value FROM settings WHERE key = 'produccion_aviso_nuevo_desde'").first<{ value: string }>())?.value;
  if (!desde) {
    desde = now();
    await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('produccion_aviso_nuevo_desde', ?)").bind(desde).run();
  }
  const nuevos = (await pdvsParaAvanzar(db, opts.recordId)).filter((p) => p.listo_desde >= desde!);
  const avisos = await anotar(db, 'pdv_nuevo', nuevos, await gente(db), detalleDe);
  return { pedidos: nuevos.length, avisos };
}

// El recordatorio de cada día hábil: los que siguen sin avanzar desde antes de hoy. `force`: ya, sin mirar la hora ni si ya salió.
export async function recordarSinAvanzar(env: Env, opts: { ahora?: Date; force?: boolean } = {}) {
  const db = env.DB;
  const local = new Date((opts.ahora ?? new Date()).getTime() - 3 * 3600_000);
  const hoy = local.toISOString().slice(0, 10);
  if (!opts.force) {
    const d = local.getUTCDay();
    if (d === 0 || d === 6 || local.getUTCHours() < 9) return { skipped: 'Fuera de horario.' };
    if ((await db.prepare("SELECT 1 FROM feriados WHERE fecha = ?").bind(hoy).first())) return { skipped: 'Feriado.' };
    const hecho = await db.prepare("SELECT value FROM settings WHERE key = 'produccion_sin_avanzar_recordatorio'").first<{ value: string }>();
    if (hecho?.value === hoy) return { skipped: 'Ya salió hoy.' };
    await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('produccion_sin_avanzar_recordatorio', ?)").bind(hoy).run();
  }
  // Antes de hoy a las 0 de Buenos Aires.
  const corte = new Date(Date.parse(`${hoy}T03:00:00Z`)).toISOString();
  const viejos = (await pdvsParaAvanzar(db)).filter((p) => p.listo_desde < corte);
  const avisos = await anotar(db, 'pdv_sin_avanzar', viejos, await gente(db),
    (p) => `Sigue sin avanzar desde el ${dia(p.listo_desde.slice(0, 10))} · ${detalleDe(p)}`);
  return { pedidos: viejos.length, avisos };
}
