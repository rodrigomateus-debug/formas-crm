// Cambios hechos en Finnegans después de cargado el pedido (pedido de Rodrigo del 18/12/2026: «a veces pueden cambiar la razón
// social del pedido, o cambiar las cantidades»):
// - cantidades: lo que no arrancó toma la cantidad nueva solo; lo que ya tiene proveedor queda con la de antes y la nueva al
//   lado, con aviso, y Producción la usa o la mantiene (pantalla y conector);
// - razón social: la corrida de cada hora manda la de cada pedido; si cambió en Finnegans, el pedido la toma y se avisa al
//   comercial (y a quienes aprueban facturas si ya tiene factura o una facturación en curso).
// Con la réplica a ClickUp apagada y Finnegans simulado en el puerto 8797 (variables de .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(90000 + Math.floor(Math.random() * 9000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae' };
// La gorra es de un importador: el Hub le pone el proveedor por el SKU, y eso no cuenta como arrancado (23/12/2026).
const GORRA = `ZEC_${RUN}`.toUpperCase(), BOLSO = `BOL${RUN}`.toUpperCase();
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

// Lo que dice Finnegans del pedido; se cambia a mitad de la prueba.
let items = [];
const item = (code, desc, cant) => ({ ProductoCodigo: code, Descripcion: desc, Cantidad: cant, Precio: 100, IncluyeImpuesto: false });
let server;
let antes = null;
const pedidos = [];   // sus avisos salen de la fila al terminar (ver after)
before(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (p === '/fin/oauth/token') return res.end('"token-de-prueba"');
    if (p === `/fin/pedidoVenta/PEDVTAFP - ${NPDV.padStart(8, '0')}`) return send({ Cliente: 'C-CAN', MonedaCodigo: 'PES', Items: items });
    if (p.startsWith('/fin/producto/')) return send({ Nombre: p.slice('/fin/producto/'.length), ProductoRubroCodigo: 'BAZ' });
    if (p.startsWith('/fin/reports/')) return send([]);
    send({ error: 'no simulado' }, 404);
  });
  await new Promise((r) => server.listen(8797, r));
});
after(async () => {
  server.close();
  // Los avisos de esta prueba salen de la fila (los de cantidades van a todo el perfil Producción): si no, la fila de mails de la
  // base compartida crece y las pruebas que vienen después (remitos.test.mjs) no alcanzan a mandar los suyos en una pasada.
  if (pedidos.length) sql(`UPDATE avisos SET sent_at = COALESCE(sent_at, '2026-01-01T00:00:00Z') WHERE record_id IN (${pedidos.join(',')})`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

const pdvDe = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === NPDV);
// Releer los renglones de Finnegans, como la corrida de cada 6 horas o «Sincronizar ahora».
const releer = async (id) => (await call('GET', `/records/order/${id}/products?refresh=1`)).data;

const sqlJson = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString())[0].results;

test('cambió la cantidad en Finnegans: lo que no arrancó se actualiza solo, lo avanzado espera a Producción', async (t) => {
  if (!(await call('GET', '/integrations/pedidos')).data.finnegans?.configured && !(await call('GET', '/integrations/pedidos')).data.clickup?.configured) {
    t.skip('wrangler dev sin Finnegans de prueba (ver .dev.vars.example)'); return;
  }
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Cantidades ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  pedidos.push(p.id);
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, description, quantity) VALUES (${p.id}, 0, '${GORRA}', 'Gorra ${RUN}', 100), (${p.id}, 1, '${BOLSO}', 'Bolso ${RUN}', 20)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'zecat-${RUN}', 'Zecat', 98)`);
  await call('POST', '/integrations/clickup/sync', {});
  let pdv = await pdvDe();
  assert.ok(pdv, 'el Hub armó el PDV');
  const art = (nombre) => pdv.articulos.find((a) => a.nombre.startsWith(nombre));
  const [gorra, bolso] = [art('Gorra'), art('Bolso')];
  assert.deepEqual([gorra.cantidad, bolso.cantidad], [100, 20]);
  assert.ok(gorra.proveedor && gorra.proveedor_sku, 'la gorra, con el proveedor de su SKU');
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'prov-${RUN}', 'Proveedor ${RUN}', 99)`);
  assert.equal((await call('PATCH', `/produccion/${bolso.task_id}`, { campo: 'proveedor', valor: `prov-${RUN}` })).status, 200);

  // Sin cambios, releer no toca nada.
  items = [item(GORRA, `Gorra ${RUN}`, 100), item(BOLSO, `Bolso ${RUN}`, 20)];
  await releer(p.id);
  pdv = await pdvDe();
  assert.ok(pdv.articulos.every((a) => a.cantidad_fin == null), JSON.stringify(pdv.articulos));

  // En Finnegans la gorra pasa a 120 y el bolso a 25.
  items = [item(GORRA, `Gorra ${RUN}`, 120), item(BOLSO, `Bolso ${RUN}`, 25)];
  await releer(p.id);
  pdv = await pdvDe();
  const de = (id) => pdv.articulos.find((a) => a.task_id === id);
  assert.equal(de(gorra.task_id).cantidad, 120, 'la gorra no había arrancado: toma la nueva sola');
  assert.equal(de(gorra.task_id).cantidad_fin, undefined);
  assert.equal(de(bolso.task_id).cantidad, 20, 'el bolso tiene proveedor: sigue con la de antes');
  assert.equal(de(bolso.task_id).cantidad_fin, 25, 'con la nueva al lado');
  assert.ok(!de(bolso.task_id).quitado_fin && de(bolso.task_id).estado !== 'anulado', 'no se toma como sacado');
  assert.equal(pdv.articulos.length, 2, 'no se suma ningún artículo');
  await releer(p.id);
  const avisos = (await call('GET', '/notificaciones?limite=50')).data.items.filter((x) => x.record_id === p.id && x.kind === 'pdv_cambio_fin');
  assert.equal(avisos.length, 1, JSON.stringify(avisos));
  assert.match(avisos[0].texto, new RegExp(`Bolso ${RUN} de 20 a 25 \\(con proveedor\\)`));
  assert.match(avisos[0].texto, new RegExp(`se actualizó sola: Gorra ${RUN} de 100 a 120`));
  assert.equal((await pdvDe()).articulos.find((a) => a.task_id === bolso.task_id).cantidad_fin, 25, 'releer no lo cambia');

  // Ventas no lo resuelve; una acción que no es, 400; un artículo sin cantidad nueva, 409.
  const u = (await call('POST', '/users', { email: `ventas-can-${RUN}@formas.ar`, name: `Ventas can ${RUN}`, role: 'member', profile: 'ventas' })).data;
  assert.equal((await call('POST', `/produccion/${bolso.task_id}/cantidad-finnegans`, { accion: 'usar' }, { 'x-dev-user': u.email ?? `ventas-can-${RUN}@formas.ar` })).status, 403);
  assert.equal((await call('POST', `/produccion/${bolso.task_id}/cantidad-finnegans`, { accion: 'otra' })).status, 400);
  assert.equal((await call('POST', `/produccion/${gorra.task_id}/cantidad-finnegans`, { accion: 'usar' })).status, 409);

  // Producción usa la nueva desde Claude.
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP CAN ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'produccion_cantidad_finnegans', { tarea: bolso.task_id, accion: 'usar' });
  assert.ok(!r.isError, JSON.stringify(r));
  const b2 = (await pdvDe()).articulos.find((a) => a.task_id === bolso.task_id);
  assert.deepEqual([b2.cantidad, b2.cantidad_fin], [25, undefined]);
  // Otro cambio (25 → 30) y Producción mantiene la de antes desde la pantalla.
  items = [item(GORRA, `Gorra ${RUN}`, 120), item(BOLSO, `Bolso ${RUN}`, 30)];
  await releer(p.id);
  assert.equal((await pdvDe()).articulos.find((a) => a.task_id === bolso.task_id).cantidad_fin, 30);
  const m = await call('POST', `/produccion/${bolso.task_id}/cantidad-finnegans`, { accion: 'mantener' });
  assert.equal(m.status, 200, JSON.stringify(m.data));
  const b3 = (await pdvDe()).articulos.find((a) => a.task_id === bolso.task_id);
  assert.deepEqual([b3.cantidad, b3.cantidad_fin], [25, undefined]);
});

test('cambió la razón social en Finnegans: el pedido la toma y avisa, una sola vez, y dice si ya tiene factura', async () => {
  const tok = (await call('POST', '/tokens', { name: `Razones ${RUN}`, source: 'api' })).data.token;
  const auth = { authorization: `Bearer ${tok}` };
  const hoy = new Date().toISOString().slice(0, 10);
  const n = 60000 + Math.floor(Math.random() * 9000);
  const clave = `PEDVTASTP - ${n}`;
  const cuit = (k) => `30${String(Date.now()).slice(-7)}${k}1`;
  const hook = (body) => fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ totales: {}, ...body }) }).then((r) => r.json());
  const c1 = cuit(1), c2 = cuit(2), c3 = cuit(3);

  // El pedido entra de Finnegans con su razón social; la primera vez que se ve solo se anota.
  await hook({ pedidos: { [clave]: { cliente: `PRIMERA ${RUN} SA`, cuit: c1, fecha: hoy } } });
  const [o] = sqlJson(`SELECT id FROM records WHERE object_type = 'order' AND json_extract(props, '$.pedido_finnegans') = '${clave}'`);
  assert.ok(o?.id, 'entró el pedido');
  pedidos.push(o.id);
  const yo = (await call('GET', '/me')).data;
  sql(`UPDATE records SET owner_id = ${yo.id} WHERE id = ${o.id}`);
  const r0 = await hook({ razones: { [clave]: { cliente: `PRIMERA ${RUN} SA`, cuit: c1 } } });
  assert.ok(r0.razones.nuevos >= 1, JSON.stringify(r0.razones));
  const avisosDe = async () => (await call('GET', '/notificaciones?limite=50')).data.items.filter((x) => x.record_id === o.id && x.kind === 'pdv_razon_fin');
  assert.equal((await avisosDe()).length, 0, 'la primera vez no avisa');
  const props = async () => (await call('GET', `/records/order/${o.id}`)).data.record.props;

  // En Finnegans le cambian el cliente: el pedido lo toma y le avisa al comercial.
  const r1 = await hook({ razones: { [clave]: { cliente: `SEGUNDA ${RUN} SRL`, cuit: c2 } } });
  assert.equal(r1.razones.cambiados, 1, JSON.stringify(r1.razones));
  let pp = await props();
  assert.deepEqual([pp.razon_social, pp.cuit], [`SEGUNDA ${RUN} SRL`, c2]);
  let av = await avisosDe();
  assert.equal(av.length, 1, JSON.stringify(av));
  assert.match(av[0].texto, new RegExp(`de «PRIMERA ${RUN} SA», CUIT ${c1} a «SEGUNDA ${RUN} SRL», CUIT ${c2}`));
  // Otra pasada igual: nada nuevo.
  assert.equal((await hook({ razones: { [clave]: { cliente: `segunda ${RUN}  srl`, cuit: c2 } } })).razones.cambiados, 0, 'mayúsculas y espacios no cuentan');

  // La razón social del pedido es de solo lectura en el Hub: un PATCH no la cambia y la corrida no la vuelve a mirar.
  await call('PATCH', `/records/order/${o.id}`, { props: { razon_social: `A MANO ${RUN} SA` } });
  assert.equal((await props()).razon_social, `SEGUNDA ${RUN} SRL`);

  // Con la factura ya emitida, el aviso lo dice (y no se toca la factura).
  sql(`INSERT INTO facturaciones (record_id, estado, solicitada_por, factura_numero) VALUES (${o.id}, 'emitida', ${yo.id}, 'A-00006-0000${n}')`);
  await hook({ razones: { [clave]: { cliente: `TERCERA ${RUN} SA`, cuit: c3 } } });
  pp = await props();
  assert.deepEqual([pp.razon_social, pp.cuit], [`TERCERA ${RUN} SA`, c3]);
  av = await avisosDe();
  assert.equal(av.length, 2, JSON.stringify(av));
  assert.equal(r0.razones.cambiados, 0);
  assert.ok(av.some((x) => new RegExp(`Ya tiene la factura A-00006-0000${n} con la de antes`).test(x.texto)), JSON.stringify(av));
  // En el historial del pedido queda que vino de Finnegans.
  const hist = (await call('GET', `/records/order/${o.id}/history?prop=razon_social`)).data;
  assert.ok(JSON.stringify(hist).includes('finnegans'), JSON.stringify(hist).slice(0, 400));
});
