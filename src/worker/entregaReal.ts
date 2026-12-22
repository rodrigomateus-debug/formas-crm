import type { Ctx, Env, User } from './env';
import { updateRecord } from './records';
import { atiende } from './alcance';
import { TAREAS_SERVICIO_SQL } from './servicios';
import { compararItems, resumirCambio, textoResumen, type ItemCambio, type ItemsAntes } from './itemsEntrega';

// Fecha real de entrega del pedido (pedido de Rodrigo del 09/12/2026): cuando Logística pasa una entrega a otro día en el
// Cronograma (o Producción le cambia la «Entrega real» a un PDV o a un artículo), el pedido se actualiza solo:
// - la propiedad `fecha_entrega_real` del pedido («Fecha real de entrega») queda con el día nuevo, y por updateRecord el
//   cambio queda en el historial y en la actividad (conversación) del pedido: de qué día a qué día, quién y cuándo;
// - al comercial del pedido (su dueño y el de cada negocio vinculado, como avisarVendedoresPdv) y a su back office (quien
//   lo atiende, `atiende`) les llega una notificación en el Hub y un mail que dice bien claro de qué día a qué día pasó
//   (desde el 15/12/2026, a todos, aunque no tengan prendido «Avisos por mail»: avisos.ts, ENTREGAS_SIEMPRE).
// La «Fecha de entrega» pactada (`fecha_de_entrega`, la del pedido de venta de Finnegans) no se toca: es lo que se le
// prometió al cliente, y la diferencia entre las dos es lo que se le avisa («+4 d»).
//
// Qué día es la fecha real: el más lejano de lo que falta entregar del pedido. Cada artículo abierto (ni entregado ni
// anulado) con su fecha, o la de su PDV si no tiene propia (como el cronograma), y cada lugar de entrega con día propio
// que todavía no se hizo. Los servicios (envío, setup) no cuentan, como en la del PDV (entregaPdv.ts). Si ya se entregó todo, la fecha no se toca (queda la última).

const CERRADOS = ['entregados', 'anulado', 'anulada', 'cancelado'];
const diaMes = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
// «jueves 17/12»: con el día de la semana entero, así no hay dudas en el aviso.
export const diaLargo = (d: string) => `${DIAS[new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${diaMes(d)}`;
const conDia = diaLargo;

// `undefined`: no hay nada abierto (todo entregado o anulado, o el pedido no está en producción): no se cambia.
export async function fechaRealDe(db: D1Database, recordId: number): Promise<string | null | undefined> {
  const [arts, pdvs, lugares] = await db.batch([
    db.prepare(`SELECT a.estado, COALESCE(a.entrega_real, p.entrega_real) AS fecha FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task AND p.es_pdv = 1
      WHERE p.record_id = ?1 AND a.es_pdv = 0 AND a.task_id NOT IN ${TAREAS_SERVICIO_SQL('?1')}`).bind(recordId),
    db.prepare('SELECT estado, entrega_real AS fecha FROM produccion WHERE es_pdv = 1 AND record_id = ?').bind(recordId),
    db.prepare('SELECT fecha FROM entrega_direcciones WHERE record_id = ? AND fecha IS NOT NULL AND hecho_at IS NULL AND retira IS NULL').bind(recordId),
  ]);
  const a = arts.results as Array<{ estado: string; fecha: string | null }>;
  const p = pdvs.results as Array<{ estado: string; fecha: string | null }>;
  if (!p.length) return undefined;
  const abiertos = a.filter((x) => !CERRADOS.includes(x.estado));
  // Un PDV sin artículos cargados todavía: su propia fecha.
  const fechas = a.length ? abiertos.map((x) => x.fecha) : p.filter((x) => !CERRADOS.includes(x.estado)).map((x) => x.fecha);
  if (a.length && !abiertos.length) return undefined;
  if (!a.length && !fechas.length) return undefined;
  if (abiertos.length) fechas.push(...(lugares.results as Array<{ fecha: string }>).map((l) => l.fecha));
  return fechas.filter((x): x is string => !!x).map((x) => x.slice(0, 10)).sort().pop() ?? null;
}

// Los comerciales del pedido (el dueño y el de cada negocio vinculado) y quienes los atienden como back office.
export async function comercialesYBackoffice(db: D1Database, recordId: number): Promise<{ vendedores: number[]; todos: number[] }> {
  const { results } = await db.prepare(`SELECT DISTINCT u.id FROM users u WHERE u.active = 1 AND u.deleted_at IS NULL AND u.id IN (
      SELECT json_extract(r.props, '$.owner_id') FROM records r WHERE r.id = ?1
      UNION SELECT json_extract(d.props, '$.owner_id') FROM associations x JOIN records d ON d.id = x.to_id AND d.archived = 0 AND d.object_type = 'deal' WHERE x.from_id = ?1
      UNION SELECT json_extract(d.props, '$.owner_id') FROM associations x JOIN records d ON d.id = x.from_id AND d.archived = 0 AND d.object_type = 'deal' WHERE x.to_id = ?1)`)
    .bind(recordId).all<{ id: number }>();
  const vendedores = results.map((r) => Number(r.id));
  const todos = new Set(vendedores);
  if (vendedores.length) {
    const { results: bo } = await db.prepare("SELECT * FROM users WHERE active = 1 AND deleted_at IS NULL AND ve_usuarios IS NOT NULL AND ve_usuarios != '[]'").all<User>();
    for (const u of bo) if (atiende(u).some((v) => vendedores.includes(v))) todos.add(Number(u.id));
  }
  return { vendedores, todos: [...todos] };
}

export interface CambioEntrega { record_id: number; antes: string | null; despues: string | null; avisados: number }

// Vuelve a calcular la fecha real de esos pedidos; donde cambió, la guarda (historial y actividad, a nombre de `ctx`) y
// avisa. `por`: qué la cambió, para el texto del aviso («en el Cronograma», «en Producción»).
// `previos`: cómo estaba cada artículo antes del cambio (itemsAntesDe), para decir cuál se movió y cómo quedaron los demás.
// `avisar: false`: quien lo llama ya avisa por su lado (al dividir una entrega, el aviso dice las dos partes).
export async function actualizarEntregaReal(env: Env, ctx: Ctx, recordIds: Iterable<number | null | undefined>, por: string, opts: { avisar?: boolean; previos?: ItemsAntes } = {}): Promise<CambioEntrega[]> {
  const db = env.DB;
  const out: CambioEntrega[] = [];
  for (const id of new Set([...recordIds].filter((x): x is number => Number.isInteger(x)))) {
    try {
      const rec = await db.prepare("SELECT props FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(id).first<{ props: string }>();
      if (!rec) continue;
      const nueva = await fechaRealDe(db, id);
      if (nueva === undefined) continue;
      const props = JSON.parse(rec.props) as Record<string, unknown>;
      const antes = typeof props.fecha_entrega_real === 'string' && props.fecha_entrega_real ? props.fecha_entrega_real.slice(0, 10) : null;
      if (antes === nueva) continue;
      await updateRecord(db, ctx, 'order', id, { fecha_entrega_real: nueva }, { system: true, strict: false });
      out.push({ record_id: id, antes, despues: nueva, avisados: opts.avisar === false ? 0 : await avisarCambio(db, ctx, id, props, antes, nueva, por, opts.previos) });
    } catch (e) {
      // El movimiento ya quedó hecho: si falla esto, no se deshace (lo levanta el próximo cambio).
      console.error('entrega real', id, (e as Error).message);
    }
  }
  return out;
}

async function avisarCambio(db: D1Database, ctx: Ctx, recordId: number, props: Record<string, unknown>, antes: string | null, despues: string | null, por: string, previos?: ItemsAntes) {
  const { todos } = await comercialesYBackoffice(db, recordId);
  // A quien lo cambió no se le avisa lo que hizo.
  const para = todos.filter((u) => u !== Number(ctx.user.id) || !!ctx.actor);
  if (!para.length) return 0;
  const pdv = await db.prepare("SELECT npdv, cliente FROM produccion WHERE es_pdv = 1 AND record_id = ? ORDER BY npdv LIMIT 1").bind(recordId).first<{ npdv: string | null; cliente: string | null }>();
  const pactada = typeof props.fecha_de_entrega === 'string' ? props.fecha_de_entrega.slice(0, 10) : null;
  const era = previos?.antes.get(recordId);
  const items: ItemCambio[] | null = previos && era ? compararItems(era, await previos.ahora(recordId)) : null;
  const resumen = resumirCambio(items);
  const que = resumen ? textoResumen(resumen) : despues && antes ? `La entrega pasó del ${conDia(antes)} al ${conDia(despues)}`
    : despues ? `Quedó para el ${conDia(despues)}`
    : `Quedó sin fecha (era el ${conDia(antes!)})`;
  const detalle = [que, por, pactada && despues && pactada !== despues ? `pactada con el cliente: ${diaMes(pactada)}` : null,
    pdv?.npdv ? `PDV ${pdv.npdv}` : null, pdv?.cliente].filter(Boolean).join(' · ');
  // Lo mismo, por partes, para el mail (avisos.ts, mailEntregas): antes, ahora, dónde se cambió y la pactada.
  const datos = JSON.stringify({ antes, despues, por, pactada, npdv: pdv?.npdv ?? null, cliente: pdv?.cliente ?? null, ...(resumen ? { items } : {}) });
  const by = ctx.actor ? ctx.actor.userId : ctx.user.id;
  await db.batch(para.map((u) => db.prepare("INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (?, 'entrega_fecha', ?, ?, ?, ?)")
    .bind(u, recordId, by ?? null, detalle.slice(0, 600), datos)));
  return para.length;
}

// Los pedidos de esos artículos o PDV (tabla produccion).
export async function pedidosDeTareas(db: D1Database, tareas: string[]): Promise<number[]> {
  if (!tareas.length) return [];
  const { results } = await db.prepare(`SELECT DISTINCT p.record_id FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task
    WHERE a.task_id IN (SELECT value FROM json_each(?)) AND p.record_id IS NOT NULL`).bind(JSON.stringify(tareas)).all<{ record_id: number }>();
  return results.map((r) => r.record_id);
}
