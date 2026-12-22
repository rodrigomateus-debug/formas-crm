// Pedidos anulados en Finnegans (src/worker/anuladosFin.ts, pedido de Rodrigo del 21/12/2026): se anulan en el Hub en el momento
// con su PDV y sus artículos, Producción no los revive, un administrador los desanula, y el control de respaldo encuentra los
// que el aviso no trajo sin tocar los que Finnegans no contesta. Contra un Finnegans simulado en el puerto 8797. Datos ficticios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const N = 900000 + (Date.now() % 90000);
const HOY = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae', produccion: '1237498994', entregado: '1237498998', anulado: '3c85a297-e9ce-400b-b42e-9f16853d69d6' };
let asUser = null;
const pedir = async (base, method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}${base}${path}`, { method, headers: { ...(asUser ? { 'x-dev-user': asUser } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-confirmar': 'anular' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: res.status, data };
};
const call = (m, p, b) => pedir('/api', m, p, b);
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString();
async function hasta(fn) { for (let i = 0; i < 20; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return fn(); }

// Qué contesta Finnegans por cada documento: 'vacio' (anulado), 'activo', o nada (404).
const docs = new Map();
let consultas = [];
let server, antes, auth, camino;
before(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace('/fin/', '');
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (p === 'oauth/token') return res.end('tok');
    consultas.push(p);
    const m = p.match(/^(pedidoVenta|ordenCompra)\/(.+)$/);
    const como = m && docs.get(m[2]);
    if (como) {
      const items = como === 'vacio' ? [] : [{ ProductoCodigo: `GOR${RUN}`, Cantidad: 100, Precio: 10 }];
      return send({ IdentificacionExterna: m[2], NumeroInterno: Number(m[2].match(/(\d+)$/)[1]), EmpresaCodigo: 'EMPRE01', Cliente: 'CLI', Fecha: HOY, Items: items, Conceptos: [] });
    }
    if (p === 'reports/ANALISISORDENESCOMPRA') return send([{ IDENTIFICACIONEXTERNA: `OC - ${N}1`, DOCNROINT: `OC - ${N}1`, TRANSACCIONID: 1, FECHA: HOY, CODIGOPROD: 'X', DIMENSIONVALOR: 'PEDVTAFP - 1', ESTADO: 'Activa' }]);
    if (p.startsWith('reports/')) return send([]);
    res.statusCode = 404; res.end('{"error":"Not Found"}');
  });
  await new Promise((r) => server.listen(8797, r));
  antes = (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  auth = { authorization: `Bearer ${(await call('POST', '/tokens', { name: `Anulados ${RUN}`, source: 'api' })).data.token}` };
  camino = new URL((await call('POST', '/integrations/finnegans/webhook', {})).data.url).pathname;
});
after(async () => {
  asUser = null;
  server?.close();
  // Los avisos de esta prueba no quedan en la fila de mails de las siguientes.
  sql("UPDATE avisos SET sent_at = '2000-01-01' WHERE kind = 'pdv_anulado_fin' AND sent_at IS NULL");
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

async function pedido(n) {
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Anulado ${RUN}`, pdv_finnegans: String(n), unidad_de_negocio: 'CORPORATE',
    cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${n}', '$.fecha_pedido', '${HOY}') WHERE id = ${p.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'TAZ${RUN}', 'Taza ${RUN}', 50);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  return p;
}
const pdvDe = async (n) => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === String(n));
const etapa = async (id) => (await call('GET', `/records/order/${id}`)).data.record.props.hs_pipeline_stage;
const ie = (n) => `PEDVTAFP - ${String(n).padStart(8, '0')}`;
const anular = (n) => pedir('', 'POST', `${camino}?access_token=x`, { object: { type: 'PEDVTAFP', category: 'PDV', code: ie(n), event: 'nullify' } });
const estado = (task, valor) => call('PATCH', `/produccion/${task}`, { campo: 'estado', valor });

test('el aviso de Finnegans anula el pedido con sus artículos, avisa, y Producción no lo revive', async () => {
  const p = await pedido(N);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = await pdvDe(N);
  assert.equal(pdv.articulos.length, 2);
  assert.equal((await estado(pdv.articulos[0].task_id, 'pedido al proveedor')).status, 200);
  assert.equal(await etapa(p.id), STAGE.produccion);
  sql(`INSERT INTO ordenes_compra (record_id, ie, nombre, transaccion_id, proveedor, fecha, codigos, leido_at) VALUES (${p.id}, 'OC - ${N}2', 'OC - ${N}2', 2, 'Prov', '${HOY}', '["GOR${RUN.toUpperCase()}"]', '${HOY}')`);
  const logi = `logi.${RUN}@formas.ar`;
  await call('POST', '/users', { email: logi, name: `Logi ${RUN}`, role: 'member', profile: 'logistica' });
  const prod = `prod.${RUN}@formas.ar`;
  await call('POST', '/users', { email: prod, name: `Prod ${RUN}`, role: 'member', profile: 'produccion' });

  docs.set(ie(N), 'vacio');
  assert.equal((await anular(N)).status, 200);
  assert.equal(await etapa(p.id), STAGE.anulado);
  let x = await hasta(async () => { const v = await pdvDe(N); return v.articulos.every((a) => a.estado === 'anulado') && v; });
  assert.equal(x.estado, 'anulado');
  for (const u of [null, logi, prod]) {
    asUser = u;
    const av = (await call('GET', '/notificaciones?limite=50')).data.items.filter((i) => i.record_id === p.id && i.kind === 'pdv_anulado_fin');
    asUser = null;
    assert.equal(av.length, 1, `un aviso para ${u ?? 'el comercial'}`);
    assert.match(av[0].texto, /pedido al proveedor/);
    assert.match(av[0].texto, new RegExp(`OC ${N}2`));
    assert.match(av[0].texto, /30\/12/);
  }

  // Lo que pasó el 18/12: Producción cambia un artículo del pedido anulado. No se puede, y el pedido sigue anulado.
  for (const u of [prod, null]) {
    asUser = u;
    const r = await estado(pdv.articulos[0].task_id, 'pedido al proveedor');
    asUser = null;
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.match(r.data.error, /anulado/);
  }
  assert.equal(await etapa(p.id), STAGE.anulado);

  // Un administrador lo desanula: los artículos vuelven a como estaban y se pueden editar.
  assert.equal((await call('PATCH', `/records/order/${p.id}`, { props: { hs_pipeline_stage: STAGE.produccion } })).status, 200);
  x = await hasta(async () => { const v = await pdvDe(N); return v.articulos.every((a) => a.estado !== 'anulado') && v; });
  assert.deepEqual(x.articulos.map((a) => a.estado).sort(), ['listo para producción', 'pedido al proveedor']);
  assert.equal((await estado(pdv.articulos[1].task_id, 'pedido al proveedor')).status, 200);
  // Y el control no lo vuelve a anular solo, aunque en Finnegans siga anulado.
  const c = await pedir('', 'POST', '/hooks/pedidos/totales', { totales: { 'PEDVTAFP - 1': 1 }, rango: { desde: HOY, hasta: HOY } }, auth);
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(await etapa(p.id), STAGE.produccion);

  // La OC anulada (no sale en el informe y vuelve vacía) deja de verse; una que Finnegans no contesta, queda.
  sql(`INSERT INTO ordenes_compra (record_id, ie, nombre, transaccion_id, proveedor, fecha, codigos, leido_at) VALUES (${p.id}, 'OC - ${N}3', 'OC - ${N}3', 3, 'Prov', '${HOY}', '["X"]', '${HOY}')`);
  docs.set(`OC - ${N}2`, 'vacio');
  assert.equal((await pedir('', 'POST', '/hooks/ordenes-compra/sincronizar', {}, auth)).status, 200);
  const ocs = JSON.parse(sql(`SELECT ie FROM ordenes_compra WHERE record_id = ${p.id}`))[0].results.map((o) => o.ie);
  assert.deepEqual(ocs, [`OC - ${N}3`]);
});

test('Producción anula todos los artículos y se arrepiente: ese pedido no estaba anulado como pedido, se puede corregir', async () => {
  const p = await pedido(N + 5);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = await pdvDe(N + 5);
  for (const a of pdv.articulos) assert.equal((await estado(a.task_id, 'anulado')).status, 200);
  assert.equal(await etapa(p.id), STAGE.anulado);
  assert.equal((await estado(pdv.articulos[0].task_id, 'pdv')).status, 200, 'se puede volver atrás');
});

test('control de respaldo: anula solo los que Finnegans devuelve vacíos; un error, un 404 o un informe cortado no anulan nada', async () => {
  const [vacio, activo, sinDoc, enInforme, entregado] = [N + 10, N + 11, N + 12, N + 13, N + 14];
  const ids = {};
  for (const n of [vacio, activo, sinDoc, enInforme, entregado]) ids[n] = (await pedido(n)).id;
  sql(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', '${STAGE.entregado}'), stage_id = '${STAGE.entregado}' WHERE id = ${ids[entregado]}`);
  docs.set(ie(vacio), 'vacio'); docs.set(ie(activo), 'activo'); docs.set(ie(enInforme), 'vacio'); docs.set(ie(entregado), 'vacio');
  const correr = async (totales) => (await pedir('', 'POST', '/hooks/pedidos/totales', { totales, rango: { desde: HOY, hasta: HOY } }, auth)).data.control_anulados;
  assert.equal((await correr({})).consultados, 0, 'un informe vacío no revisa nada');
  consultas = [];
  assert.ok((await correr({ [`PEDVTAFP - ${enInforme}`]: 1000 })).anulados >= 1);
  assert.equal(await etapa(ids[vacio]), STAGE.anulado);
  for (const n of [activo, sinDoc, enInforme]) assert.notEqual(await etapa(ids[n]), STAGE.anulado, String(n - N));
  assert.equal(await etapa(ids[entregado]), STAGE.entregado, 'los entregados no se revisan');
  assert.ok(!consultas.includes(`pedidoVenta/${ie(enInforme)}`), 'el que está en el informe no se consulta');
  // Los que no estaban anulados no se vuelven a consultar enseguida.
  consultas = [];
  await correr({ [`PEDVTAFP - ${enInforme}`]: 1000 });
  assert.ok(![activo, sinDoc].some((n) => consultas.includes(`pedidoVenta/${ie(n)}`)));
});

test('«Sincronizar ahora» de un pedido anulado en Finnegans lo anula y lo dice', async () => {
  const p = await pedido(N + 20);
  docs.set(ie(N + 20), 'vacio');
  const r = await call('POST', `/records/order/${p.id}/sincronizar`, {});
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.match(r.data.error, /anulado en Finnegans/);
  assert.equal(await etapa(p.id), STAGE.anulado);
});
