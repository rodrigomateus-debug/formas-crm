import { descripcionUtil, esGenerico, nombreDeRenglon } from './genericos';
import { recalcularTallesPdvs } from './tallesdb';
import type { Ctx, Env, User } from './env';
import { HttpError, now } from './env';
import { conPerfilSql } from './alcance';
import { CERRADOS, editarProduccion, lista, pdvVista, produccionConfig, puedeEditarProduccion, refrescarPdv } from './produccion';
import { sumarArticulos } from './produccionhub';
import { TIPO_SQL } from './servicios';
import { ocsDeProducto, ocsDePedidos } from './ordenescompra';
import { npDeArticulos } from './npproveedor';
import { STAGE } from './clickup';
import { llavePedido } from './pedidosfin';
import { updateRecord } from './records';
import { resolverEmpresa, soloNumeros } from './razones';
import { aprobadores } from './facturacion';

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
// - Cambió la cantidad de un producto (el mismo renglón, atado al mismo artículo): si el artículo no había arrancado, toma la
//   cantidad nueva solo; si ya había arrancado, queda la de antes con la nueva al lado (produccion.cantidad_fin) y Producción
//   la usa o mantiene la de antes.
// - Se completó o cambió la descripción de un producto genérico (22/12/2026): el artículo toma el nombre nuevo solo, aunque ya
//   haya arrancado, si todavía tiene el nombre de la ficha genérica o el de la descripción de antes. Uno que Producción puso a
//   mano no se pisa.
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
    db.prepare(`SELECT task_id, pdv_task, nombre, estado, proveedor, proveedor_auto, impresor, asignados, codigo, quitado_fin, cantidad, cantidad_fin FROM produccion
        WHERE es_pdv = 0 AND kit_task IS NULL AND pdv_task IN (SELECT task_id FROM produccion WHERE es_pdv = 1 AND record_id = ?)`).bind(recordId),
  ]);
  const renglones = rs.results as Array<{ id: number; code: string | null; description: string | null; quantity: number | null; clickup_task: string | null; nombre: string }>;
  const arts = as.results as Array<{ task_id: string; pdv_task: string; nombre: string; estado: string; proveedor: string | null; proveedor_auto: string | null; impresor: string | null; asignados: string; codigo: string | null; quitado_fin: string | null; cantidad: number | null; cantidad_fin: number | null }>;
  const atadasAhora = new Set(renglones.map((r) => r.clickup_task).filter(Boolean));
  const antesDe = new Map(antes.filter((r) => r.clickup_task).map((r) => [r.clickup_task!, r]));
  const clavesAntes = new Set(antes.map(clave));

  // El nombre de los genéricos: la descripción del renglón de ahora. Va antes que lo demás, así los avisos ya lo dicen bien.
  const nombresNuevos: string[] = [];
  const renombrados: typeof arts = [];
  const mismo = (x: string | null, y: string | null) => !!x && !!y && x.replace(/\s+/g, ' ').trim() === y.replace(/\s+/g, ' ').trim();
  for (const a of arts) {
    const suyos = renglones.filter((r) => r.clickup_task === a.task_id);
    if (suyos.length !== 1 || !esGenerico(suyos[0].code) || CERRADOS.includes(a.estado)) continue;
    const nuevo = descripcionUtil(suyos[0].description, suyos[0].nombre);
    if (!nuevo || mismo(nuevo, a.nombre)) continue;
    const eraGenerico = /GENERIC/i.test(a.nombre);
    if (!eraGenerico && !mismo(descripcionUtil(antesDe.get(a.task_id)?.description), a.nombre)) continue;
    const viejo = a.nombre;
    // El boceto guarda el nombre del producto: lo sigue, salvo que otro artículo se llame igual (no se sabría de cuál es).
    const unico = arts.filter((x) => mismo(x.nombre, viejo)).length === 1;
    await db.batch([
      db.prepare('UPDATE produccion SET nombre = ?, leido_at = ? WHERE task_id = ? AND nombre = ?').bind(nuevo, now(), a.task_id, viejo),
      ...(unico ? [db.prepare('UPDATE bocetos SET producto_nombre = ? WHERE record_id = ? AND producto_nombre = ?').bind(nuevo, recordId, viejo),
        db.prepare('UPDATE OR IGNORE producto_sin_logo SET producto_nombre = ? WHERE record_id = ? AND producto_nombre = ?').bind(nuevo, recordId, viejo)] : []),
    ]);
    a.nombre = nuevo;
    if (!eraGenerico) nombresNuevos.push(`${viejo} ahora es ${nuevo}`);
    renombrados.push(a);
  }
  if (renombrados.length) await recalcularTallesPdvs(db, [...new Set(renombrados.map((a) => a.pdv_task))]);

  // Se sumaron: renglones de producto que no estaban antes y siguen sin artículo.
  const nuevos = renglones.filter((r) => !r.clickup_task && !clavesAntes.has(clave(r)));
  const sumados = nuevos.length
    ? await sumarArticulos(db, pdv.task_id, recordId, props, nuevos.map((r) => ({ id: r.id, code: r.code, quantity: r.quantity, nombre: esGenerico(r.code) ? nombreDeRenglon({ code: r.code, ficha: r.nombre, description: r.description }) : r.description || r.nombre })), lista(pdv.asignados).map(Number))
    : [];
  // Si todavía queda algún producto del pedido sin artículo, un artículo que perdió su renglón puede ser ese mismo: se marca
  // y se avisa, pero no se anula solo.
  const quedanSueltos = renglones.some((r) => !r.clickup_task && !nuevos.includes(r));

  // Se sacaron: tenían renglón y ya no.
  const perdidos = arts.filter((a) => antesDe.has(a.task_id) && !atadasAhora.has(a.task_id) && !CERRADOS.includes(a.estado) && !a.quitado_fin);
  // Cambió la cantidad: el mismo artículo sigue atado, pero su renglón dice otra cantidad que antes (la suma, si el artículo
  // tiene más de un renglón). Solo cuenta lo que cambió en Finnegans, no una diferencia que ya estaba.
  const cantidadDe = (rs: Array<{ clickup_task: string | null; quantity: number | null }>, task: string) => {
    const xs = rs.filter((r) => r.clickup_task === task && r.quantity != null);
    return xs.length ? xs.reduce((n, r) => n + Number(r.quantity), 0) : null;
  };
  const cambiaron = arts.flatMap((a) => {
    if (!antesDe.has(a.task_id) || !atadasAhora.has(a.task_id) || CERRADOS.includes(a.estado)) return [];
    const de = cantidadDe(antes, a.task_id), a2 = cantidadDe(renglones, a.task_id);
    return de != null && a2 != null && de !== a2 && a2 !== (a.cantidad_fin ?? a.cantidad) ? [{ a, de, nueva: a2 }] : [];
  });
  const revisar = [...perdidos, ...cambiaron.map((c) => c.a)];
  const ocs = revisar.length ? (await ocsDePedidos(db, [recordId])).get(recordId) : undefined;
  const nps = revisar.length ? await npDeArticulos(db, revisar.map((a) => ({ task_id: a.task_id, record_id: recordId, nombre: a.nombre, codigo: antesDe.get(a.task_id)?.code ?? a.codigo }))) : new Map();
  // Por qué un artículo ya arrancó (vacío: no arrancó): un estado avanzado, proveedor, impresor, OC o NP. El proveedor que puso
  // el Hub por el SKU no cuenta: nadie lo trabajó todavía.
  const arranco = (a: (typeof arts)[number]) => {
    const codigo = antesDe.get(a.task_id)?.code ?? a.codigo;
    return [!SIN_ARRANCAR.includes(a.estado) && a.estado, a.proveedor && a.proveedor !== a.proveedor_auto && 'con proveedor', a.impresor && 'con impresor', ocsDeProducto(ocs, codigo, a.task_id).length > 0 && 'con OC',
      nps.get(a.task_id) && 'con NP'].filter(Boolean).join(', ');
  };
  const ctx = await ctxSistema(db, env);
  const anulados: string[] = [];
  const marcados: Array<{ nombre: string; por: string }> = [];
  const ahora = now();
  for (const a of perdidos) {
    const motivo = arranco(a);
    await db.prepare('UPDATE produccion SET quitado_fin = ? WHERE task_id = ?').bind(ahora, a.task_id).run();
    if (!motivo && !quedanSueltos) {
      await editarProduccion(env, ctx, a.task_id, 'estado', 'anulado', { libre: true, sinRefrescar: true, sinVista: true });
      anulados.push(a.nombre);
    } else marcados.push({ nombre: a.nombre, por: motivo || 'cambió otro producto del pedido' });
  }
  const cantidadesSolas: string[] = [];
  const cantidadesMarcadas: string[] = [];
  for (const { a, de, nueva } of cambiaron) {
    const motivo = arranco(a);
    const texto = `${a.nombre} de ${de} a ${nueva}`;
    if (!motivo) {
      await db.prepare('UPDATE produccion SET cantidad = ?, cantidad_fin = NULL, leido_at = ? WHERE task_id = ?').bind(nueva, ahora, a.task_id).run();
      cantidadesSolas.push(texto);
    } else {
      await db.prepare('UPDATE produccion SET cantidad_fin = ? WHERE task_id = ?').bind(nueva, a.task_id).run();
      cantidadesMarcadas.push(`${texto} (${motivo})`);
    }
  }
  if (!sumados.length && !perdidos.length && !cambiaron.length && !nombresNuevos.length) return null;
  await refrescarPdv(env, ctx, pdv.task_id).catch((e) => console.error('cambios finnegans: refrescar', pdv.task_id, (e as Error).message));

  // El aviso, uno por cambio y persona.
  const detalle = [
    pdv.npdv ? `PDV ${pdv.npdv}` : null,
    marcados.length ? `Se sacó en Finnegans, anulalo o mantenelo: ${marcados.map((m) => `${m.nombre} (${m.por})`).join('; ')}` : null,
    cantidadesMarcadas.length ? `Cambió la cantidad en Finnegans, usala o mantené la de antes: ${cantidadesMarcadas.join('; ')}` : null,
    nombresNuevos.length ? `Cambió el producto en Finnegans: ${nombresNuevos.join('; ')}` : null,
    sumados.length ? `Se sumó en Finnegans: ${sumados.map((x) => x.nombre).join('; ')}` : null,
    anulados.length ? `Se sacó y se anuló solo (no había arrancado): ${anulados.join('; ')}` : null,
    cantidadesSolas.length ? `Cambió la cantidad y se actualizó sola: ${cantidadesSolas.join('; ')}` : null,
  ].filter(Boolean).join(' · ').slice(0, 300);
  const cu = new Set<number>(lista(pdv.asignados).map(Number));
  for (const a of [...revisar, ...renombrados]) for (const x of lista(a.asignados)) cu.add(Number(x));
  let para = cu.size ? (await db.prepare(`SELECT DISTINCT cp.user_id AS id FROM clickup_personas cp JOIN users u ON u.id = cp.user_id AND u.active = 1 AND u.deleted_at IS NULL
      WHERE cp.clickup_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...cu])).all<{ id: number }>()).results.map((u) => u.id) : [];
  if (!para.length) para = (await db.prepare(`SELECT id FROM users WHERE active = 1 AND deleted_at IS NULL AND role != 'viewer' AND ${conPerfilSql('produccion')}`).all<{ id: number }>()).results.map((u) => u.id);
  if (rec.owner_id != null) para.push(rec.owner_id);
  para = [...new Set(para)];
  if (para.length) {
    await db.batch(para.map((u) => db.prepare(`INSERT INTO avisos (user_id, kind, record_id, detalle)
      SELECT ?1, 'pdv_cambio_fin', ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM avisos WHERE user_id = ?1 AND kind = 'pdv_cambio_fin' AND record_id = ?2 AND detalle = ?3)`).bind(u, recordId, detalle)));
  }
  return { anulados: anulados.length, marcados: marcados.length, sumados: sumados.length, cantidades: cambiaron.length, avisados: para.length };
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

// La cantidad que cambió en Finnegans con el artículo ya arrancado: Producción usa la nueva o mantiene la de antes (en los dos
// casos se va la marca). Producción y administradores, como editar Producción.
export async function resolverCantidad(env: Env, ctx: Ctx, taskId: string, accion: unknown) {
  const db = env.DB;
  if (!puedeEditarProduccion(ctx.user)) throw new HttpError(403, 'Producción la editan las usuarias con perfil Producción y los administradores.');
  if (accion !== 'usar' && accion !== 'mantener') throw new HttpError(400, '`accion`: usar o mantener.');
  const a = await db.prepare('SELECT task_id, pdv_task, es_pdv, cantidad_fin FROM produccion WHERE task_id = ?').bind(taskId)
    .first<{ task_id: string; pdv_task: string; es_pdv: number; cantidad_fin: number | null }>();
  if (!a || a.es_pdv) throw new HttpError(404, 'No está ese artículo de Producción.');
  if (a.cantidad_fin == null) throw new HttpError(409, 'Ese artículo no tiene una cantidad nueva de Finnegans para revisar.');
  await db.prepare(`UPDATE produccion SET ${accion === 'usar' ? 'cantidad = cantidad_fin, ' : ''}cantidad_fin = NULL, leido_at = ? WHERE task_id = ?`).bind(now(), taskId).run();
  return { pdv: await pdvVista(db, a.pdv_task) };
}

// ---------- La razón social del pedido (pedido de Rodrigo del 18/12/2026) ----------
//
// «A veces pueden cambiar la razón social del pedido»: en Finnegans le cambian el cliente al pedido de venta después de
// cargado. La corrida de cada hora (scripts/pedidos-totales.mjs) manda, de los pedidos de los últimos 120 días, el cliente
// (razón social) y el CUIT de cada uno: `razones`, {"PEDVTASTP - 31277": {cliente, cuit}}. Se compara con lo último que el
// Hub leyó de Finnegans para ese pedido (pedidos_fin_razon), no con el pedido: así solo cuenta lo que cambió en Finnegans (si el
// pedido ya tenía la razón social por otro camino, no se pisa cada hora), y la primera vez que se ve un pedido solo se anota
// (no avisa: al publicar esto no salen avisos de cambios viejos).
//
// Si cambió: el pedido toma la razón social y el CUIT nuevos (queda en su historial, origen Finnegans), se vuelve a ver su
// empresa (razones.ts: si el negocio ya tiene empresa, queda esa y la razón social nueva pasa a ser de ella) y se avisa
// (`pdv_razon_fin`) al comercial. Si el pedido ya tiene factura o una facturación en curso, también a quienes aprueban
// facturas y a quien la pidió: la factura emitida no se toca (puede hacer falta una nota de crédito).
export interface RazonFin { cliente?: string; cuit?: string }
const normRazon = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const mismaRazon = (a: string | null, b: string | null) => normRazon(a).toLowerCase() === normRazon(b).toLowerCase();

export async function aplicarRazones(env: Env, razones: Record<string, RazonFin>) {
  const db = env.DB;
  const out = { recibidos: 0, nuevos: 0, cambiados: 0 };
  const entradas = new Map<string, { razon: string | null; cuit: string | null }>();
  for (const [k, v] of Object.entries(razones ?? {})) {
    const clave = llavePedido(k);
    const razon = normRazon(v?.cliente) || null;
    const c = soloNumeros(v?.cuit);
    if (clave && (razon || c)) entradas.set(clave, { razon, cuit: c.length === 11 ? c : null });
  }
  out.recibidos = entradas.size;
  if (!entradas.size) return out;
  const { results } = await db.prepare(`SELECT r.id, json_extract(r.props, '$.pedido_finnegans') AS pedido, json_extract(r.props, '$.razon_social') AS razon,
      json_extract(r.props, '$.cuit') AS cuit, json_extract(r.props, '$.hs_pipeline_stage') AS etapa, json_extract(r.props, '$.factura_numero') AS factura,
      r.owner_id, z.razon AS fin_razon, z.cuit AS fin_cuit, z.record_id AS visto
    FROM records r LEFT JOIN pedidos_fin_razon z ON z.record_id = r.id
    WHERE r.object_type = 'order' AND r.archived = 0 AND json_extract(r.props, '$.pedido_finnegans') IS NOT NULL`)
    .all<{ id: number; pedido: string; razon: string | null; cuit: string | null; etapa: string | null; factura: string | null; owner_id: number | null;
      fin_razon: string | null; fin_cuit: string | null; visto: number | null }>();
  const ahora = now();
  const anotar = (id: number, x: { razon: string | null; cuit: string | null }) => db.prepare(`INSERT INTO pedidos_fin_razon (record_id, razon, cuit, at) VALUES (?, ?, ?, ?)
    ON CONFLICT(record_id) DO UPDATE SET razon = excluded.razon, cuit = excluded.cuit, at = excluded.at`).bind(id, x.razon, x.cuit, ahora);
  const primeras: D1PreparedStatement[] = [];
  const cambios: Array<{ o: (typeof results)[number]; x: { razon: string | null; cuit: string | null } }> = [];
  const vistos = new Set<string>();
  for (const o of results) {
    const clave = llavePedido(o.pedido);
    const x = clave ? entradas.get(clave) : undefined;
    // Si dos registros tienen el mismo pedido (repetidos que falta combinar), solo el primero.
    if (!x || vistos.has(clave!)) continue;
    vistos.add(clave!);
    if (!o.visto) { primeras.push(anotar(o.id, x)); continue; }
    if (mismaRazon(o.fin_razon, x.razon) && (o.fin_cuit ?? null) === x.cuit) continue;
    // Finnegans dejó de mandar uno de los dos datos: no es un cambio.
    if ((!x.razon || mismaRazon(o.fin_razon, x.razon)) && (!x.cuit || o.fin_cuit === x.cuit)) continue;
    cambios.push({ o, x });
  }
  for (let i = 0; i < primeras.length; i += 50) await db.batch(primeras.slice(i, i + 50));
  out.nuevos = primeras.length;
  if (!cambios.length) return out;
  const ctx = await ctxSistema(db, env);
  ctx.actor = { name: 'Finnegans (cambió el pedido)', userId: null };
  const quienesAprueban = await aprobadores(env);
  for (const { o, x } of cambios) {
    await anotar(o.id, x).run();
    out.cambiados++;
    if (o.etapa === STAGE.anulado) continue;
    const datos: Record<string, unknown> = {};
    if (x.razon && !mismaRazon(o.razon, x.razon)) datos.razon_social = x.razon;
    if (x.cuit && soloNumeros(o.cuit) !== x.cuit) datos.cuit = x.cuit;
    // El pedido ya tenía lo nuevo: solo se anota.
    if (!Object.keys(datos).length) continue;
    await updateRecord(db, ctx, 'order', o.id, datos, { system: true, strict: false });
    await resolverEmpresa(db, ctx, o.id).catch(() => undefined);
    const f = await db.prepare(`SELECT
        (SELECT factura_numero FROM facturaciones WHERE record_id = ?1 AND estado = 'emitida' AND factura_numero IS NOT NULL ORDER BY id DESC LIMIT 1) AS emitida,
        (SELECT solicitada_por FROM facturaciones WHERE record_id = ?1 AND estado NOT IN ('emitida', 'cancelada', 'error') ORDER BY id DESC LIMIT 1) AS en_curso`)
      .bind(o.id).first<{ emitida: string | null; en_curso: number | null }>();
    const factura = f?.emitida || o.factura;
    const antes = [o.razon && `«${normRazon(o.razon)}»`, o.cuit && `CUIT ${soloNumeros(o.cuit)}`].filter(Boolean).join(', ') || 'sin razón social';
    const ahoraTxt = [x.razon && `«${x.razon}»`, x.cuit && `CUIT ${x.cuit}`].filter(Boolean).join(', ');
    const detalle = [
      `Cambió la razón social en Finnegans: de ${antes} a ${ahoraTxt}`,
      factura ? `Ya tiene la factura ${factura} con la de antes: revisá si va nota de crédito` : null,
      !factura && f?.en_curso != null ? 'Tiene una facturación en curso: revisá que salga con la nueva' : null,
    ].filter(Boolean).join(' · ').slice(0, 300);
    const para = new Set<number>();
    if (o.owner_id != null) para.add(o.owner_id);
    if (factura || f?.en_curso != null) {
      for (const id of quienesAprueban) para.add(id);
      if (f?.en_curso != null) para.add(f.en_curso);
    }
    if (para.size) await db.batch([...para].map((u) => db.prepare(`INSERT INTO avisos (user_id, kind, record_id, detalle)
      SELECT ?1, 'pdv_razon_fin', ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM avisos WHERE user_id = ?1 AND kind = 'pdv_razon_fin' AND record_id = ?2 AND detalle = ?3)`).bind(u, o.id, detalle)));
  }
  return out;
}
