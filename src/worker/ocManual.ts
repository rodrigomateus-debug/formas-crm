import type { Ctx, Env } from './env';
import { HttpError, now } from './env';
import { ocsDePedidos, ocsDeProducto } from './ordenescompra';
import { skusDeArticulos } from './notasproducto';
import { CERRADOS, kitsDesglosados, pdvVista, produccionConfig, puedeEditarProduccion, type FilaDb } from './produccion';
import { tareasServicio } from './servicios';

// Vincular a mano una orden de compra a un producto (Ro, 24/12/2026). La OC se ata sola por el código del producto; la de un
// artículo genérico viene con otro código y quedaba solo en el PDV. Reglas:
// - Se ofrecen las OC de ese pedido que no tiene ningún producto. Un producto puede llevar varias (la mercadería y el logo).
// - Lo que ata Finnegans no se toca: un producto con su OC automática no lleva otras a mano.
// - En una prenda vale para todos sus talles. La pieza de un kit va con la OC del kit.
// - Queda en `produccion_oc`, aparte de lo que se lee de Finnegans: si la OC se anula deja de verse, y si Finnegans la ata sola
//   al mismo producto vale la automática (ocsDeProducto). No escribe nada en Finnegans ni toca costos, estado ni proveedor.
export async function vincularOc(env: Env, ctx: Ctx, b: { tareas?: unknown; oc?: unknown; accion?: unknown }) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Las OC las vinculan las usuarias con perfil Producción y los administradores.');
  const accion = b.accion ?? 'vincular';
  if (accion !== 'vincular' && accion !== 'sacar') throw new HttpError(400, '`accion`: vincular o sacar.');
  const pedida = String(b.oc ?? '').trim();
  if (!pedida) throw new HttpError(400, 'Elegí una orden de compra.');
  const ids = [...new Set((Array.isArray(b.tareas) ? b.tareas : []).map((t) => String(t ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Elegí un producto.');
  const elegidos = (await db.prepare('SELECT * FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<FilaDb>()).results;
  if (elegidos.length !== ids.length) throw new HttpError(404, 'Ese producto ya no está en Producción: actualizá la pantalla.');
  if (elegidos.some((a) => a.es_pdv)) throw new HttpError(400, 'La OC se vincula a un producto, no al PDV.');
  const pdvTask = elegidos[0].pdv_task, grupo = elegidos[0].grupo_talle;
  if (elegidos.some((a) => a.pdv_task !== pdvTask) || (elegidos.length > 1 && elegidos.some((a) => !a.grupo_talle || a.grupo_talle !== grupo))) {
    throw new HttpError(400, 'De a un producto por vez (con todos sus talles).');
  }
  const [filas, cfg] = await Promise.all([db.prepare('SELECT * FROM produccion WHERE pdv_task = ?1 OR task_id = ?1').bind(pdvTask).all<FilaDb>().then((r) => r.results), produccionConfig(db)]);
  const pdv = filas.find((f) => f.es_pdv);
  const recordId = pdv?.record_id;
  if (!recordId) throw new HttpError(409, 'Ese PDV no está atado a un pedido del Hub.');
  const unidad = pdv.unidad ?? elegidos[0].unidad ?? '';
  if (!cfg.unidades.includes(unidad)) throw new HttpError(409, `Los PDV de ${unidad || 'esta unidad'} no se editan desde el Hub.`);
  const servicios = await tareasServicio(db, [recordId]);
  const arts = filas.filter((f) => !f.es_pdv && !servicios.has(f.task_id));
  const [todas, skus] = await Promise.all([ocsDePedidos(db, [recordId]), skusDeArticulos(db, arts)]);
  const ocs = todas.get(recordId) ?? [];
  // Por su identificación o por su número («OC 12» o «12»). Un número repetido (muy raro) no alcanza para saber cuál es.
  const numero = /^(?:OC\s*-?\s*)?0*(\d+)$/i.exec(pedida)?.[1];
  const exacta = ocs.filter((o) => o.ie === pedida);
  const halladas = exacta.length ? exacta : ocs.filter((o) => numero && o.numero === `OC ${numero}`);
  if (!halladas.length) throw new HttpError(404, 'Esa orden de compra no está en este pedido: actualizá la pantalla.');
  if (halladas.length > 1) throw new HttpError(409, `Hay más de una ${halladas[0].numero} en el pedido: mandá su identificación (\`ie\`).`);
  const oc = halladas[0];

  const kits = kitsDesglosados(arts, skus);
  const van = grupo ? arts.filter((a) => a.grupo_talle === grupo) : arts.filter((a) => a.task_id === ids[0]);
  if (!van.length) throw new HttpError(400, 'Un servicio no lleva orden de compra.');
  const suyas = (a: FilaDb) => ocsDeProducto(ocs, skus.get(a.task_id), a.task_id);
  const anulado = (a: FilaDb) => CERRADOS.slice(1).includes(a.estado);
  const tareas = JSON.stringify(van.map((a) => a.task_id));
  let cambian: FilaDb[];
  if (accion === 'vincular') {
    const kit = kits.get(van[0].task_id);
    if (kit) throw new HttpError(409, `Es una pieza de «${kit.nombre}»: vinculá la OC en ese producto.`);
    if (van.every(anulado)) throw new HttpError(409, `${van[0].nombre} está anulado.`);
    const automatica = van.flatMap(suyas).find((o) => !o.manual);
    if (automatica) throw new HttpError(409, `${van[0].nombre} ya tiene la ${automatica.numero}, que se vinculó sola desde Finnegans.`);
    const otro = arts.find((a) => !van.includes(a) && !anulado(a) && !kits.has(a.task_id) && suyas(a).some((o) => o.ie === oc.ie));
    if (otro) throw new HttpError(409, `La ${oc.numero} ya está en ${otro.nombre}.`);
    cambian = van.filter((a) => !oc.aMano.has(a.task_id));
  } else {
    cambian = van.filter((a) => oc.aMano.has(a.task_id));
    if (!cambian.length) {
      throw new HttpError(409, van.some((a) => suyas(a).some((o) => o.ie === oc.ie)) ? `La ${oc.numero} se vinculó sola desde Finnegans: no se saca acá.` : `La ${oc.numero} no está en ${van[0].nombre}.`);
    }
  }
  if (cambian.length) {
    const at = now();
    const quien = ctx.actor ? ctx.actor.userId : ctx.user.id;
    await db.batch([
      // Al vincular, la OC queda solo en este producto: se borra lo que haya quedado de uno anulado o de otro cambio a la vez.
      accion === 'vincular'
        ? db.prepare('DELETE FROM produccion_oc WHERE record_id = ? AND ie = ? AND task_id NOT IN (SELECT value FROM json_each(?))').bind(recordId, oc.ie, tareas)
        : db.prepare('DELETE FROM produccion_oc WHERE record_id = ? AND ie = ? AND task_id IN (SELECT value FROM json_each(?))').bind(recordId, oc.ie, tareas),
      ...(accion === 'vincular' ? cambian.map((a) => db.prepare('INSERT OR REPLACE INTO produccion_oc (task_id, ie, record_id, user_id, at) VALUES (?, ?, ?, ?, ?)').bind(a.task_id, oc.ie, recordId, quien, at)) : []),
      // En la conversación del pedido, como los cambios de estado.
      ...cambian.map((a) => db.prepare(`INSERT INTO produccion_cambios (record_id, task_id, articulo, es_pdv, campo, antes, despues, user_id, actor, source, at) VALUES (?, ?, ?, 0, 'oc', ?, ?, ?, ?, ?, ?)`)
        .bind(recordId, a.task_id, a.nombre, accion === 'sacar' ? oc.numero : null, accion === 'vincular' ? oc.numero : null, quien,
          ctx.actor && !ctx.actor.userId ? ctx.actor.name : null, ctx.actor?.via ?? 'crm', at)),
    ]);
  }
  return { cambiados: cambian.length, pdv: await pdvVista(db, pdvTask) };
}
