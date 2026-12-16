// NP del proveedor (npproveedor.ts): uno general para todo el pedido o uno por producto, que le gana al general. Se ve en
// Producción (cada artículo y el PDV), en el Cronograma y en Depósito (lo que llega del proveedor) y se carga también
// desde el conector de Claude (pedido_np_proveedor), con los mismos permisos: Marketing y Depósito no lo cargan.
// Arma el PDV en el Hub (réplica a ClickUp apagada) y deja la configuración como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(60000 + Math.floor(Math.random() * 9000));
const STAGE_CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body, como) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

let antes = null;
after(async () => { if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });

test('NP del proveedor: general, por producto, en Producción, Cronograma, Depósito y desde Claude', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · NP ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE_CONFIRMADO, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'TAZ${RUN}', 'Taza ${RUN}', 50)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((x) => x.npdv === NPDV);
  const npDe = async (cod) => { const x = await pdv(); return x.articulos.find((a) => a.nombre.includes(cod)).np; };
  assert.ok(await pdv(), 'el PDV está en Producción');

  // Sin NP: nada.
  let r = await call('GET', `/records/order/${p.id}/np`);
  assert.deepEqual([r.data.general, r.data.productos, r.data.puede_cargar], [null, {}, true]);

  // General: vale para los dos productos.
  r = await call('PUT', `/records/order/${p.id}/np`, { general: '  45821 ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.general, '45821');
  assert.equal(await npDe('Gorra'), '45821');
  assert.equal(await npDe('Taza'), '45821');
  assert.deepEqual((await pdv()).nps, ['45821']);

  // Uno propio para la taza (otro proveedor): le gana al general.
  r = await call('PUT', `/records/order/${p.id}/np`, { productos: { [`TAZ${RUN}`]: 'A-777' } });
  assert.equal(r.data.general, '45821', 'el general queda como estaba');
  assert.equal(await npDe('Taza'), 'A-777');
  assert.equal(await npDe('Gorra'), '45821');
  assert.deepEqual((await pdv()).nps.sort(), ['45821', 'A-777']);

  // En el Cronograma y en Depósito: en lo que llega del proveedor.
  const taza = (await pdv()).articulos.find((a) => a.nombre.includes('Taza'));
  assert.equal((await call('PATCH', `/produccion/${taza.task_id}`, { campo: 'ingreso_proveedor', valor: '2026-12-22' })).status, 200);
  const crono = (await call('GET', '/cronograma?desde=2026-12-21&hasta=2026-12-27')).data;
  const mov = crono.movimientos.find((m) => m.task_id === taza.task_id && m.tipo === 'ingreso');
  assert.equal(mov?.np, 'A-777', 'la tarjeta del Cronograma lo muestra');
  const dep = (await call('GET', '/deposito/dia?fecha=2026-12-22')).data;
  const prod = dep.tarjetas.flatMap((t) => t.productos).find((x) => x.ids.some((id) => id.startsWith(`${taza.task_id}:ingreso`)));
  assert.equal(prod?.np, 'A-777', 'Depósito lo ve en lo que entra');

  // Validaciones: largo y < >.
  assert.equal((await call('PUT', `/records/order/${p.id}/np`, { general: 'x'.repeat(41) })).status, 400);
  assert.equal((await call('PUT', `/records/order/${p.id}/np`, { general: '<b>' })).status, 400);
  assert.equal((await call('PUT', `/records/order/${p.id}/np`, {})).status, 400);

  // Marketing y Depósito no lo cargan; por el conector, lo mismo.
  const eva = await usuario('eva-np', { perfiles: ['marketing'] });
  const dani = await usuario('dani-np', { perfiles: ['deposito'] });
  for (const u of [eva, dani]) {
    const tok = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
    assert.ok((await mcp(tok, 'pedido_np_proveedor', { id: p.id, general: '1' })).isError, `${u.name}: por el conector, no`);
  }
  assert.notEqual((await call('PUT', `/records/order/${p.id}/np`, { general: '1' }, eva.email)).status, 200, 'Marketing no');

  // Desde Claude (admin): sacar el de la taza y cambiar el general; se ve en pedido_detalle.
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP NP ${RUN}`, source: 'mcp', user_id: (yo.user ?? yo).id })).data.token;
  const res = await mcp(tok, 'pedido_np_proveedor', { id: p.id, general: '99001', productos: { [`TAZ${RUN}`]: null } });
  assert.ok(!res.isError, JSON.stringify(res));
  const det = JSON.parse((await mcp(tok, 'pedido_detalle', { id: p.id, partes: ['np_proveedor'] })).content[0].text);
  assert.deepEqual([det.np_proveedor.general, det.np_proveedor.productos], ['99001', {}]);
  assert.equal(await npDe('Taza'), '99001', 'sin el suyo, vuelve al general');

  // Sacar el general: sin NP.
  await call('PUT', `/records/order/${p.id}/np`, { general: '' });
  assert.equal(await npDe('Gorra'), null);
});
