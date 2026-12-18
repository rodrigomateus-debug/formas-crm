import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { conPerfilSql } from './alcance';
import { CERRADOS, editarProduccion, lista, pdvVista, produccionConfig, puedeEditarProduccion, refrescarPdv } from './produccion';
import { sumarArticulos } from './produccionhub';
import { TIPO_SQL } from './servicios';
import { ocsDeCodigo, ocsDePedidos } from './ordenescompra';
import { npDeArticulos } from './npproveedor';
import { STAGE } from './clickup';

// Pedidos que se cambian en Finnegans después de armado el PDV (pedido de Rodrigo del 18/12/2026, PDV 31833: le sacaron
// productos al pedido de venta y Producción seguía con los 6 artículos, algunos ya pedidos al proveedor).
//
// Los renglones del pedido se releen de Finnegans (productos.ts, cada 6 horas, «Sincronizar ahora» o al abrir la ficha), pero
// los artículos de Producción se arman una sola vez (produccionhub.ts, crearPdvsDelHub) y nada los tocaba después. Ahora, cada
// vez que se releen los renglones, se compara con lo que había:
//
// - Se sacó un producto: el artículo que estaba atado a un renglón que ya no está. El Hub no borra nada: lo marca «Quitado en
//   Finnegans» (produccion.quitado_fin) y avisa. Producción lo anula con un clic o lo mantiene. Si no había arrancado
//   («ingreso de pedido» o «pdv») y no tiene proveedor, impresor, OC ni NP, se anula solo (y queda la marca, para saber por qué).
// - Se sumó un producto: un renglón nuevo que no es de ningún artículo. Se le arma su artículo en el PDV que ya está.
//
// Un artículo sin renglón no alcanza para decir que se sacó: hay artículos que están bien sin renglón (kits que Producción
// desglosa, un renglón genérico que se divide en varios). Solo cuenta el que tenía renglón y lo perdió, y solo si todos los
// productos que quedan en el pedido tienen su artículo: si queda alguno sin atar, puede ser ese mismo producto con otro nombre
// o cantidad, y no se anula nada solo.
//
// Avisa (campanita y mail, `pdv_cambio_fin`) a quienes tienen el PDV o esos artículos en Producción (si nadie, a todo el
// perfil Producción) y al comercial del pedido. Solo con la réplica a ClickUp apagada: con ClickUp, los PDV los maneja ClickUp.

const SIN_ARRANCAR = ['ingreso de pedido', 'pdv'];
export interface RenglonAntes { code: string | null; description: string | null; quantity: number | null; clickup_task: string | null }

const clave = (r: { code: string | null; description: string | null; quantity: number | null }) =>
  `${String(r.code ?? '').trim().toUpperCase()}|${String(r.description ?? '').trim().toLowerCase()}|${r.quantity ?? ''}`;

async function ctxSistema(db: D1Database, env: Env): Promise<Ctx> {
  const sys = await db.prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY (email = ?) DESC, id LIMIT 1").bind(env.ADMIN_EMAIL ?? '').first<User>();
  return { user: sys!, source: 'finnegans', sourceDetail: 'Pedido modificado en Finnegans', actor: { name: 'Finnegans (se sacó del pedido)', userId: null } };
}

// `antes`: los renglones como estaban antes de releer el pedido (con el artículo de cada uno). Se llama después de releerlos y
// de atarlos (productos.ts, orderProducts).
export async function revisarCambiosFinnegans(env: Env, recordId: number, antes: RenglonAntes[]) {
  const db = env.DB;
  if (!antes.length) return null;
  if ((await produccionConfig(db)).replica_clickup) return null;
  const rec = await db.prepare("SELECT props, owner_id FROM records WHERE id = ? AND object_type = 'order' AND archived = 0").bind(recordId).first<{ props: string; owner_id: number | null }>();
  if (!rec) return null;
  const props = JSON.parse(rec.props) as Record<string, unknown>;
  if ([STAGE.anulado, STAGE.entregado].includes(String(props.hs_pipeline_stage ?? ''))) return null;
  const pdv = await db.prepare('SELECT task_id, npdv, asignados FROM produccion WHERE es_pdv = 1 AND record_id = ? ORDER BY task_id LIMIT 1').bind(recordId)
    .first<{ task_id: string; npdv: string | null; asignados: string }>();
  // Sin PDV todavía: lo arma crearPdvsDelHub con los renglones de ahora.
  if (!pdv) return null;
  const [rs, as] = await db.batch([
    db.prepare(`SELECT li.id, li.code, li.description, li.quantity, li.clickup_task, COALESCE(p.name, li.name, li.description, li.code, 'Producto') AS nombre
        FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id = ? AND ${TIPO_SQL()} = 'producto' ORDER BY li.position`).bind(recordId),
    db.prepare(`SELECT task_id, pdv_task, nombre, estado, proveedor, impresor, asignados, codigo, quitado_fin FROM produccion
        WHERE es_pdv = 0 AND kit_task IS NULL AND pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?)`).bind(recordId),
  ]);
  const renglones = rs.results as Array<{ id: number; code: string | null; description: string | null; quantity: number | null; clickup_task: string | null; nombre: string }>;
  const arts = as.results as Array<{ task_id: string; pdv_task: string; nombre: string; estado: string; proveedor: string | null; impresor: string | null; asignados: string; codigo: string | null; quitado_fin: string | null }>;
  const atadasAhora = new Set(renglones.map((r) => r.clickup_task).filter(Boolean));
  const antesDe = new Map(antes.filter((r) => r.clickup_task).map((r) => [r.clickup_task!, r]));
  const clavesAntes = new Set(antes.map(clave));

  // Se sumaron: renglones de producto que no estaban antes y siguen sin artículo.
  const nuevos = renglones.filter((r) => !r.clickup_task && !clavesAntes.has(clave(r)));
  const sumados = nuevos.length
    ? await sumarArticulos(db, pdv.task_id, recordId, props, nuevos.map((r) => ({ id: r.id, code: r.code, quantity: r.quantity, nombre: r.description || r.nombre })), lista(pdv.asignados).map(Number))
    : [];
  // Si todavía queda algún producto del pedido sin artículo, un artículo que perdió su renglón puede ser ese mismo: se marca
  // y se avisa, pero no se anula solo.
  const quedanSueltos = renglones.some((r) => !r.clickup_task && !nuevos.includes(r));

  // Se sacaron: tenían renglón y ya no.
  const perdidos = arts.filter((a) => antesDe.has(a.task_id) && !atadasAhora.has(a.task_id) && !CERRADOS.includes(a.estado) && !a.quitado_fin);
  const ocs = perdidos.length ? (await ocsDePedidos(db, [recordId])).get(recordId) : undefined;
  const nps = perdidos.length ? await npDeArticulos(db, perdidos.map((a) => ({ task_id: a.task_id, record_id: recordId, nombre: a.nombre, codigo: antesDe.get(a.task_id)?.code ?? a.codigo }))) : new Map();
  const ctx = await ctxSistema(db, env);
  const anulados: string[] = [];
  const marcados: Array<{ nombre: string; por: string }> = [];
  const ahora = now();
  for (const a of perdidos) {
    const codigo = antesDe.get(a.task_id)?.code ?? a.codigo;
    const conOc = ocsDeCodigo(ocs, codigo).length > 0;
    const motivo = [!SIN_ARRANCAR.includes(a.estado) && a.estado, a.proveedor && 'con proveedor', a.impresor && 'con impresor', conOc && 'con OC', nps.get(a.task_id) && 'con NP'].filter(Boolean).join(', ');
    await db.prepare('UPDATE produccion SET quitado_fin = ? WHERE task_id = ?').bind(ahora, a.task_id).run();
    if (!motivo && !quedanSueltos) {
      await editarProduccion(env, ctx, a.task_id, 'estado', 'anulado', { libre: true, sinRefrescar: true, sinVista: true });
      anulados.push(a.nombre);
    } else marcados.push({ nombre: a.nombre, por: motivo || 'cambió otro producto del pedido' });
  }
  if (!sumados.length && !perdidos.length) return null;
  await refrescarPdv(env, ctx, pdv.task_id).catch((e) => console.error('cambios finnegans: refrescar', pdv.task_id, (e as Error).message));

  // El aviso, uno por cambio y persona.
  const detalle = [
    pdv.npdv ? `PDV ${pdv.npdv}` : null,
    marcados.length ? `Se sacó en Finnegans, anulalo o mantenelo: ${marcados.map((m) => `${m.nombre} (${m.por})`).join('; ')}` : null,
    sumados.length ? `Se sumó en Finnegans: ${sumados.map((x) => x.nombre).join('; ')}` : null,
    anulados.length ? `Se sacó y se anuló solo (no había arrancado): ${anulados.join('; ')}` : null,
  ].filter(Boolean).join(' · ').slice(0, 300);
  const cu = new Set<number>(lista(pdv.asignados).map(Number));
  for (const a of perdidos) for (const x of lista(a.asignados)) cu.add(Number(x));
  let para = cu.size ? (await db.prepare(`SELECT DISTINCT cp.user_id AS id FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.active = 1 AND u.deleted_at IS NULL
      WHERE cp.clickup_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...cu])).all<{ id: number }>()).results.map((u) => u.id) : [];
  if (!para.length) para = (await db.prepare(`SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' AND ${conPerfilSql('produccion')}`).all<{ id: number }>()).results.map((u) => u.id);
  if (rec.owner_id != null) para.push(rec.owner_id);
  para = [...new Set(para)];
  if (para.length) {
    await db.batch(para.map((u) => db.prepare(`INSERT INTO avisos (user_id, kind, record_id, detalle)
      SELECT ?1, 'pdv_cambio_fin', ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM avisos WHERE user_id = ?1 AND kind = 'pdv_cambio_fin' AND record_id = ?2 AND detalle = ?3)`).bind(u, recordId, detalle)));
  }
  return { anulados: anulados.length, marcados: marcados.length, sumados: sumados.length, avisados: para.length };
}

// El artículo marcado «Quitado en Finnegans»: Producción lo anula (queda la marca, para saber por qué) o lo mantiene (la marca
// se va; por ejemplo, si el producto sigue en el pedido con otro renglón). Producción y administradores, como editar Producción.
export async function resolverQuitado(env: Env, ctx: Ctx, taskId: string, accion: unknown) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Producción la editan las usuarias con perfil Producción y los administradores.');
  if (accion !== 'anular' && accion !== 'mantener') throw new HttpError(400, '`accion`: anular o mantener.');
  const a = await db.prepare('SELECT task_id, pdv_task, es_pdv, estado, quitado_fin FROM produccion WHERE task_id = ?').bind(taskId)
    .first<{ task_id: string; pdv_task: string; es_pdv: number; estado: string; quitado_fin: string | null }>();
  if (!a || a.es_pdv) throw new HttpError(404, 'No está ese artículo de Producción.');
  if (!a.quitado_fin) throw new HttpError(409, 'Ese artículo no está marcado como quitado en Finnegans.');
  if (accion === 'anular') {
    if (a.estado === 'anulado') return { pdv: await pdvVista(db, a.pdv_task) };
    return { pdv: await editarProduccion(env, ctx, taskId, 'estado', 'anulado') };
  }
  await db.prepare('UPDATE produccion SET quitado_fin = NULL, leido_at = ? WHERE task_id = ?').bind(now(), taskId).run();
  return { pdv: await pdvVista(db, a.pdv_task) };
}
