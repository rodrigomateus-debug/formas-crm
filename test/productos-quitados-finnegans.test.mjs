// Productos sacados o sumados en Finnegans después de armado el PDV (pedido de Rodrigo del 18/12/2026): el pedido de venta se
// cambió en Finnegans (le sacaron productos) y Producción seguía con todos los artículos. Ahora, al releer los renglones:
// - lo que no había arrancado y no tiene proveedor, impresor, OC ni NP se anula solo (con la marca «Quitado en Finnegans»);
// - lo que ya tiene proveedor queda marcado, con aviso, y Producción lo anula o lo mantiene (pantalla y conector);
// - un producto nuevo entra como artículo del PDV que ya estaba.
// Con la réplica a ClickUp apagada y Finnegans simulado en el puerto 8797 (variables de .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(90000 + Math.floor(Math.random() * 9000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae' };
const GORRA = `GOR${RUN}`.toUpperCase(), TAZA = `TAZ${RUN}`.toUpperCase(), BOLSO = `BOL${RUN}`.toUpperCase(), LLAVERO = `LLA${RUN}`.toUpperCase();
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
let pedidoId = null;
before(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (p === '/fin/oauth/token') return res.end('"token-de-prueba"');
    if (p === `/fin/pedidoVenta/PEDVTAFP - ${NPDV.padStart(8, '0')}`) return send({ Cliente: 'C-QUI', MonedaCodigo: 'PES', Items: items });
    if (p.startsWith('/fin/producto/')) return send({ Nombre: p.slice('/fin/producto/'.length), ProductoRubroCodigo: 'BAZ' });
    if (p.startsWith('/fin/reports/')) return send([]);
    send({ error: 'no simulado' }, 404);
  });
  await new Promise((r) => server.listen(8797, r));
});
after(async () => {
  server.close();
  // Los avisos de esta prueba salen de la fila (a todo el perfil Producción): si no, la fila de mails de la base compartida
  // crece y las pruebas que vienen después (remitos.test.mjs) no alcanzan a mandar los suyos en una pasada (LIMIT 200).
  if (pedidoId) sql(`UPDATE avisos SET sent_at = COALESCE(sent_at, '2026-01-01T00:00:00Z') WHERE record_id = ${pedidoId}`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

const pdvDe = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === NPDV);
// Releer los renglones de Finnegans, como la corrida de cada 6 horas o «Sincronizar ahora».
const releer = async (id) => (await call('GET', `/records/order/${id}/products?refresh=1`)).data;

test('pedido cambiado en Finnegans: se anula lo que no arrancó, se marca lo avanzado y entra lo nuevo', async (t) => {
  if (!(await call('GET', '/integrations/pedidos')).data.finnegans?.configured && !(await call('GET', '/integrations/pedidos')).data.clickup?.configured) {
    t.skip('wrangler dev sin Finnegans de prueba (ver .dev.vars.example)'); return;
  }
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);

  // El pedido con tres productos, como si ya se hubieran leído de Finnegans; el Hub le arma el PDV.
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Quitados ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  pedidoId = p.id;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, description, quantity) VALUES (${p.id}, 0, '${GORRA}', 'Gorra ${RUN}', 100), (${p.id}, 1, '${TAZA}', 'Taza ${RUN}', 50), (${p.id}, 2, '${BOLSO}', 'Bolso ${RUN}', 20)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  let pdv = await pdvDe();
  assert.ok(pdv, 'el Hub armó el PDV');
  assert.equal(pdv.articulos.length, 3);
  const art = (nombre) => pdv.articulos.find((a) => a.nombre.startsWith(nombre));
  const [gorra, taza, bolso] = [art('Gorra'), art('Taza'), art('Bolso')];

  // El bolso ya se pidió al proveedor (con un estado que ya arrancó, de los que tiene la lista en esta base).
  const estados = (await call('GET', '/produccion?unidades=CORPORATE')).data.estados.map((e) => e.status);
  const avanzado = ['pedido al proveedor', 'en el impresor', 'en revision'].find((e) => estados.includes(e));
  assert.ok(avanzado, JSON.stringify(estados));
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'prov-${RUN}', 'Proveedor ${RUN}', 99)`);
  for (const [campo, valor] of [['proveedor', `prov-${RUN}`], ['estado', avanzado]]) {
    const r = await call('PATCH', `/produccion/${bolso.task_id}`, { campo, valor });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }

  // Sin cambios en Finnegans, releer no toca nada.
  items = [item(GORRA, `Gorra ${RUN}`, 100), item(TAZA, `Taza ${RUN}`, 50), item(BOLSO, `Bolso ${RUN}`, 20)];
  await releer(p.id);
  pdv = await pdvDe();
  assert.ok(pdv.articulos.every((a) => !a.quitado_fin && a.estado !== 'anulado'), JSON.stringify(pdv.articulos));

  // En Finnegans se sacan la taza y el bolso, y se suma un llavero.
  items = [item(GORRA, `Gorra ${RUN}`, 100), item(LLAVERO, `Llavero ${RUN}`, 300)];
  const prods = await releer(p.id);
  pdv = await pdvDe();
  const de = (id) => pdv.articulos.find((a) => a.task_id === id);
  assert.equal(de(gorra.task_id).estado, 'listo para producción', 'la gorra sigue sin arrancar (el PDV ya está en producción)');
  assert.ok(!de(gorra.task_id).quitado_fin);
  assert.equal(de(taza.task_id).estado, 'anulado', 'la taza no había arrancado: se anuló sola');
  assert.ok(de(taza.task_id).quitado_fin, 'con la marca');
  assert.equal(de(bolso.task_id).estado, avanzado, 'el bolso tiene proveedor: no se anula solo');
  assert.ok(de(bolso.task_id).quitado_fin, 'queda marcado');
  const llavero = pdv.articulos.find((a) => a.nombre === `Llavero ${RUN}`);
  assert.ok(llavero, 'el llavero entró como artículo del mismo PDV');
  assert.match(llavero.task_id, /^hub-/);
  assert.equal(llavero.cantidad, 300);
  // En el pedido: el bolso va sin precio y «Quitado en Finnegans»; la taza anulada no se lista; el llavero con su precio.
  const bolsoEnPedido = prods.items.find((i) => i.clickup_task === bolso.task_id);
  assert.equal(bolsoEnPedido?.sin_renglon, true);
  assert.ok(bolsoEnPedido.quitado_fin);
  assert.ok(!prods.items.some((i) => i.clickup_task === taza.task_id));
  assert.equal(prods.items.find((i) => i.code === LLAVERO)?.clickup_task, llavero.task_id);
  // El aviso al comercial (quien cargó el pedido en la prueba), uno solo aunque se relea de nuevo.
  await releer(p.id);
  const avisos = (await call('GET', '/notificaciones?limite=50')).data.items.filter((x) => x.record_id === p.id && x.kind === 'pdv_cambio_fin');
  assert.equal(avisos.length, 1, JSON.stringify(avisos));
  assert.match(avisos[0].texto, new RegExp(`Bolso ${RUN} \\(${avanzado}, con proveedor\\)`));
  assert.match(avisos[0].texto, new RegExp(`Se sumó en Finnegans: Llavero ${RUN}`));
  assert.match(avisos[0].texto, /se anuló solo/);
  assert.equal((await pdvDe()).articulos.filter((a) => a.nombre === `Llavero ${RUN}`).length, 1, 'releer no lo suma dos veces');

  // Ventas no lo resuelve.
  const u = (await call('POST', '/users', { email: `ventas-qui-${RUN}@formas.ar`, name: `Ventas qui ${RUN}`, role: 'member', profile: 'ventas' })).data;
  assert.equal((await call('POST', `/produccion/${bolso.task_id}/quitado-finnegans`, { accion: 'anular' }, { 'x-dev-user': u.email ?? `ventas-qui-${RUN}@formas.ar` })).status, 403);
  assert.equal((await call('POST', `/produccion/${bolso.task_id}/quitado-finnegans`, { accion: 'otra' })).status, 400);
  assert.equal((await call('POST', `/produccion/${gorra.task_id}/quitado-finnegans`, { accion: 'anular' })).status, 409, 'la gorra no está marcada');

  // Producción lo mantiene desde Claude: sale la marca y no vuelve al releer.
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP QUI ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'produccion_quitado_finnegans', { tarea: bolso.task_id, accion: 'mantener' });
  assert.ok(!r.isError, JSON.stringify(r));
  await releer(p.id);
  assert.ok(!(await pdvDe()).articulos.find((a) => a.task_id === bolso.task_id).quitado_fin, "la marca no vuelve al releer");
  // …y si lo vuelven a marcar, se anula con un clic desde la pantalla.
  sql(`UPDATE produccion SET quitado_fin = '2026-12-18T12:00:00Z' WHERE task_id = '${bolso.task_id}'`);
  const a = await call('POST', `/produccion/${bolso.task_id}/quitado-finnegans`, { accion: 'anular' });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.pdv.articulos.find((x) => x.task_id === bolso.task_id)?.estado ?? 'anulado', 'anulado');
  assert.equal((await pdvDe()).articulos.find((x) => x.task_id === bolso.task_id).estado, 'anulado');
});
