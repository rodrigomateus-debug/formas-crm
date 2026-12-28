import { esGenerico as esGenericoSku, nombreDeRenglon, tipoGenerico } from './genericos';
import { atarPorOrden, conservarAtados, type RenglonAtado } from './atarRenglones';
import type { Env } from './env';
import { revisarCambiosFinnegans, type RenglonAntes } from './cambiosFinnegans';
import { Budget, OutOfBudget } from './budget';
import { fechaEntregaDeFinnegans, finnegansPedidoVenta, finnegansProducto, finnegansToken } from './finnegans';
import { updateRecord } from './records';
import { articulosDelPdv, articulosLivianos, generalStage, STAGE, systemCtx, type Articulo } from './clickup';
import { colorVisible, estadoVisible } from './estadoVentas';
import { estadosPec, PRODUCCION_TARJETA_SQL, produccionDePedido, recalcularPorServicios, type Persona } from './produccion';
import { clavePedido } from './totales';
import { HttpError } from './env';
import { esSobrecargaD1, Sobrecarga } from './sobrecarga';
import { bocetosDePdvs } from './bocetoProduccion';
import { claveRenglon, sinLogoDe } from './sinLogo';
import { sinBoceto, type Boceto } from './bocetoRegla';
import { estadosSinServicios, TIPO_SQL, tipoPorDefecto } from './servicios';
import { admiteNotas, avisarNotasDelPedido, resumenNotas, skuDe } from './notasproducto';
import { ocsDeProducto, ocsDePedidos } from './ordenescompra';
import { recalcularTallesPdvs, recalcularTallesPedidos } from './tallesdb';
import { compararTalles, nombreSinTalle, raizTalle, talleCanonico, TALLES_VERSION } from './talles';
import { limpiarTextoWeb } from './textoweb';

// Productos de un pedido (pedido de Rodrigo del 02/11/2026): los renglones del pedido de venta de Finnegans (cantidad,
// precio y descuentos) con la ficha de cada producto (nombre, descripción y foto). Se leen de Finnegans al abrir el
// pedido y quedan guardados: los renglones se vuelven a pedir cada 6 horas y la ficha del producto cada 30 días.
// Si Finnegans no tiene los renglones (pedido sin número, que no está o que quedó vacío), van los artículos del PDV de
// ClickUp (producto, cantidad, código y estado de producción, sin precio). Finnegans y ClickUp solo se leen.

const RENGLONES_HORAS = 6;
const FICHA_DIAS = 30;
const MONEDA: Record<string, string> = { PES: 'ARS', DOL: 'USD' };

// La entrega pactada (la fecha de entrega del pedido en Finnegans, la que puso el comercial) puede cambiar después de
// creado el PDV: cada vez que se relee el pedido de Finnegans, si la fecha es otra, se actualiza en el pedido del CRM
// («Fecha de entrega»). Queda en el historial y en la conversación del pedido. La entrega real es la de producción, en
// ClickUp (produccion.ts).
async function entregaPactada(env: Env, recordId: number, p: unknown) {
  const fecha = fechaEntregaDeFinnegans(p);
  if (!fecha) {
    // Para saber cómo se llama el campo si Finnegans lo trae con otro nombre: los que parecen una fecha.
    const fechas = Object.keys(p as object).filter((k) => /fecha|entrega/i.test(k));
    if (fechas.length) console.warn('productos: el pedido de Finnegans no trae una fecha de entrega reconocible. Campos:', fechas.join(', '));
    return;
  }
  const r = await env.DB.prepare("SELECT json_extract(props, '$.fecha_de_entrega') AS actual FROM records WHERE id = ?").bind(recordId).first<{ actual: string | null }>();
  if (!r || String(r.actual ?? '').slice(0, 10) === fecha) return;
  await updateRecord(env.DB, { ...(await systemCtx(env)), source: 'finnegans', sourceDetail: 'Pedido de venta' }, 'order', recordId, { fecha_de_entrega: fecha }, { system: true, strict: false });
}

async function refresh(env: Env, recordId: number, pedido: string | null, taskId: string | null, b: Budget): Promise<'finnegans' | 'clickup' | null> {
  const db = env.DB;
  const token = await finnegansToken(env, b);
  const p = token && pedido ? await finnegansPedidoVenta(env, token, pedido, b) : null;
  if (p) await entregaPactada(env, recordId, p).catch((e) => console.error('productos: entrega pactada', recordId, (e as Error).message));
  const items = p?.Items ?? [];
  if (!items.length && taskId && env.CLICKUP_TOKEN) {
    const arts = await articulosDelPdv(env, taskId, b);
    await db.batch([
      db.prepare('DELETE FROM line_items WHERE record_id = ?').bind(recordId),
      ...arts.map((a, i) => db.prepare(`INSERT INTO line_items (record_id, position, code, name, quantity, source, status, clickup_task) VALUES (?, ?, ?, ?, ?, 'clickup', ?, ?)`)
        .bind(recordId, i, a.code, a.name, a.quantity, a.status || null, a.task_id)),
    ]);
    if (token) await fichas(env, token, arts.map((a) => a.code), b);
    return arts.length ? 'clickup' : null;
  }
  if (!token) return null;
  const currency = MONEDA[p?.MonedaCodigo ?? 'PES'] ?? p?.MonedaCodigo ?? 'ARS';
  // En ClickUp cada producto tiene su estado (el PDV junta los de todos): se busca el artículo de cada renglón por código
  // o por nombre, para mostrar su estado y saber a qué subtarea va su boceto.
  let arts: Articulo[] = [];
  if (taskId && env.CLICKUP_TOKEN && items.length) {
    try { arts = await articulosLivianos(env, taskId, b); } catch (e) { if (e instanceof OutOfBudget) throw e; }
  }
  // Las fichas antes que los renglones: el nombre del producto sirve para encontrar su artículo.
  await fichas(env, token, items.map((it) => it.ProductoCodigo), b);
  const asignados = await articulosDeRenglones(db, items.map((it) => ({ code: it.ProductoCodigo, desc: it.Descripcion, cantidad: it.Cantidad })), arts, taskId);
  // Los renglones se borran y se vuelven a escribir: cada uno conserva el artículo que ya tenía (atarRenglones.ts). Sin esto,
  // dos renglones con el mismo SKU y la misma cantidad lo perdían en la primera relectura y no se volvían a atar (22/12/2026).
  const viejos = (await db.prepare(`SELECT li.code, li.description, li.quantity, li.clickup_task, p.estado FROM line_items li
      LEFT JOIN produccion p ON p.task_id = li.clickup_task WHERE li.record_id = ? ORDER BY li.position`).bind(recordId).all<RenglonAtado & { estado: string | null }>()).results;
  // Un artículo que ya no está o que se anuló no se conserva (se busca otro, como antes), pero su renglón ocupa su lugar.
  const estadoDe = new Map(viejos.filter((v) => v.clickup_task && v.estado && !ANULADOS.includes(v.estado)).map((v) => [v.clickup_task!, v.estado!]));
  const conservados = conservarAtados(viejos.map((v) => ({ ...v, clickup_task: v.clickup_task && estadoDe.has(v.clickup_task) ? v.clickup_task : null })),
    items.map((it) => ({ code: it.ProductoCodigo ?? null, description: limpiarTextoWeb(it.Descripcion), quantity: it.Cantidad ?? null })),
    asignados.map((a) => a?.task_id ?? null));
  await db.batch([
    db.prepare('DELETE FROM line_items WHERE record_id = ?').bind(recordId),
    ...items.map((it, i) => {
      // Los dos descuentos de Finnegans van uno sobre otro.
      const discount = 1 - (1 - (it.Descuento1 ?? 0) / 100) * (1 - (it.Descuento2 ?? 0) / 100);
      const art = asignados[i] ?? (conservados[i] ? { task_id: conservados[i]!, status: estadoDe.get(conservados[i]!) ?? null } : undefined);
      return db.prepare(`INSERT INTO line_items (record_id, position, code, description, quantity, unit_price, discount, tax_included, currency, status, clickup_task)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(recordId, i, it.ProductoCodigo ?? null, limpiarTextoWeb(it.Descripcion), it.Cantidad ?? null,
        it.Precio ?? null, Math.round(discount * 10000) / 100, it.IncluyeImpuesto ? 1 : 0, currency, art?.status || null, art?.task_id ?? null);
    }),
  ]);
  return items.length ? 'finnegans' : null;
}

// El artículo de ClickUp de cada renglón del pedido de Finnegans: con él cada producto muestra su estado y quién lo tiene,
// su boceto va a esa subtarea, y Producción sabe su SKU (costo del logo, proveedor por el SKU, OC). Solo se ata cuando no
// hay dudas (si dos artículos sirven, no se ata), de lo más seguro a lo menos:
//   1. el código (el «Código:» del artículo; la consulta liviana de ClickUp no trae la descripción, así que también el que
//      ya guardó Producción, tabla `produccion`);
//   2. el nombre: la descripción del renglón o el nombre de la ficha del producto contra el nombre del artículo (aviso de
//      Rodrigo del 17/11/2026: en los pedidos de Formas Shop el renglón viene sin descripción y no se ataba nada, así que
//      tampoco salían la OC, el costo del logo ni el proveedor);
//   3. la cantidad, si un solo artículo de los que quedan tiene esa cantidad;
//   4. si queda un renglón y un artículo, esos.
async function articulosDeRenglones(db: D1Database, renglones: Array<{ code?: string; desc?: string; cantidad?: number }>, arts0: Articulo[], taskId: string | null) {
  const out: Array<Articulo | undefined> = renglones.map(() => undefined);
  if (!arts0.length) return out;
  const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const codes = [...new Set(renglones.map((r) => r.code).filter((c): c is string => !!c))];
  const [prod, fichas] = await db.batch([
    db.prepare('SELECT task_id, codigo, cantidad, nombre FROM produccion WHERE es_pdv = 0 AND pdv_task = ?').bind(taskId ?? ''),
    db.prepare('SELECT code, name FROM products WHERE code IN (SELECT value FROM json_each(?))').bind(JSON.stringify(codes)),
  ]);
  const guardado = new Map((prod.results as Array<{ task_id: string; codigo: string | null; cantidad: number | null; nombre: string }>).map((r) => [r.task_id, r]));
  const nombreFicha = new Map((fichas.results as Array<{ code: string; name: string | null }>).map((r) => [r.code, r.name]));
  // Cada artículo con su código y su cantidad, de la consulta o de lo que guardó Producción. Sin anulados.
  const arts = arts0.filter((a) => !/anulad/i.test(a.status)).map((a) => {
    const g = guardado.get(a.task_id);
    return { a, code: norm(a.code || g?.codigo), nombre: norm(a.name), cantidad: a.quantity ?? g?.cantidad ?? null };
  });
  type Art = (typeof arts)[number];
  const libres = () => arts.filter((x) => !out.includes(x.a));
  const parecido = (n: string, m: string) => !!n && !!m && (n === m || (Math.min(n.length, m.length) >= 10 && (n.includes(m) || m.includes(n))));
  const pasos: Array<(r: (typeof renglones)[number], x: Art) => boolean> = [
    (r, x) => !!r.code && !!x.code && x.code === norm(r.code),
    (r, x) => !!r.code && norm(r.code).length >= 6 && x.nombre.includes(norm(r.code)),
    (r, x) => parecido(norm(r.desc), x.nombre),
    (r, x) => parecido(norm(r.code ? nombreFicha.get(r.code) : null), x.nombre),
    (r, x) => !!r.cantidad && x.cantidad === r.cantidad,
  ];
  // En cada paso se ata un renglón a un artículo solo si es su único candidato y el artículo no le sirve a otro renglón.
  for (const paso of pasos) {
    const pendientes = renglones.map((r, i) => ({ r, i })).filter(({ i }) => !out[i]);
    const candidatos = pendientes.map(({ r, i }) => ({ i, xs: libres().filter((x) => paso(r, x)) }));
    for (const { i, xs } of candidatos) {
      if (xs.length !== 1) continue;
      if (candidatos.filter((c) => c.xs.includes(xs[0])).length !== 1) continue;
      out[i] = xs[0].a;
    }
  }
  const sinAtar = renglones.map((_, i) => i).filter((i) => !out[i]);
  if (sinAtar.length === 1 && libres().length === 1) out[sinAtar[0]] = libres()[0].a;
  return out;
}

// Los renglones que quedaron sin su artículo de ClickUp se vuelven a atar con lo que ya está guardado (los artículos que
// guardó Producción, tabla `produccion`, y las fichas), sin consultar Finnegans ni ClickUp. Aviso de Rodrigo del
// 17/11/2026: los pedidos leídos antes de atar por la ficha seguían sin estado ni OC hasta la relectura de las 6 horas.
// Va al abrir el pedido y en las tandas de mantenimiento (reatarPendientes).
export async function reatarRenglones(db: D1Database, recordId: number) {
  const [lis, prod] = await db.batch([
    db.prepare(`SELECT li.id, li.code, li.description, li.quantity, li.clickup_task FROM line_items li WHERE li.record_id = ? ORDER BY li.position`).bind(recordId),
    db.prepare(`SELECT task_id, pdv_task, nombre, codigo, cantidad, estado FROM produccion WHERE es_pdv = 0 AND record_id = ? ORDER BY rowid`).bind(recordId),
  ]);
  const renglones = lis.results as Array<{ id: number; code: string | null; description: string | null; quantity: number | null; clickup_task: string | null }>;
  const sueltos = renglones.filter((r) => !r.clickup_task);
  if (!sueltos.length) return 0;
  const atadas = new Set(renglones.map((r) => r.clickup_task).filter(Boolean));
  const filas = (prod.results as Array<{ task_id: string; pdv_task: string; nombre: string; codigo: string | null; cantidad: number | null; estado: string }>)
    .filter((a) => !atadas.has(a.task_id));
  if (!filas.length) return 0;
  const arts: Articulo[] = filas.map((a) => ({ task_id: a.task_id, name: a.nombre, code: a.codigo, quantity: a.cantidad, status: a.estado }));
  const asignados = await articulosDeRenglones(db, sueltos.map((r) => ({ code: r.code ?? undefined, desc: r.description ?? undefined, cantidad: r.quantity ?? undefined })), arts, filas[0].pdv_task);
  // Los que siguen sin atar por ser iguales entre sí (mismo SKU, cantidad y nombre): en el orden en que se armaron.
  const porOrden = atarPorOrden(sueltos.map((r, i) => ({ ...r, clickup_task: asignados[i]?.task_id ?? null })), filas);
  for (const [i, task] of porOrden) asignados[i] = arts.find((a) => a.task_id === task);
  const cambios = sueltos.flatMap((r, i) => (asignados[i] ? [db.prepare('UPDATE line_items SET clickup_task = ?, status = ? WHERE id = ? AND clickup_task IS NULL')
    .bind(asignados[i]!.task_id, asignados[i]!.status || null, r.id)] : []));
  if (cambios.length) await db.batch(cambios);
  // Los artículos que no tienen «Código:» toman el SKU del renglón: con el renglón atado, su talle puede ser otro.
  if (cambios.length) await recalcularTallesPdvs(db, [filas[0].pdv_task]);
  return cambios.length;
}

// Acotar los pedidos ANTES de buscar sus artículos. Avanzar incluso si ninguno tiene un artículo
// disponible o si el vínculo es ambiguo. En la próxima vuelta se reconsideran los cambios tardíos.
export async function reatarPendientes(db: D1Database, limite: number) {
  const tramo = 100;
  const { results } = await db.prepare(`WITH tramo AS MATERIALIZED (
      SELECT DISTINCT record_id FROM line_items INDEXED BY line_items_sin_articulo
      WHERE clickup_task IS NULL AND record_id > COALESCE(
        (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'reatar_cursor'), 0)
      ORDER BY record_id LIMIT ?
    )
    SELECT t.record_id, EXISTS (SELECT 1 FROM produccion pr WHERE pr.record_id = t.record_id AND pr.es_pdv = 0
      AND pr.task_id NOT IN (SELECT x.clickup_task FROM line_items x WHERE x.record_id = t.record_id AND x.clickup_task IS NOT NULL)
    ) AS pendiente FROM tramo t ORDER BY t.record_id`).bind(tramo).all<{ record_id: number; pendiente: number }>();
  let pedidos = 0, atados = 0, cursor = 0;
  for (const r of results) {
    cursor = r.record_id;
    if (!r.pendiente) continue;
    try {
      atados += await reatarRenglones(db, cursor);
    } catch (e) {
      // Con D1 saturada cortar toda la corrida. Los vínculos ya guardados no se pisan al retomar.
      if (e instanceof Sobrecarga || esSobrecargaD1(e)) throw e;
      console.error('productos: reatar', cursor, (e as Error).message);
    }
    if (++pedidos >= limite) break;
  }
  const mas = results.length === tramo || cursor !== (results.at(-1)?.record_id ?? 0);
  await db.prepare(`INSERT INTO settings (key, value) VALUES ('reatar_cursor', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value <> excluded.value`)
    .bind(String(mas ? cursor : 0)).run();
  return { pedidos, atados, mas };
}

// La ficha de cada producto (nombre, descripción y foto), si no se leyó en los últimos 30 días.
async function fichas(env: Env, token: string, all: Array<string | null | undefined>, b: Budget) {
  const db = env.DB;
  const codes = [...new Set(all.filter(Boolean) as string[])];
  if (codes.length) {
    const { results } = await db.prepare('SELECT code FROM products WHERE checked_at >= ? AND code IN (SELECT value FROM json_each(?))')
      .bind(new Date(Date.now() - FICHA_DIAS * 86_400_000).toISOString(), JSON.stringify(codes)).all<{ code: string }>();
    const known = new Set(results.map((r) => r.code));
    for (const code of codes.filter((c) => !known.has(c))) {
      const f = await finnegansProducto(env, token, code, b).catch((e) => { if (e instanceof OutOfBudget) throw e; return null; });
      // El tipo (producto o servicio) sale del rubro de la ficha o de la lista de códigos de cobro (servicios.ts).
      const rubro = f?.ProductoRubroCodigo?.trim() || null;
      await db.prepare('INSERT OR REPLACE INTO products (code, name, description, image_url, rubro, tipo, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(code, f?.Nombre?.trim() || null, limpiarTextoWeb(f?.Descripcion), /^https?:\/\//.test(f?.ProductoImagen ?? '') ? f!.ProductoImagen : null,
          rubro, tipoPorDefecto(code, rubro), new Date().toISOString()).run();
    }
  }
}

export async function orderProducts(env: Env, recordId: number, props: Record<string, unknown>, opts: { refresh?: boolean; budget?: Budget } = {}) {
  const db = env.DB;
  const pedido = typeof props.pedido_finnegans === 'string' && /PEDVTA/i.test(props.pedido_finnegans) ? props.pedido_finnegans : null;
  const taskId = String(props.url_clickup ?? '').match(/\/t\/([A-Za-z0-9]+)/)?.[1] ?? null;
  const configured = !!(env.FINNEGANS_CLIENT_ID && env.FINNEGANS_CLIENT_SECRET);
  const canRead = (pedido && configured) || (taskId && !!env.CLICKUP_TOKEN);
  let sync = await db.prepare(`SELECT fetched_at, error, source, talles_v,
      EXISTS (SELECT 1 FROM line_items li WHERE li.record_id = s.record_id AND li.clickup_task IS NULL) AS sueltos
    FROM line_item_sync s WHERE s.record_id = ?`).bind(recordId)
    .first<{ fetched_at: string; error: string | null; source: string | null; talles_v?: number; sueltos?: number }>();
  // Si la última vez falló, se reintenta a los 10 minutos.
  const stale = !sync || opts.refresh || Date.now() - Date.parse(sync.fetched_at) > (sync.error ? 10 * 60_000 : RENGLONES_HORAS * 3600_000);
  // Cómo estaban los renglones (con su artículo) antes de releerlos: para ver qué se sacó o se sumó en Finnegans
  // (cambiosFinnegans.ts). La primera lectura no compara con nada; si la anterior falló, quedaron los de antes y se comparan.
  let antes: RenglonAntes[] = [];
  let releido: string | null = null;
  if (canRead && stale) {
    if (sync) antes = (await db.prepare('SELECT code, description, quantity, clickup_task FROM line_items WHERE record_id = ?').bind(recordId).all<RenglonAntes>()).results;
    let error: string | null = null;
    let source: string | null = null;
    let cortado = false;
    try { source = await refresh(env, recordId, pedido, taskId, opts.budget ?? Budget.of(env)); } catch (e) {
      // Si se acabó el tope de consultas a mitad de camino, el pedido queda pendiente (no se marca como leído).
      if (e instanceof OutOfBudget) cortado = true; else error = (e as Error).message;
    }
    if (cortado) { if (opts.budget) throw new OutOfBudget(); }
    else {
      sync = { fetched_at: new Date().toISOString(), error, source, talles_v: 0 };
      if (!error) releido = source;
      await db.prepare('INSERT OR REPLACE INTO line_item_sync (record_id, fetched_at, error, source) VALUES (?, ?, ?, ?)').bind(recordId, sync.fetched_at, error, source).run();
      // El talle de cada renglón recién leído (talles.ts), antes del aviso de notas: una nota escrita en otro talle del
      // mismo producto también avisa.
      if (!error) { await recalcularTallesPedidos(db, [recordId]); sync.talles_v = TALLES_VERSION; }
      // Recién ahora se sabe qué artículos del PDV son un servicio: si sin ellos el pedido queda en otra etapa (un adicional
      // lo tenía en «Entregado parcial»), se vuelve a calcular (servicios.ts). También con los PDV nacidos en el Hub, sin tarea de ClickUp.
      // Uno ya entregado no se toca: releerlo no lo hace retroceder.
      if (!error) {
        const s = await estadosSinServicios(db, recordId);
        const etapa = s.conServicios && s.estados.length ? generalStage(s.estados) : null;
        if (etapa && etapa !== props.hs_pipeline_stage && props.hs_pipeline_stage !== STAGE.entregado) {
          await recalcularPorServicios(env, { ...(await systemCtx(env)), source: 'crm', sourceDetail: 'Un renglón del pedido es un servicio' }, recordId, taskId)
            .catch((e) => console.error('productos: etapa sin servicios', recordId, (e as Error).message));
        }
      }
      // Si algún producto tiene notas de Producción («ojo», «no recomendado»), el aviso a la vendedora y a Producción
      // (notasproducto.ts; uno solo por persona, pedido y SKU).
      if (!error) await avisarNotasDelPedido(db, recordId).catch((e) => console.error('notas de producto: aviso', recordId, (e as Error).message));
    }
  }
  // Si todo estaba vinculado, ahorrar las dos lecturas de la tanda. Al releer pueden entrar productos nuevos.
  if (sync?.sueltos !== 0 || (canRead && stale)) {
    await reatarRenglones(db, recordId).catch((e) => console.error('productos: reatar', recordId, (e as Error).message));
  }
  // Releído de Finnegans: los productos que se sacaron o se sumaron después de armado el PDV (cambiosFinnegans.ts).
  if (releido === 'finnegans' && antes.length) {
    await revisarCambiosFinnegans(env, recordId, antes).catch((e) => console.error('productos: cambios en Finnegans', recordId, (e as Error).message));
  }
  // El talle de cada renglón y los talles que van juntos (talles.ts), si se leyeron de nuevo o cambiaron las reglas.
  if (sync && (sync.talles_v ?? 0) < TALLES_VERSION) await recalcularTallesPedidos(db, [recordId]).catch((e) => console.error('productos: talles', recordId, (e as Error).message));
  const clave = clavePedido(props.pedido_finnegans);
  const [renglones, cot] = await db.batch([
    db.prepare(`SELECT li.position, li.code, li.description, li.quantity, li.unit_price, li.discount, li.tax_included, li.currency,
        li.name AS li_name, li.status, li.clickup_task, li.talle, li.grupo_talle, p.name, p.description AS product_description, ${TIPO_SQL()} AS tipo,
        so.image_url AS foto_cot, p.image_url AS foto_fin, sk.image_url AS foto_sku, pf.at AS foto_propia
      FROM line_items li LEFT JOIN products p ON p.code = li.code ${FOTO_STP('?')} ${FOTO_PROPIA} WHERE li.record_id = ? ORDER BY li.position`).bind(clave, recordId),
    db.prepare('SELECT sku, nombre, cantidades, image_url FROM stp_items WHERE pedido = ? ORDER BY pos').bind(clave ?? ''),
  ]);
  const results = renglones.results as Array<{ position: number; code: string | null; description: string | null; quantity: number | null; unit_price: number | null; discount: number; tax_included: number; currency: string | null;
    li_name: string | null; status: string | null; clickup_task: string | null; name: string | null; product_description: string | null; tipo: 'producto' | 'servicio';
    foto_cot: string | null; foto_fin: string | null; foto_sku: string | null; foto_propia: string | null; talle: string | null; grupo_talle: string | null }>;
  const { fotos, sueltas } = fotosDeRenglones(results, cot.results as StpItem[]);
  // Producción: quién tiene asignado cada artículo en ClickUp (y el PDV entero).
  const prod = await produccionDePedido(db, recordId);
  // El color de cada estado, el mismo que en ClickUp.
  const estados = results.some((r) => r.status) ? await estadosPec(db) : [];
  // Las notas de Producción de cada SKU (notasproducto.ts): qué pasó con este producto en otras ventas.
  const notas = await resumenNotas(db, results.map((r) => ({ sku: r.code, raiz: raizTalle(r.code, r.talle, r.grupo_talle) })));
  // Las órdenes de compra de Finnegans de cada producto, por su código o elegidas a mano en Producción (ordenescompra.ts).
  const ocs = (await ocsDePedidos(db, [recordId])).get(recordId);
  // Un servicio (envío, setup, un adicional) no se produce: va sin estado de producción ni asignados (servicios.ts).
  const { tareas: sinLogo, renglones: renglonesSinLogo } = await sinLogoDe(db, [recordId]);
  const generico = (r: { code: string | null }) => esGenericoSku(r.code);
  const items = results.map((r, i) => ({
    // En un SKU genérico el nombre es lo que escribió la vendedora en el renglón (si no escribió nada, el de la ficha) y, en vez
    // de la descripción, el tipo de genérico corto y con su color (genericos.ts).
    ...(generico(r) ? { code: r.code, name: nombreDeRenglon({ code: r.code, ficha: r.name, li_name: r.li_name, description: r.description }), description: null, generico: tipoGenerico(r.code, r.name) }
      : { code: r.code, name: r.name ?? r.li_name ?? r.code ?? 'Producto', // Las fichas copiadas de WordPress traen «[vc_row]…» o HTML (textoweb.ts); también las ya guardadas.
        description: limpiarTextoWeb(r.description) ?? limpiarTextoWeb(r.product_description) }),
    image_url: fotos[i], tipo: r.tipo,
    status: r.tipo === 'servicio' ? null : r.status, clickup_task: r.clickup_task,
    // El SKU, si puede llevar notas (los genéricos no), y el resumen de sus notas vigentes.
    sku: r.tipo !== 'servicio' && admiteNotas(r.code) ? skuDe(r.code) : null, notas: r.tipo !== 'servicio' ? notas.get(skuDe(r.code)) ?? null : null,
    asignados: (r.tipo !== 'servicio' && r.clickup_task && prod?.porTarea.get(r.clickup_task)) || [],
    oc: r.tipo !== 'servicio' ? ocsDeProducto(ocs, r.code, r.clickup_task) : [],
    status_color: estados.find((e) => e.status === String(r.status ?? '').toLowerCase().trim())?.color ?? null,
    quantity: r.quantity, unit_price: r.unit_price, discount: r.discount, tax_included: !!r.tax_included, currency: r.currency ?? 'ARS',
    subtotal: r.quantity != null && r.unit_price != null ? Math.round(r.quantity * r.unit_price * (1 - r.discount / 100) * 100) / 100 : null,
    // Una prenda en varios talles (talles.ts): su talle y la clave que comparten los talles del mismo producto.
    talle: r.tipo !== 'servicio' ? r.talle : null, grupo: r.tipo !== 'servicio' ? r.grupo_talle : null,
    // Se entrega liso (sinLogo.ts).
    sin_logo: r.tipo !== 'servicio' && renglonesSinLogo.has(claveRenglon(recordId, r.position)),
    // Un artículo de Producción que no está en el pedido de Finnegans (abajo).
    sin_renglon: false,
    quitado_fin: null as string | null,
    boceto: null as Boceto | null,   // si Producción lo tiene en marcha sin boceto aprobado: falta o para_aprobar
  }));
  // Producción se maneja en el Hub (tabla `produccion`; ClickUp quedó congelado desde el 09/12/2026): el estado de cada
  // producto es el de Producción, no el que se leyó de ClickUp al traer los renglones (aviso de Rodrigo del 17/12/2026: la
  // B52 decía «Entregados» en el pedido y «Listo para entregar» en Producción). Y los artículos de Producción que no tienen
  // renglón en el pedido de Finnegans también van, sin precio: el pedido muestra todos sus productos, entregados incluidos.
  const enProd = (await db.prepare(`SELECT p.task_id, p.pdv_task, p.nombre, p.codigo, p.cantidad, p.estado, p.quitado_fin, f.image_url, f.name AS ficha, pf.at AS foto_propia
      FROM produccion p LEFT JOIN products f ON f.code = p.codigo LEFT JOIN produccion_foto pf ON pf.task_id = p.task_id
      WHERE p.record_id = ? AND p.es_pdv = 0 AND p.kit_task IS NULL ORDER BY p.orden, p.task_id`).bind(recordId)
    .all<{ task_id: string; pdv_task: string; nombre: string; codigo: string | null; cantidad: number | null; estado: string; quitado_fin: string | null; image_url: string | null; ficha: string | null; foto_propia: string | null }>()).results;
  const estadoProd = new Map(enProd.map((a) => [a.task_id, a.estado]));
  const colorDe = async (status: string | null) => {
    if (!status) return null;
    if (!estados.length) estados.push(...await estadosPec(db));
    return estados.find((e) => e.status === status.toLowerCase().trim())?.color ?? null;
  };
  for (const it of items) {
    const e = it.tipo !== 'servicio' && it.clickup_task ? estadoProd.get(it.clickup_task) : undefined;
    if (e && e !== it.status) { it.status = e; it.status_color = await colorDe(e); }
  }
  // Solo si cada producto del pedido ya tiene su artículo: si queda un renglón sin atar, un artículo suelto puede ser ese
  // mismo producto (con otro nombre o cantidad) y saldría dos veces.
  const atadas = new Set(items.map((it) => it.clickup_task).filter(Boolean));
  const todosAtados = items.every((it) => it.tipo === 'servicio' || !!it.clickup_task);
  const sinRenglon = !todosAtados ? [] : enProd.filter((a) => !atadas.has(a.task_id) && !ANULADOS.includes(a.estado.toLowerCase().trim()));
  const notasSueltas = sinRenglon.length ? await resumenNotas(db, sinRenglon.map((a) => ({ sku: a.codigo, raiz: raizTalle(a.codigo, null, null) }))) : new Map();
  for (const a of sinRenglon) {
    items.push({
      code: a.codigo, name: a.nombre || a.ficha || a.codigo || 'Producto', description: null, image_url: a.foto_propia ? urlFotoPropia(a.task_id, a.foto_propia) : a.image_url, tipo: 'producto',
      status: a.estado || null, clickup_task: a.task_id, sku: admiteNotas(a.codigo) ? skuDe(a.codigo) : null, notas: notasSueltas.get(skuDe(a.codigo)) ?? null,
      asignados: prod?.porTarea.get(a.task_id) ?? [], oc: ocsDeProducto(ocs, a.codigo, a.task_id), status_color: await colorDe(a.estado),
      quantity: a.cantidad, unit_price: null, discount: 0, tax_included: false, currency: items[0]?.currency ?? 'ARS', subtotal: null,
      talle: null, grupo: null, sin_logo: sinLogo.has(a.task_id), sin_renglon: true,
      // Se sacó del pedido en Finnegans y Producción todavía no lo anuló (cambiosFinnegans.ts).
      quitado_fin: a.quitado_fin ?? null, boceto: null,
    });
  }
  // El boceto que falta, como en Producción: así la comercial ve en el pedido por qué producto le avisaron.
  const abiertos = enProd.filter((a) => !/^(listo para|entregados|anulad|cancelad)/i.test(a.estado));
  if (abiertos.length) {
    const bocetos = await bocetosDePdvs(db, [...new Set(abiertos.map((a) => a.pdv_task))]);
    const ids = new Set(abiertos.map((a) => a.task_id));
    for (const it of items) {
      const b = it.clickup_task && ids.has(it.clickup_task) ? bocetos.get(it.clickup_task)?.boceto : null;
      if (b && b !== 'sin_dato' && sinBoceto(b)) it.boceto = b;
    }
  }
  // Los talles de cada producto juntos (donde va el primero), en el orden de los talles; y el nombre del producto sin el talle.
  // Lo que Producción no movió se ve con el estado del pedido en ventas, como en la pantalla Producción (estadoVentas.ts).
  for (const it of items) if (it.status) {
    const e = estadoVisible(it.status, props.hs_pipeline_stage as string | null, props.unidad_de_negocio as string | null);
    if (e !== it.status) { it.status = e; it.status_color = colorVisible(e, estados); }
  }
  const pos = new Map<string, number>();
  items.forEach((it, i) => { if (it.grupo && !pos.has(it.grupo)) pos.set(it.grupo, i); });
  const ordenados = items.map((it, i) => ({ it, i })).sort((a, b) => (a.it.grupo ? pos.get(a.it.grupo)! : a.i) - (b.it.grupo ? pos.get(b.it.grupo)! : b.i)
    || compararTalles(talleCanonico(a.it.talle), talleCanonico(b.it.talle)) || a.i - b.i).map((x) => x.it);
  const grupos: Record<string, { nombre: string }> = {};
  for (const it of ordenados) if (it.grupo && !grupos[it.grupo]) grupos[it.grupo] = { nombre: nombreSinTalle(it.name) };
  return {
    grupos,
    pedido, configured, clickup: !!taskId, source: sync?.source ?? null, fetched_at: sync?.fetched_at ?? null, error: sync?.error ?? null, items: ordenados,
    produccion: prod ? { asignados: prod.asignados, listos: prod.listos, total: prod.total } : null,
    // Las fotos de la cotización que no quedaron en ningún producto (solo si a alguno le falta foto).
    cotizacion_fotos: items.length && items.every((i) => i.image_url) ? [] : sueltas,
    total: items.reduce((t, i) => t + (i.subtotal ?? 0), 0), currency: items[0]?.currency ?? 'ARS', tax_included: items.some((i) => i.tax_included),
  };
}

// ---------- Productos de todos los pedidos (para las miniaturas de las tarjetas del tablero) ----------

// Los artículos de Producción que no cuentan: anulados o cancelados.
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const ENTREGADO = '1237498998';

// Pedidos cuyos productos todavía no se leyeron (o, si siguen activos, hace más de un día; si falló, hace más de 10
// minutos). Primero los que nunca se leyeron y los activos. Los anulados no.
const PENDIENTES_WHERE = `r.object_type = 'order' AND r.archived = 0
      AND (json_extract(r.props, '$.pedido_finnegans') IS NOT NULL OR json_extract(r.props, '$.url_clickup') IS NOT NULL)
      AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?1
      AND (s.record_id IS NULL OR (s.error IS NOT NULL AND s.fetched_at < ?2)
        OR (COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?3 AND s.fetched_at < ?4))`;
const pendientesBinds = () => [ANULADO, new Date(Date.now() - 10 * 60_000).toISOString(), ENTREGADO, new Date(Date.now() - 24 * 3600_000).toISOString()];

// Una tanda: tantos pedidos como entren en el tope de consultas de esta corrida (scripts/pedidos-totales.mjs la llama en
// vueltas hasta que no quedan pendientes).
export async function cargarProductosPendientes(env: Env, limit = 25) {
  const b = Budget.of(env);
  const db = env.DB;
  const { results } = await db.prepare(`SELECT r.id, r.props FROM records r LEFT JOIN line_item_sync s ON s.record_id = r.id WHERE ${PENDIENTES_WHERE}
    ORDER BY (s.record_id IS NULL) DESC, (COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') != ?3) DESC, r.updated_at DESC LIMIT ?5`)
    .bind(...pendientesBinds(), limit).all<{ id: number; props: string }>();
  let leidos = 0;
  for (const r of results) {
    if (b.left() < 12) break;   // un pedido puede pedir varias fichas de producto: no se empieza si no alcanza
    const t0 = new Date().toISOString();
    let res;
    try { res = await orderProducts(env, r.id, JSON.parse(r.props), { refresh: true, budget: b }); } catch (e) { if (e instanceof OutOfBudget) break; throw e; }
    // Si no había de dónde leerlo (sin pedido de Finnegans ni PDV de ClickUp utilizables), queda como revisado igual.
    if (!res.fetched_at || res.fetched_at < t0) {
      await db.prepare(`INSERT INTO line_item_sync (record_id, fetched_at, error, source) VALUES (?, ?, NULL, NULL)
        ON CONFLICT(record_id) DO UPDATE SET fetched_at = excluded.fetched_at`).bind(r.id, new Date().toISOString()).run();
    }
    leidos++;
  }
  const quedan = await db.prepare(`SELECT COUNT(*) AS n FROM records r LEFT JOIN line_item_sync s ON s.record_id = r.id WHERE ${PENDIENTES_WHERE}`)
    .bind(...pendientesBinds()).first<{ n: number }>();
  return { leidos, quedan: quedan?.n ?? 0 };
}

// ---------- Fotos del registro de cotizaciones del STP ----------
// La que eligió la vendedora al cotizar, por pedido de Finnegans y SKU, y la de cada SKU para los demás pedidos (tabla
// stp_imagenes, la carga scripts/stp-imagenes.mjs). Qué foto va en cada producto lo decide fotosDeRenglones.
const FOTO_STP = (pedido: string) => `LEFT JOIN stp_imagenes so ON so.pedido = ${pedido} AND so.sku = UPPER(TRIM(li.code))
    LEFT JOIN stp_imagenes sk ON sk.pedido = '' AND sk.sku = UPPER(TRIM(li.code))
      AND UPPER(TRIM(li.code)) NOT LIKE '%!_GE!_%' ESCAPE '!' AND UPPER(TRIM(li.code)) NOT LIKE '%!_GE' ESCAPE '!'`;
// La foto que alguien cargó en el Hub para ese producto de ese pedido (tabla produccion_foto, por artículo de Producción): le
// gana a todas las de afuera, que se siguen actualizando solas abajo sin pisarla. Sacarla vuelve a la de siempre.
const FOTO_PROPIA = 'LEFT JOIN produccion_foto pf ON pf.task_id = li.clickup_task';
export const urlFotoPropia = (tarea: string, at: string) => `/api/produccion/${encodeURIComponent(tarea)}/foto?v=${encodeURIComponent(at)}`;
const PEDIDO_DE_R = "NULLIF(UPPER(TRIM(json_extract(r.props, '$.pedido_finnegans'))), '')";

// Los productos manuales comparten un SKU genérico («PICPS_GE_6000», «PS_GE_2000»): un mismo código es vasos, naipes y
// paletas en el mismo pedido, así que ni la foto de ese SKU en la cotización ni la de otras cotizaciones sirven.
const esGenerico = (code: string | null) => /_GE(_|$)/i.test(code ?? '');
// Las palabras que nombran el producto: sin acentos, en singular, sin códigos de modelo, colores ni las palabras del nombre
// de los genéricos («Vasos» → {VASO}; «Vaso Térmico Negro 500ML» → {VASO, TERMICO}). La misma idea que _palabras del tablero.
const PAL_NO = new Set(['NEGRO', 'NEGRA', 'BLANCO', 'BLANCA', 'AZUL', 'ROJO', 'ROJA', 'VERDE', 'GRIS', 'AMARILLO', 'NARANJA', 'VIOLETA',
  'ROSA', 'MARRON', 'BEIGE', 'CELESTE', 'NATURAL', 'COLOR', 'COLORE', 'ALGODON', 'POLIESTER', 'ACERO', 'INOXIDABLE', 'PLASTICO', 'METAL',
  'METALICO', 'ALUMINIO', 'CUERO', 'MADERA', 'VIDRIO', 'TELA', 'PARA', 'LOGO', 'PERSONALIZADO', 'PERSONALIZADA', 'ESTAMPADO', 'BORDADO',
  'IMPRESION', 'SERVICIO', 'PRODUCTO', 'MODELO', 'TALLE', 'COMBINADO', 'COMBINADA', 'UNIDAD', 'PACK', 'MARINO', 'CLARO', 'OSCURO',
  'PRODUCCION', 'SIMPLE', 'HOGAR', 'TIEMPO', 'LIBRE', 'GENERICO', 'GENERICA', 'CON', 'SIN', 'DESDE', 'HASTA']);
export function palabras(...textos: Array<string | null | undefined>) {
  const out = new Set<string>();
  for (const t of textos) {
    for (let w of String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-Z0-9]+/)) {
      if (w.length < 4 || !/^[A-Z]+$/.test(w)) continue;
      if (w.endsWith('S') && w.length > 4) w = w.slice(0, -1);
      if (!PAL_NO.has(w)) out.add(w);
    }
  }
  return out;
}

export interface StpItem { sku: string; nombre: string; cantidades: string; image_url: string }
interface RenglonFoto { code: string | null; description: string | null; quantity: number | null; li_name: string | null; name: string | null;
  foto_cot: string | null; foto_fin: string | null; foto_sku: string | null; clickup_task?: string | null; foto_propia?: string | null }
// La foto de cada renglón del pedido: la que alguien cargó en el Hub (foto_propia) o, si no, en este orden:
//   1. la de su SKU en la cotización del pedido (si el SKU es genérico, solo si la cotización tiene un único producto con él);
//   2. la de su ficha en Finnegans, si el código no es genérico;
//   3. la del producto de la cotización con el mismo nombre (las palabras de la descripción del renglón, o de su nombre si
//      el código no es genérico); si empatan, el de la cantidad más parecida;
//   4. la del producto de la cotización con la misma cantidad, si es uno solo;
//   5. la de su SKU en otras cotizaciones (nunca para los genéricos).
// Cada producto de la cotización se usa una sola vez. `sueltas`: las fotos de la cotización que no quedaron en ningún renglón.
export function fotosDeRenglones(renglones: RenglonFoto[], cot: StpItem[]) {
  const libres = cot.map((c, i) => ({ i, sku: c.sku.toUpperCase(), pal: palabras(c.nombre), cant: cantidadesDe(c.cantidades), url: c.image_url }));
  const usados = new Set<number>();
  const tomar = (k: number) => { usados.add(k); return libres[k].url; };
  const porSku = (code: string | null) => libres.filter((c) => c.sku === (code ?? '').trim().toUpperCase());
  const fotos: Array<string | null> = renglones.map(() => null);
  // 1. Por SKU en la cotización del pedido.
  renglones.forEach((r, i) => {
    if (!r.foto_cot) return;
    const mismos = porSku(r.code);
    if (esGenerico(r.code) && mismos.length > 1) return;
    fotos[i] = r.foto_cot;
    const c = mismos.find((x) => !usados.has(x.i) && x.url === r.foto_cot) ?? mismos.find((x) => !usados.has(x.i));
    if (c) usados.add(c.i);
  });
  // 2. La ficha de Finnegans (la de un genérico, si tiene, va después del cruce por nombre).
  renglones.forEach((r, i) => { if (!fotos[i] && r.foto_fin && !esGenerico(r.code)) fotos[i] = r.foto_fin; });
  const dif = (q: number | null, cant: number[]) => (q == null || !cant.length ? Infinity : Math.min(...cant.map((c) => Math.abs(c - q) / Math.max(c, q, 1))));
  // 3. Por nombre: primero los renglones con más palabras en común (el cruce más seguro).
  const candidatos: Array<{ i: number; k: number; comunes: number; d: number }> = [];
  renglones.forEach((r, i) => {
    if (fotos[i]) return;
    const pal = palabras(r.description, r.li_name, esGenerico(r.code) ? null : r.name);
    for (const c of libres) {
      const comunes = [...c.pal].filter((w) => pal.has(w)).length;
      if (comunes) candidatos.push({ i, k: c.i, comunes, d: dif(r.quantity, c.cant) });
    }
  });
  candidatos.sort((a, b) => b.comunes - a.comunes || a.d - b.d);
  for (const c of candidatos) if (!fotos[c.i] && !usados.has(c.k)) fotos[c.i] = tomar(c.k);
  renglones.forEach((r, i) => { if (!fotos[i] && r.foto_fin) fotos[i] = r.foto_fin; });
  // 4. Por cantidad: solo si un único producto libre de la cotización tiene esa cantidad.
  renglones.forEach((r, i) => {
    if (fotos[i] || r.quantity == null) return;
    const iguales = libres.filter((c) => !usados.has(c.i) && c.cant.includes(r.quantity!));
    if (iguales.length === 1) fotos[i] = tomar(iguales[0].i);
  });
  // 5. La del SKU en otras cotizaciones.
  renglones.forEach((r, i) => { if (!fotos[i] && r.foto_sku && !esGenerico(r.code)) fotos[i] = r.foto_sku; });
  const puestas = new Set(fotos);
  const sueltas = [...new Set(libres.filter((c) => !usados.has(c.i) && !puestas.has(c.url)).map((c) => c.url))];
  // Recién al final, así cambiar la foto de un producto no le mueve la suya a los demás.
  return { fotos: renglones.map((r, i) => (r.foto_propia && r.clickup_task ? urlFotoPropia(r.clickup_task, r.foto_propia) : fotos[i])), sueltas };
}
function cantidadesDe(s: string) {
  try { const a = JSON.parse(s); return Array.isArray(a) ? a.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []; } catch { return []; }
}
const URL_OK = /^https?:\/\/[^\s"'<>]{4,600}$/;

export interface ImagenesEstado { recibidas: number; guardadas: number; borradas: number; pedidos: number; skus: number;
  productos?: { recibidos: number; pedidos: number; total: number }; at: string }

// {filas: [["PEDVTASTP - 31277", "SKU", "https://…"], ["", "SKU", "https://…"], …]}: pedido vacío es la foto del SKU; una
// fila sin foto borra la que había.
// {productos: [["PEDVTASTP - 31277", "SKU", "Nombre del producto", [100, 250], "https://…"], …]}: los productos de la cotización
// de cada pedido (tabla stp_items); los de cada pedido que llega reemplazan a los que tenía. ["PEDVTASTP - 31277"] solo, los borra.
// Los productos de un pedido tienen que venir en el mismo envío. Puede venir uno solo de los dos.
export async function aplicarImagenes(env: Env, body: { filas?: unknown; productos?: unknown }): Promise<ImagenesEstado> {
  if (!Array.isArray(body?.filas) && !Array.isArray(body?.productos)) {
    throw new HttpError(400, 'Falta filas: [["PEDVTASTP - 31277", "SKU", "https://…"], …] o productos: [["PEDVTASTP - 31277", "SKU", "Nombre", [100], "https://…"], …].');
  }
  const filas = new Map<string, [string, string, string]>();
  for (const f of (Array.isArray(body.filas) ? body.filas : []) as unknown[]) {
    if (!Array.isArray(f)) continue;
    const pedido = f[0] ? clavePedido(f[0]) : '';
    const sku = String(f[1] ?? '').trim().toUpperCase();
    const url = String(f[2] ?? '').trim();
    if (pedido === null || !sku || sku.length > 120 || (url && !URL_OK.test(url))) continue;
    filas.set(`${pedido}|${sku}`, [pedido, sku, url]);
  }
  // Los productos, agrupados por pedido (en el orden en que llegan).
  const productos = new Map<string, Array<[string, number, string, string, string, string]>>();
  for (const f of (Array.isArray(body.productos) ? body.productos : []) as unknown[]) {
    if (!Array.isArray(f)) continue;
    const pedido = clavePedido(f[0]);
    if (!pedido) continue;
    const lista = productos.get(pedido) ?? [];
    productos.set(pedido, lista);
    const sku = String(f[1] ?? '').trim().toUpperCase();
    const url = String(f[4] ?? '').trim();
    if (!sku || sku.length > 120 || !URL_OK.test(url)) continue;
    const cant = (Array.isArray(f[3]) ? f[3] : [f[3]]).map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 20);
    lista.push([pedido, lista.length, sku, String(f[2] ?? '').trim().slice(0, 200), JSON.stringify(cant), url]);
  }
  const db = env.DB;
  const guardar = [...filas.values()].filter((f) => f[2]);
  const borrar = [...filas.values()].filter((f) => !f[2]);
  const tandas = [];
  for (let i = 0; i < guardar.length; i += 1000) {
    tandas.push(db.prepare(`INSERT INTO stp_imagenes (pedido, sku, image_url)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?) WHERE true
      ON CONFLICT(pedido, sku) DO UPDATE SET image_url = excluded.image_url`).bind(JSON.stringify(guardar.slice(i, i + 1000))));
  }
  if (borrar.length) {
    tandas.push(db.prepare(`DELETE FROM stp_imagenes WHERE (pedido, sku) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`)
      .bind(JSON.stringify(borrar)));
  }
  const pedidos = [...productos.keys()];
  for (let i = 0; i < pedidos.length; i += 1000) {
    tandas.push(db.prepare('DELETE FROM stp_items WHERE pedido IN (SELECT value FROM json_each(?))').bind(JSON.stringify(pedidos.slice(i, i + 1000))));
  }
  const items = [...productos.values()].flat();
  for (let i = 0; i < items.length; i += 1000) {
    tandas.push(db.prepare(`INSERT INTO stp_items (pedido, pos, sku, nombre, cantidades, image_url)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'),
        json_extract(value, '$[5]') FROM json_each(?)`).bind(JSON.stringify(items.slice(i, i + 1000))));
  }
  if (tandas.length) await db.batch(tandas);
  const [n, m] = await db.batch([
    db.prepare("SELECT COALESCE(SUM(pedido != ''), 0) AS pedidos, COALESCE(SUM(pedido = ''), 0) AS skus FROM stp_imagenes"),
    db.prepare('SELECT COUNT(*) AS total FROM stp_items'),
  ]);
  const nn = n.results[0] as { pedidos: number; skus: number } | undefined;
  const estado: ImagenesEstado = { recibidas: Array.isArray(body.filas) ? body.filas.length : 0, guardadas: guardar.length, borradas: borrar.length,
    pedidos: nn?.pedidos ?? 0, skus: nn?.skus ?? 0, at: new Date().toISOString() };
  if (Array.isArray(body.productos)) {
    estado.productos = { recibidos: items.length, pedidos: pedidos.length, total: (m.results[0] as { total: number } | undefined)?.total ?? 0 };
  }
  // El estado de los productos se guarda aparte, para que un envío de solo filas no lo pise.
  await db.batch([
    ...(Array.isArray(body.filas) ? [db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('imagenes_stp', ?)").bind(JSON.stringify({ ...estado, productos: undefined }))] : []),
    ...(estado.productos ? [db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('imagenes_stp_productos', ?)").bind(JSON.stringify({ ...estado.productos, at: estado.at }))] : []),
  ]);
  return estado;
}

// Las dos consultas de las miniaturas, para los pedidos que devuelve `ids` (una subconsulta con sus parámetros): así el
// tablero las pide en el mismo viaje a la base que las tarjetas. La segunda trae los renglones de cada pedido ('li'), los
// productos de su cotización en el STP ('it') y las fotos de la cotización por SKU ('so'); armarFotos les pone foto con
// fotosDeRenglones, igual que el panel de productos (aviso de Rodrigo del 7/11/2026: la tarjeta mostraba también las
// opciones cotizadas que el cliente no pidió).
export function fotosSql(db: D1Database, ids: string, binds: unknown[]) {
  const conIds = `WITH ids(id) AS (${ids})`;   // usada varias veces, SQLite la calcula una sola
  return [
    db.prepare(`${conIds} SELECT * FROM (SELECT r.id AS record_id, (SELECT COUNT(DISTINCT ${RENGLON_SQL}) FROM line_items li WHERE li.record_id = r.id) AS n,
        (SELECT COUNT(*) FROM stp_imagenes s WHERE s.pedido = ${PEDIDO_DE_R}) AS n_stp,
        (SELECT COUNT(*) FROM stp_items s WHERE s.pedido = ${PEDIDO_DE_R}) AS n_items
      FROM records r WHERE r.id IN (SELECT id FROM ids)) WHERE n > 0 OR n_stp > 0 OR n_items > 0`).bind(...binds),
    db.prepare(`${conIds}
        SELECT 'li' AS k, li.record_id, li.position AS pos, li.code, li.description, li.quantity, li.name AS li_name, p.name,
          so.image_url AS foto_cot, p.image_url AS foto_fin, sk.image_url AS foto_sku, NULL AS cantidades, li.clickup_task, pf.at AS foto_propia
          FROM line_items li JOIN records r ON r.id = li.record_id LEFT JOIN products p ON p.code = li.code ${FOTO_STP(PEDIDO_DE_R)} ${FOTO_PROPIA}
          WHERE li.record_id IN (SELECT id FROM ids)
        UNION ALL
        SELECT 'it', r.id, s.pos, s.sku, NULL, NULL, NULL, s.nombre, s.image_url, NULL, NULL, s.cantidades, NULL, NULL
          FROM records r JOIN stp_items s ON s.pedido = ${PEDIDO_DE_R} WHERE r.id IN (SELECT id FROM ids)
        UNION ALL
        SELECT 'so', r.id, 0, s.sku, NULL, NULL, NULL, NULL, s.image_url, NULL, NULL, NULL, NULL, NULL
          FROM records r JOIN stp_imagenes s ON s.pedido = ${PEDIDO_DE_R} WHERE r.id IN (SELECT id FROM ids)
        ORDER BY 2, 1, 3`).bind(...binds),
  ];
}
// Un producto del pedido: el renglón o, si es un talle de una prenda, la prenda entera (talles.ts). Con boceto, si alguno
// de sus talles lo tiene.
const RENGLON_SQL = "COALESCE(li.grupo_talle, 'li' || li.id)";

// Lo adjunto de cada pedido, para los iconitos de abajo de la tarjeta: facturas, remitos y bocetos (cuántos de sus
// productos tienen al menos uno; el boceto va atado al código del producto o, si no tiene, a su nombre). Los renglones de
// servicio (servicios.ts) no cuentan como producto.
export interface Adjuntos {
  facturas: number; remitos: number; bocetos: number; con_boceto: number; productos: number;
  mensajes: number;   // de la conversación del pedido (conversacion.ts), sin el chat interno (eso va en el candado)
  // Producción (produccion.ts): quién lo tiene asignado en ClickUp y cuántos artículos están listos.
  produccion?: { asignados: Persona[]; listos: number; total: number };
}
export function adjuntosSql(db: D1Database, ids: string, binds: unknown[]) {
  return db.prepare(`WITH ids(id) AS (${ids}) SELECT r.id AS record_id,
      (SELECT COUNT(*) FROM files f WHERE f.record_id = r.id AND f.kind = 'factura') AS facturas,
      (SELECT COUNT(*) FROM remitos m WHERE m.record_id = r.id AND m.estado NOT IN ('descartado', 'duplicado')) AS remitos,
      (SELECT COUNT(*) FROM bocetos b WHERE b.record_id = r.id AND b.archived = 0) AS bocetos,
      (SELECT COUNT(DISTINCT ${RENGLON_SQL}) FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id = r.id AND ${TIPO_SQL()} != 'servicio'
        AND EXISTS (SELECT 1 FROM bocetos b WHERE b.record_id = r.id AND b.archived = 0 AND b.producto IN (li.code, li.name, p.name))) AS con_boceto,
      (SELECT COUNT(DISTINCT ${RENGLON_SQL}) FROM line_items li LEFT JOIN products p ON p.code = li.code WHERE li.record_id = r.id AND ${TIPO_SQL()} != 'servicio') AS productos,
      (SELECT COUNT(*) FROM mensajes ms WHERE ms.record_id = r.id AND ms.borrado_at IS NULL AND ms.interno = 0) AS mensajes${PRODUCCION_TARJETA_SQL}
    FROM records r WHERE r.id IN (SELECT id FROM ids)`).bind(...binds);
}
type FilaAdjuntos = Omit<Adjuntos, 'produccion'> & { record_id: number; prod_asignados: string | null; prod_total: number; prod_listos: number };
export function armarAdjuntos(rows: unknown[]) {
  return new Map((rows as FilaAdjuntos[]).map(({ record_id, prod_asignados, prod_total, prod_listos, ...a }) => {
    let asignados: Persona[] = [];
    try { asignados = JSON.parse(prod_asignados ?? '[]'); } catch { /* sin asignados */ }
    const produccion = prod_total || asignados.length ? { asignados, listos: prod_listos, total: prod_total } : undefined;
    return [record_id, { ...a, ...(produccion ? { produccion } : {}) } as Adjuntos];
  }));
}

// La foto de cada artículo de ClickUp (vista de Producción): la misma que tiene su producto en el pedido (fotosDeRenglones,
// como el panel de productos y la tarjeta). Va por el renglón del pedido atado a ese artículo; si el artículo no quedó
// atado a ningún renglón, por las palabras del nombre (primero los renglones del pedido, después los productos de su
// cotización del STP) y, si el pedido tiene un solo artículo sin foto y un solo producto con foto libre, esa.
export async function fotosDeArticulos(db: D1Database, arts: Array<{ task_id: string; record_id: number | null; nombre: string; cantidad: number | null }>) {
  const out = new Map<string, string>();
  const ids = [...new Set(arts.map((a) => a.record_id).filter((x): x is number => x != null))];
  if (!ids.length) return out;
  type Fila = RenglonFoto & { k: 'li' | 'it' | 'so'; record_id: number; cantidades: string | null; clickup_task: string | null; foto_cot: string | null };
  const filas = (await fotosSql(db, 'SELECT value FROM json_each(?)', [JSON.stringify(ids)])[1].all<Fila>()).results;
  const de = new Map<number, Fila[]>();
  for (const f of filas) { const l = de.get(f.record_id) ?? []; l.push(f); de.set(f.record_id, l); }
  const porPedido = new Map<number, typeof arts>();
  for (const a of arts) if (a.record_id != null) { const l = porPedido.get(a.record_id) ?? []; l.push(a); porPedido.set(a.record_id, l); }
  for (const [rid, suyos] of porPedido) {
    const fs = de.get(rid) ?? [];
    const lineas = fs.filter((f) => f.k === 'li');
    const items: StpItem[] = fs.filter((f) => f.k === 'it').map((f) => ({ sku: f.code ?? '', nombre: f.name ?? '', cantidades: f.cantidades ?? '[]', image_url: f.foto_cot ?? '' }));
    const { fotos } = lineas.length ? fotosDeRenglones(lineas, items) : { fotos: [] as Array<string | null> };
    // Lo que se puede asignar: cada renglón con su foto y, si no hay renglones, los productos de la cotización.
    const libres = [
      ...lineas.map((l, i) => ({ task: l.clickup_task, pal: palabras(l.description, l.li_name, l.name), url: fotos[i] })),
      ...(lineas.length ? [] : items.map((it) => ({ task: null as string | null, pal: palabras(it.nombre), url: it.image_url }))),
    ].filter((x): x is { task: string | null; pal: Set<string>; url: string } => !!x.url);
    const usadas = new Set<number>();
    for (const a of suyos) {
      const k = libres.findIndex((x) => x.task === a.task_id);
      if (k >= 0) { out.set(a.task_id, libres[k].url); usadas.add(k); }
    }
    const faltan = suyos.filter((a) => !out.has(a.task_id));
    for (const a of faltan) {
      const pal = palabras(a.nombre);
      let mejor = -1, comunes = 0;
      libres.forEach((x, k) => {
        if (usadas.has(k) || x.task) return;
        const c = [...x.pal].filter((w) => pal.has(w)).length;
        if (c > comunes) { comunes = c; mejor = k; }
      });
      if (mejor >= 0) { out.set(a.task_id, libres[mejor].url); usadas.add(mejor); }
    }
    const sinFoto = suyos.filter((a) => !out.has(a.task_id));
    const sueltas = libres.filter((x, k) => !usadas.has(k) && !x.task);
    if (sinFoto.length === 1 && sueltas.length === 1) out.set(sinFoto[0].task_id, sueltas[0].url);
  }
  return out;
}

// Las otras fotos guardadas de cada artículo, por si la que se muestra ya no anda (fotosMail.ts): la de la cotización del pedido, la
// de la ficha y la del mismo SKU en otras cotizaciones. En un genérico no hay: con ese SKU hay productos distintos.
export async function otrasFotos(db: D1Database, tareas: string[]) {
  const { results } = await db.prepare(`SELECT li.clickup_task AS tarea, li.code, so.image_url AS a, p.image_url AS b, sk.image_url AS c
      FROM json_each(?) j JOIN line_items li ON li.clickup_task = j.value JOIN records r ON r.id = li.record_id
        LEFT JOIN products p ON p.code = li.code ${FOTO_STP(PEDIDO_DE_R)}`).bind(JSON.stringify(tareas))
    .all<{ tarea: string; code: string | null; a: string | null; b: string | null; c: string | null }>();
  const out = new Map<string, string[]>();
  for (const x of results) if (!esGenerico(x.code)) out.set(x.tarea, [...(out.get(x.tarea) ?? []), x.a, x.b, x.c].filter((u): u is string => !!u));
  return out;
}

// Fotos y adjuntos de una tanda de pedidos (las tarjetas que se suman con «Cargar más»).
export async function extrasDePedidos(db: D1Database, ids: number[]) {
  if (!ids.length) return { fotos: new Map<number, { fotos: string[]; productos: number }>(), adjuntos: new Map<number, Adjuntos>() };
  const lista = JSON.stringify(ids);
  const [cuantos, fotos, adj] = await db.batch([...fotosSql(db, 'SELECT value FROM json_each(?)', [lista]), adjuntosSql(db, 'SELECT value FROM json_each(?)', [lista])]);
  return { fotos: armarFotos(cuantos.results, fotos.results), adjuntos: armarAdjuntos(adj.results) };
}

// Hasta 3 fotos por pedido: las de sus productos, como en el panel (fotosDeRenglones); si a alguno le falta foto, también las
// de su cotización que no quedaron en ningún producto; sin productos leídos, las de la cotización.
export function armarFotos(cuantos: unknown[], filas: unknown[]) {
  type Fila = { k: 'li' | 'it' | 'so'; record_id: number; code: string | null; description: string | null; quantity: number | null; li_name: string | null;
    name: string | null; foto_cot: string | null; foto_fin: string | null; foto_sku: string | null; cantidades: string | null; clickup_task: string | null; foto_propia: string | null };
  const de = new Map<number, Fila[]>();
  for (const f of filas as Fila[]) { const l = de.get(f.record_id) ?? []; l.push(f); de.set(f.record_id, l); }
  const out = new Map<number, { fotos: string[]; productos: number }>();
  for (const c of cuantos as Array<{ record_id: number; n: number; n_stp: number; n_items: number }>) {
    const fs = de.get(c.record_id) ?? [];
    const lineas = fs.filter((f) => f.k === 'li');
    const items: StpItem[] = fs.filter((f) => f.k === 'it').map((f) => ({ sku: f.code ?? '', nombre: f.name ?? '', cantidades: f.cantidades ?? '[]', image_url: f.foto_cot ?? '' }));
    const cotizacion = items.length ? items.map((i) => i.image_url) : fs.filter((f) => f.k === 'so').map((f) => f.foto_cot ?? '');
    let lista: Array<string | null>;
    if (lineas.length) {
      const { fotos, sueltas } = fotosDeRenglones(lineas, items);
      lista = fotos.some((f) => !f) ? [...fotos, ...(items.length ? sueltas : cotizacion)] : fotos;
    } else lista = cotizacion;
    const fotos = [...new Set(lista.filter((u): u is string => !!u))].slice(0, 3);
    out.set(c.record_id, { fotos, productos: c.n || c.n_items || c.n_stp });
  }
  return out;
}
