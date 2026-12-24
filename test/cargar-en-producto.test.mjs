// «Cargar en un producto» desde la conversación del pedido (web/src/pages/CargarAdjunto.tsx): cada producto con su foto y si
// ya tiene logo y boceto. Desde Claude, la herramienta productos_logo_boceto (src/worker/fichaMcp.ts) devuelve lo mismo, con
// los permisos de la pantalla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bocetosPorProducto } from '../src/worker/bocetoRegla.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const tokenDe = async (id) => (await call('POST', '/tokens', { name: `MCP ${id}`, source: 'mcp', user_id: id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('productos_logo_boceto: foto y si cada producto ya tiene logo y boceto', async () => {
  const emp = (await call('POST', '/records/company', { props: { name: `Remeras ${RUN}` } })).data;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV logo boceto ${RUN}` }, associations: [emp.id] })).data;
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, 0, 'GOR${RUN}', 'Gorra bordada', 100), (${ped.id}, 1, 'MOC${RUN}', 'Mochila', 40), (${ped.id}, 2, 'TAZ${RUN}', 'Taza', 10)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`);
  const yo = (await call('GET', '/me')).data;
  const admin = herramienta(await tokenDe(yo.id));

  // Sin logos en la empresa ni bocetos: falta todo.
  let r = await admin('productos_logo_boceto', { id: ped.id });
  assert.ok(!r.isError, r.content?.[0]?.text);
  let ps = JSON.parse(r.content[0].text).productos;
  assert.deepEqual(ps.map((p) => [p.producto, p.logo, p.boceto]), [[`GOR${RUN}`, 'falta', 'falta'], [`MOC${RUN}`, 'falta', 'falta'], [`TAZ${RUN}`, 'falta', 'falta']]);

  // Un logo principal en la empresa, otro elegido para la gorra; la gorra con un boceto aprobado, la mochila con uno para aprobar.
  sql(`INSERT INTO logos (company_id, etiqueta, nombre, formato, curvas, principal, drive_id) VALUES (${emp.id}, 'Color', 'logo.svg', 'svg', 'ok', 1, 'd1'), (${emp.id}, 'Blanco', 'logo-blanco.svg', 'svg', 'ok', 0, 'd2')`);
  sql(`INSERT INTO producto_logos (record_id, producto, logo_id) SELECT ${ped.id}, 'GOR${RUN}', id FROM logos WHERE company_id = ${emp.id} AND etiqueta = 'Blanco'`);
  sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, drive_id) VALUES
    (${ped.id}, 'GOR${RUN}', 'Gorra bordada', 'referencia', 'para_aprobar', 1, 'gorra-v1.pdf', 'b1'),
    (${ped.id}, 'GOR${RUN}', 'Gorra bordada', 'tecnico', 'aprobado', 2, 'gorra-v2.pdf', 'b2'),
    (${ped.id}, 'MOC${RUN}', 'Mochila', 'tecnico', 'para_aprobar', 1, 'mochila.pdf', 'b3')`);
  r = await admin('productos_logo_boceto', { id: ped.id });
  ps = JSON.parse(r.content[0].text).productos;
  assert.deepEqual(ps.map((p) => [p.nombre, p.logo, p.logo_nombre, p.boceto, p.bocetos.length]), [
    ['Gorra bordada', 'elegido', 'Blanco', 'aprobado', 2],
    ['Mochila', 'sugerido', 'Color', 'para_aprobar', 1],
    ['Taza', 'sugerido', 'Color', 'falta', 0],
  ]);

  // Otra vendedora no ve el pedido: el mismo «no» que en la pantalla.
  const vera = (await call('POST', '/users', { email: `vera-lb.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const pantalla = await call('GET', `/records/order/${ped.id}/bocetos`, undefined, { 'x-dev-user': vera.email });
  assert.equal(pantalla.status, 403);
  const v = await herramienta(await tokenDe(vera.id))('productos_logo_boceto', { id: ped.id });
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${pantalla.data.error}`);
});

// Dos productos distintos con el mismo SKU genérico: el boceto de uno no puede figurar en el otro (docs/BUGS.md, 6).
test('el boceto de un SKU genérico es solo del producto con ese nombre', () => {
  const productos = [{ nombre: 'Bolso reforzado', claves: ['X_GE_1'] }, { nombre: 'Mochila plegable', claves: ['X_GE_1'] }, { nombre: 'Remera', claves: ['REM-S', 'REM-M'] }];
  const b = (id, producto, producto_nombre) => ({ id, producto, producto_nombre });
  const r = bocetosPorProducto([b(1, 'X_GE_1', 'Mochila plegable'), b(2, 'X_GE_1', null), b(3, 'REM-M', 'otro nombre'), b(4, null, 'Remera')], productos);
  assert.deepEqual(r.map((l) => l.map((x) => x.id)), [[], [1], [3]]);
});
