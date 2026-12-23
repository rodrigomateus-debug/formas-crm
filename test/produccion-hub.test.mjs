// El Hub como fuente de Producción (produccionhub.ts): con la réplica a ClickUp apagada, el Hub arma el PDV de un pedido
// nuevo con sus productos, lo editado queda solo en el Hub (no hay ClickUp escuchando en esta prueba: si saliera algo,
// fallaría) y la etapa del pedido sale de los estados del Hub. Al terminar, la configuración vuelve a como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
// Rango propio (500000 a 589999): pedidos.test.mjs sortea entre 70000 y 89999 y ocupa varios números seguidos; si caían en
// los de acá, el Hub no armaba estos PDV (PDV_EN_OTRO_PEDIDO_SQL) y fallaban las cuatro pruebas (22/12/2026).
const NPDV = String(500000 + Math.floor(Math.random() * 90000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae', listo: '3725360f-519b-4b18-a593-494d60a29c9f', produccion: '1237498994', entregado: '1237498998', anulado: '3c85a297-e9ce-400b-b42e-9f16853d69d6' };
async function call(method, path, body) {
  // «x-confirmar: anular»: lo que manda la pantalla después de que la persona confirma la anulación.
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json', 'x-confirmar': 'anular' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
// Mientras corre Wrangler, Node tiene que poder procesar el cierre de las conexiones HTTP inactivas.
const ejecutar = promisify(execFile);
const sql = async command => (await ejecutar('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command])).stdout;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(fn, intentos = 20) {
  for (let i = 0; i < intentos; i++) { const v = await fn(); if (v) return v; await esperar(250); }
  return fn();
}

let antes = null;
after(async () => { if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });

async function pedido(n, nombre) {
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · ${nombre}`, pdv_finnegans: n,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  // El pedido de Finnegans no se carga a mano (lo trae la sincronización con Finnegans).
  await sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${n}') WHERE id = ${p.id}`);
  // Sus productos (como si ya se hubieran leído de Finnegans): dos para producir y un envío, que es un servicio.
  await sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'TAZ${RUN}', 'Taza ${RUN}', 50), (${p.id}, 2, '1113', 'Envío', 1)`);
  await sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  return p;
}
const pdvDe = async (n) => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === n);
const etapa = async (id) => (await call('GET', `/records/order/${id}`)).data.record.props.hs_pipeline_stage;

test('réplica a ClickUp apagada: el Hub arma el PDV, se edita solo acá y mueve la etapa del pedido', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  const cfg = (await call('PUT', '/produccion/config', { replica_clickup: false })).data;
  assert.equal(cfg.replica_clickup, false);
  assert.ok(cfg.hub_desde);
  // Sin réplica, todas las unidades se editan en el Hub.
  assert.deepEqual([...cfg.unidades].sort(), ['CORPORATE', 'FORMAS SHOP', 'MERCADO LIBRE', 'NO ESTRÉS']);

  const p = await pedido(NPDV, `Gorras ${RUN}`);
  // La sincronización ya no lee ClickUp: arma los PDV de los pedidos nuevos.
  const s = (await call('POST', '/integrations/clickup/sync', {})).data;
  assert.match(s.skipped, /Réplica a ClickUp apagada/);
  let pdv = await pdvDe(NPDV);
  assert.ok(pdv, 'el PDV armado por el Hub está en Producción');
  assert.match(pdv.task_id, /^hub-/);
  assert.equal(pdv.record_id, p.id);
  assert.equal(pdv.articulos.length, 2, 'un artículo por producto, sin el envío');
  assert.ok(pdv.articulos.every((a) => a.estado === 'pedido confirmado' && /^hub-/.test(a.task_id)));
  // Todavía no está listo para producción: no está «listo para avanzar».
  assert.equal(pdv.para_avanzar, false);
  // No se arma dos veces.
  await call('POST', '/integrations/clickup/sync', {});
  assert.equal((await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.filter((x) => x.npdv === NPDV).length, 1);

  // La vendedora lo pasa a «Listo para producción»: los artículos pasan a «pdv» (lo que antes hacía ClickUp).
  await call('PATCH', `/records/order/${p.id}`, { props: { hs_pipeline_stage: STAGE.listo } });
  pdv = await hasta(async () => { const x = await pdvDe(NPDV); return x.articulos.every((a) => a.estado === 'listo para producción') && x; });
  assert.ok(pdv, 'los artículos se ven «Listo para producción»');
  // Listo para avanzar (16/12/2026): listo para producción y ningún producto movido, con desde cuándo espera.
  assert.equal(pdv.para_avanzar, true);
  assert.ok(pdv.listo_desde && Date.now() - Date.parse(pdv.listo_desde) < 10 * 60_000, pdv.listo_desde);
  // Asignarlo no alcanza: sigue para avanzar.
  const gente = (await call('GET', '/produccion?unidades=CORPORATE')).data.personas.filter((x) => x.produccion);
  if (gente.length) {
    assert.equal((await call('PATCH', `/produccion/${pdv.task_id}`, { campo: 'asignados', valor: [gente[0].clickup_id] })).status, 200);
    assert.equal((await pdvDe(NPDV)).para_avanzar, true);
  }

  // Producción lo edita: queda en el Hub (sin ClickUp) y el pedido pasa a «En producción».
  const [a1, a2] = pdv.articulos;
  let r = await call('PATCH', `/produccion/${a1.task_id}`, { campo: 'estado', valor: 'en el impresor' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await etapa(p.id), STAGE.produccion);
  // Un producto se movió: ya está tomado.
  assert.equal((await pdvDe(NPDV)).para_avanzar, false);
  r = await call('PATCH', `/produccion/${a1.task_id}`, { campo: 'cantidad_controlada', valor: 98 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Entregados los dos: el PDV y el pedido, entregados.
  for (const a of [a1, a2]) assert.equal((await call('PATCH', `/produccion/${a.task_id}`, { campo: 'estado', valor: 'entregados' })).status, 200);
  assert.equal(await etapa(p.id), STAGE.entregado);
  pdv = await pdvDe(NPDV);
  assert.equal(pdv.estado, 'entregados');
  // «Ver entregados» trae los entregados creados en el rango de «Creado» (pedido de Rodrigo del 10/12/2026).
  const enRango = async (desde, hasta) => (await call('GET', `/produccion?unidades=CORPORATE&cerrados=1&creado_desde=${desde}${hasta ? `&creado_hasta=${hasta}` : ''}`)).data.pdvs.some((x) => x.npdv === NPDV);
  assert.ok(pdv.creado, 'el PDV tiene fecha de creación');
  assert.equal(await enRango(pdv.creado), true, 'creado dentro del rango');
  assert.equal(await enRango('2999-01-01'), false, 'creado antes del rango');
  assert.equal(await enRango('2000-01-01', '2000-12-31'), false, 'creado después del rango');
  assert.equal((await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.some((x) => x.npdv === NPDV), false, 'sin «Ver entregados» no está');
  assert.equal(pdv.articulos.find((a) => a.task_id === a1.task_id).cantidad_controlada, 98);
  // Al vendedor del pedido (quien lo cargó, en la prueba): «entrega completada», una sola vez (lo que mandaba ClickUp).
  const avisos = (await call('GET', '/notificaciones?limite=50')).data.items.filter((x) => x.record_id === p.id && x.kind === 'pdv_entregado');
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].texto, /Se entregó completo/);
});

test('réplica a ClickUp apagada: anular el pedido anula sus artículos en el Hub, y desanularlo los deja como estaban', async () => {
  const n = String(Number(NPDV) + 1);
  const p = await pedido(n, `Tazas ${RUN}`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = await pdvDe(n);
  assert.ok(pdv);
  const e = await call('PATCH', `/produccion/${pdv.articulos[0].task_id}`, { campo: 'estado', valor: 'en el impresor' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  await call('PATCH', `/records/order/${p.id}`, { props: { hs_pipeline_stage: STAGE.anulado } });
  assert.ok(await hasta(async () => (await pdvDe(n)).articulos.every((a) => a.estado === 'anulado')), 'artículos anulados');
  await call('PATCH', `/records/order/${p.id}`, { props: { hs_pipeline_stage: STAGE.produccion } });
  const vuelto = await hasta(async () => { const x = await pdvDe(n); return x.articulos.every((a) => a.estado !== 'anulado') && x; });
  assert.ok(vuelto, 'desanulados');
  assert.deepEqual(vuelto.articulos.map((a) => a.estado).sort(), ['en el impresor', 'listo para producción']);
  // El mail al impresor: con los artículos del PDV que van a ese impresor, para abrir en Gmail (no se manda nada).
  await sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-${RUN}', 'Imprenta ${RUN}', 99)`);
  const conImp = vuelto.articulos.find((a) => a.estado === 'en el impresor');
  assert.equal((await call('PATCH', `/produccion/${conImp.task_id}`, { campo: 'impresor', valor: `imp-${RUN}` })).status, 200);
  // Sin la fecha de retiro no hay mail (test/mail-impresor.test.mjs).
  assert.deepEqual((await call('GET', `/produccion/${conImp.task_id}/borrador-impresor`)).data.asunto, null);
  assert.equal((await call('PATCH', `/produccion/${conImp.task_id}`, { campo: 'retiro_impresor', valor: '2099-01-10' })).status, 200);
  const mail = (await call('GET', `/produccion/${conImp.task_id}/borrador-impresor`)).data;
  assert.equal(mail.articulos, 1);
  assert.match(mail.asunto, new RegExp(`^PDV - ${n}- `));
  assert.match(mail.cuerpo, /Gorra|Taza/);
  assert.ok(mail.gmail_url.startsWith('https://mail.google.com/mail/?view=cm'));
  // Un kit desglosado: la pieza nace en el Hub.
  const kit = vuelto.articulos.find((a) => a.estado === 'listo para producción');
  const r = await call('POST', `/produccion/${kit.task_id}/piezas`, { nombre: `Visera ${RUN}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const conPieza = await pdvDe(n);
  assert.ok(JSON.stringify(conPieza).includes(`Visera ${RUN}`));
});

// Subartículos (Rodrigo 17/12/2026, PDV 32074): lo creado desde un artículo cuelga siempre de ese artículo (aunque los
// artículos del Hub tengan todos el mismo orden), se renombra, lleva foto y se borra. Solo Producción y administradores.
// PDV 32041 (18/12/2026): Finnegans da de alta los pedidos a las 12:00 UTC de su fecha, y los del día del corte quedaban
// «antes» de la hora del corte y sin PDV. Y la red de seguridad: un pedido listo para producción sin PDV, aunque sea de
// antes del corte, se arma igual; lo que no se puede armar lo muestra el chequeo «pedido_sin_pdv» de Salud del Hub.
test('pedidos sin PDV: los del día del corte y los listos de antes se arman; los que no se pueden, al chequeo', async () => {
  const cfg = (await call('PUT', '/produccion/config', { replica_clickup: false })).data;
  const dia = cfg.hub_desde.slice(0, 10);
  const n1 = String(Number(NPDV) + 1), n2 = String(Number(NPDV) + 2), n3 = String(Number(NPDV) + 3);
  const delDia = await pedido(n1, `Del día ${RUN}`);
  await sql(`UPDATE records SET created_at = '${dia}T00:00:00.000Z' WHERE id = ${delDia.id}`);
  const viejoListo = await pedido(n2, `Viejo listo ${RUN}`);
  await sql(`UPDATE records SET created_at = datetime('now', '-20 days'), props = json_set(props, '$.hs_pipeline_stage', '${STAGE.listo}') WHERE id = ${viejoListo.id}`);
  // Uno listo sin N° de pedido de Finnegans: no se puede armar y lo avisa el chequeo.
  const sinDatos = await pedido(n3, `Sin datos ${RUN}`);
  await sql(`UPDATE records SET created_at = datetime('now', '-20 days'), props = json_remove(json_set(props, '$.hs_pipeline_stage', '${STAGE.listo}'), '$.pedido_finnegans') WHERE id = ${sinDatos.id}`);

  // Uno listo cuyo N° de PDV ya tiene PDV en otro pedido (como el 31537 con su gemelo DEMO): no se arma otro.
  const n4 = String(Number(NPDV) + 4);
  const gemelo = await pedido(n4, `Gemelo ${RUN}`);
  await sql(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', '${STAGE.listo}') WHERE id = ${gemelo.id}`);
  await sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, npdv) VALUES ('otro-${RUN}', 'otro-${RUN}', 1, ${gemelo.id + 999999}, 'PDV', '${n4}')`);

  await call('POST', '/integrations/clickup/sync', {});
  await call('POST', '/integrations/clickup/sync', {});
  const armados = JSON.parse(await sql(
    `SELECT COUNT(*) AS n FROM produccion WHERE es_pdv = 1 AND record_id = ${gemelo.id}`))[0].results[0].n;
  assert.equal(armados, 0, 'no se arma un segundo PDV con el mismo número');
  assert.ok(await pdvDe(n1), 'el del día del corte tiene PDV');
  const listo = await pdvDe(n2);
  assert.ok(listo, 'el listo de antes del corte tiene PDV');
  assert.ok(listo.articulos.every((a) => a.estado === 'listo para producción'), 'y arranca en «Listo para producción»');
  assert.equal(await pdvDe(n3), undefined);

  const ch = (await call('POST', '/salud/chequeos/correr')).data.chequeos.find((c) => c.clave === 'pedido_sin_pdv');
  assert.ok(ch.cantidad >= 1, JSON.stringify(ch));
  if (ch.cantidad <= 10) assert.ok(ch.muestra.some((m) => m.texto.includes(`Sin datos ${RUN}`) && /sin N° de PDV/.test(m.texto)), JSON.stringify(ch.muestra));
  assert.ok(!ch.muestra.some((m) => m.texto.includes(`Viejo listo ${RUN}`)), 'el que se armó ya no está');
  if (ch.cantidad <= 10) assert.ok(ch.muestra.some((m) => m.texto.includes(`Gemelo ${RUN}`) && /en otro pedido/.test(m.texto)), JSON.stringify(ch.muestra));
  // «Arreglar» no inventa datos: el que no tiene pedido de Finnegans sigue sin PDV.
  assert.equal((await call('POST', '/salud/chequeos/pedido_sin_pdv/arreglar')).status, 200);
  assert.equal(await pdvDe(n3), undefined);
  await sql(`DELETE FROM produccion WHERE task_id = 'otro-${RUN}'`);
});

test('subartículos: debajo de su artículo, renombrar, foto y borrar', async () => {
  antes = antes ?? (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  const n = String(Number(NPDV) + 2);
  await pedido(n, `Kits ${RUN}`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = await pdvDe(n);
  assert.equal(pdv.articulos.length, 2);
  const [primero, segundo] = pdv.articulos;
  for (const nombre of [`Mat ${RUN}`, `Mat ${RUN} 2`]) assert.equal((await call('POST', `/produccion/${primero.task_id}/piezas`, { nombre })).status, 200);
  let x = await pdvDe(n);
  assert.deepEqual(x.articulos.map((a) => a.nombre), [primero.nombre, `Mat ${RUN}`, `Mat ${RUN} 2`, segundo.nombre], 'los subartículos van debajo del artículo que los creó');
  const [sub, sub2] = x.articulos.slice(1, 3);
  assert.equal(sub.de, primero.task_id);
  assert.equal(x.articulos[0].piezas, 2);
  assert.equal(x.articulos[3].de, undefined);
  // Renombrar.
  const r = await call('PATCH', `/produccion/${sub.task_id}/pieza`, { nombre: `  Mat azul ${RUN} ` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.pdv.articulos.some((a) => a.nombre === `Mat azul ${RUN}`));
  assert.equal((await call('PATCH', `/produccion/${sub.task_id}/pieza`, { nombre: ' ' })).status, 400);
  // El mail al impresor: el subartículo tiene el suyo, solo con él; el del artículo no lo incluye.
  await sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-${RUN}', 'Imprenta ${RUN}', 99)`);
  for (const t of [primero.task_id, sub2.task_id]) assert.equal((await call('PATCH', `/produccion/${t}`, { campo: 'impresor', valor: `imp-${RUN}` })).status, 200);
  const mSub = (await call('GET', `/produccion/${sub2.task_id}/borrador-impresor`)).data;
  assert.equal(mSub.articulos, 1);
  assert.deepEqual(mSub.productos.map((x) => x.nombre), [`Mat ${RUN} 2`]);
  const mArt = (await call('GET', `/produccion/${primero.task_id}/borrador-impresor`)).data;
  assert.equal(mArt.articulos, 1, 'sin los subartículos');
  assert.ok(mArt.productos.every((x) => !/Mat /.test(x.nombre)));
  // Un artículo del pedido no se renombra ni se borra así.
  assert.equal((await call('PATCH', `/produccion/${segundo.task_id}/pieza`, { nombre: 'X' })).status, 400);
  assert.equal((await call('DELETE', `/produccion/${segundo.task_id}/pieza`)).status, 400);
  // Foto (PNG de 1×1), desde la pantalla (multipart) y desde Claude (base64).
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const fd = new FormData();
  fd.append('foto', new Blob([Buffer.from(png, 'base64')], { type: 'image/png' }), 'mat.png');
  const f = await fetch(`${CRM}/api/produccion/${sub.task_id}/foto`, { method: 'POST', body: fd });
  assert.equal(f.status, 200, await f.clone().text());
  const conFoto = (await f.json()).pdv.articulos.find((a) => a.task_id === sub.task_id);
  assert.match(conFoto.foto, new RegExp(`^/api/produccion/${sub.task_id}/foto\\?v=`));
  const img = await fetch(`${CRM}${conFoto.foto}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await call('POST', `/produccion/${sub2.task_id}/foto`, { base64: png, tipo: 'image/png' })).status, 200);
  assert.equal((await call('POST', `/produccion/${sub2.task_id}/foto`, { base64: Buffer.from('hola').toString('base64'), tipo: 'text/plain' })).status, 400);
  assert.equal((await call('DELETE', `/produccion/${sub2.task_id}/foto`)).status, 200);
  // Ventas no edita subartículos.
  const u = (await call('POST', '/users', { email: `ventas-sub-${RUN}@formas.ar`, name: `Ventas sub ${RUN}`, role: 'member', profile: 'ventas' })).data;
  const comoVentas = await fetch(`${CRM}/api/produccion/${sub.task_id}/pieza`, { method: 'DELETE', headers: { 'x-dev-user': u.email ?? `ventas-sub-${RUN}@formas.ar` } });
  assert.equal(comoVentas.status, 403);
  // Borrar: sale del PDV, se lleva su foto y el kit queda con una pieza.
  const b = await call('DELETE', `/produccion/${sub.task_id}/pieza`);
  assert.equal(b.status, 200, JSON.stringify(b.data));
  x = b.data.pdv;
  assert.deepEqual(x.articulos.map((a) => a.nombre), [primero.nombre, `Mat ${RUN} 2`, segundo.nombre]);
  assert.equal(x.articulos[0].piezas, 1);
  assert.equal((await fetch(`${CRM}${conFoto.foto}`)).status, 404);
});

test('réplica a ClickUp: cambiarla es de administradores', async () => {
  const u = (await call('POST', '/users', { email: `prod-${RUN}@formas.ar`, name: `Prod ${RUN}`, role: 'member', profile: 'produccion' })).data;
  const res = await fetch(`${CRM}/api/produccion/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-dev-user': u.email ?? `prod-${RUN}@formas.ar` },
    body: JSON.stringify({ replica_clickup: true }) });
  assert.equal(res.status, 403);
});

// Un proveedor nuevo escrito en el desplegable (pedido de Producción del 10/12/2026): queda en la lista para todos, atado a
// su empresa proveedora del CRM, no se repite y se elige en un artículo. Ventas no lo puede agregar.
test('proveedor nuevo desde el Hub: queda en la lista y se elige', async () => {
  antes = antes ?? (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  const nombre = `Proveedora Nueva ${RUN}`;
  const r = await call('POST', '/produccion/opciones', { campo: 'proveedor', nombre: `  ${nombre} ` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.nueva, true);
  assert.match(r.data.opcion.option_id, /^hub-/);
  assert.equal(r.data.opcion.nombre, nombre);
  assert.ok(r.data.opcion.company_id, 'atada a una empresa del CRM');
  const emp = (await call('GET', `/records/company/${r.data.opcion.company_id}`)).data.record;
  assert.equal(emp.props.tipo_de_relacion, 'proveedor');
  // La misma con otra forma de escribirla: no se repite.
  const otra = await call('POST', '/produccion/opciones', { campo: 'proveedor', nombre: `${nombre.toUpperCase()} S.A.` });
  assert.equal(otra.data.nueva, false);
  assert.equal(otra.data.opcion.option_id, r.data.opcion.option_id);
  // Está en la lista de todos y se elige en un artículo.
  const v = (await call('GET', '/produccion?unidades=CORPORATE')).data;
  assert.ok(v.opciones.some((o) => o.option_id === r.data.opcion.option_id));
  const art = v.pdvs.flatMap((p) => p.articulos).find((a) => /^hub-/.test(a.task_id));
  if (art) {
    const e = await call('PATCH', `/produccion/${art.task_id}`, { campo: 'proveedor', valor: r.data.opcion.option_id });
    assert.equal(e.status, 200, JSON.stringify(e.data));
  }
  // Validaciones y permisos.
  assert.equal((await call('POST', '/produccion/opciones', { campo: 'estado', nombre: 'X' })).status, 400);
  assert.equal((await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: ' ' })).status, 400);
  const u = (await call('POST', '/users', { email: `ventas-op-${RUN}@formas.ar`, name: `Ventas ${RUN}`, role: 'member', profile: 'ventas' })).data;
  const res = await fetch(`${CRM}/api/produccion/opciones`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dev-user': u.email ?? `ventas-op-${RUN}@formas.ar` },
    body: JSON.stringify({ campo: 'proveedor', nombre: `Otra ${RUN}` }) });
  assert.equal(res.status, 403);
  // Con la réplica prendida, se agrega en ClickUp.
  await call('PUT', '/produccion/config', { replica_clickup: true });
  assert.equal((await call('POST', '/produccion/opciones', { campo: 'proveedor', nombre: `Otra ${RUN}` })).status, 409);
});
