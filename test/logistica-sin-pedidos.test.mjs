// Perfil Logística sin la pantalla Pedidos (pedido de Rodrigo del 10/12/2026: «no necesitan ver pedidos si ya ven producción»;
// alcance.ts, soloLogistica). Ni la lista ni sus vistas, exportar, importar o editar en lote, por la API ni por Claude.
// Lo que usan Cronograma, Entregas, Recorridos y Producción sigue andando: la ficha del pedido, buscar uno puntual y los de
// una empresa. Con Producción además (o Producción solo), la lista sigue.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const q = (o) => `?${new URLSearchParams(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))}`;

test('perfil Logística: sin la lista de pedidos; la ficha y la búsqueda puntual siguen', async () => {
  const lu = await usuario('lu-sinped', { profile: 'logistica' });
  const mixta = await usuario('mixta-sinped', { perfiles: ['produccion', 'logistica'] });
  const pepe = await usuario('pepe-sinped', { profile: 'produccion' });
  const emp = (await call('POST', '/records/company', { props: { name: `Empresa Sin Pedidos ${RUN}` } })).data;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido Logistica ${RUN}` }, associations: [emp.id] })).data;
  const L = { 'x-dev-user': lu.email };

  // La lista de la pantalla Pedidos (50 por página, filtros, paginar): no.
  for (const params of [{}, { limit: '50' }, { limit: '5', filters: [{ prop: 'hs_pipeline_stage', op: 'has' }] }, { limit: '5', offset: '5' }]) {
    const r = await call('GET', `/records/order${q(params)}`, undefined, L);
    assert.equal(r.status, 403, JSON.stringify(params));
    assert.match(r.data.error, /no está en el perfil Logística/);
  }
  assert.equal((await call('POST', '/records/order/search', { limit: 50 }, L)).status, 403);
  // Sus vistas, seleccionar todos, editar en lote y exportar: tampoco.
  assert.equal((await call('GET', '/views/order', undefined, L)).status, 403);
  assert.equal((await call('GET', '/records/order/ids', undefined, L)).status, 403);
  assert.equal((await call('POST', '/records/order/batch', { ids: [ped.id], props: { hs_order_name: 'x' } }, L)).status, 403);
  assert.equal((await call('GET', '/export/order', undefined, L)).status, 403);

  // Lo que usan Entregas, Recorridos, la app y el buscador de arriba: un pedido puntual, pocos resultados.
  const busca = await call('GET', `/records/order${q({ q: `Logistica ${RUN}`, limit: '6' })}`, undefined, L);
  assert.equal(busca.status, 200, JSON.stringify(busca.data));
  assert.deepEqual(busca.data.results.map((r) => r.id), [ped.id]);
  assert.equal((await call('GET', `/search${q({ q: `Logistica ${RUN}` })}`, undefined, L)).status, 200);
  // Los pedidos de una empresa y la ficha (y la vista previa) del pedido.
  const deEmp = await call('GET', `/records/order${q({ associated_with: String(emp.id) })}`, undefined, L);
  assert.equal(deEmp.status, 200, JSON.stringify(deEmp.data));
  assert.deepEqual(deEmp.data.results.map((r) => r.id), [ped.id]);
  assert.equal((await call('GET', `/records/order/${ped.id}`, undefined, L)).status, 200);
  assert.equal((await call('GET', `/records/order/${ped.id}/products`, undefined, L)).status, 200);
  // Cronograma y Entregas, como siempre.
  assert.equal((await call('GET', '/cronograma?desde=2026-12-07&hasta=2026-12-13', undefined, L)).status, 200);
  assert.equal((await call('GET', '/remitos/revisar/cuantos', undefined, L)).status, 200);

  // Con Producción (solo o además de Logística), la lista sigue.
  for (const u of [mixta, pepe]) {
    const r = await call('GET', `/records/order${q({ limit: '50' })}`, undefined, { 'x-dev-user': u.email });
    assert.equal(r.status, 200, u.name);
    assert.equal((await call('GET', '/views/order', undefined, { 'x-dev-user': u.email })).status, 200, u.name);
  }

  // Claude, igual: la lista y los totales no; buscar uno, los de una empresa y la ficha sí.
  const deLu = herramienta(await tokenDe(lu));
  const lista = await deLu('search_records', { object_type: 'order' });
  assert.equal(lista.isError, true);
  assert.match(lista.content[0].text, /no está en el perfil Logística/);
  assert.equal((await deLu('report', { object_type: 'order', group_by: ['hs_pipeline_stage'] })).isError, true);
  assert.equal((await deLu('editar_en_lote', { type: 'order', ids: [ped.id], props: { hs_order_name: 'x' } })).isError, true);
  const uno = await deLu('search_records', { object_type: 'order', query: `Logistica ${RUN}`, limit: 5 });
  assert.equal(uno.isError, undefined, uno.content?.[0]?.text);
  assert.equal((await deLu('search_records', { object_type: 'order', associated_with: emp.id })).isError, undefined);
  assert.equal((await deLu('get_record', { id: ped.id })).isError, undefined);
  const dePepe = herramienta(await tokenDe(pepe));
  assert.equal((await dePepe('search_records', { object_type: 'order' })).isError, undefined);
});

test('perfil Logística: no crea pedidos y no tiene la pantalla Productos', async () => {
  const lu = await usuario('lu-crea', { profile: 'logistica' });
  const pepe = await usuario('pepe-crea', { profile: 'produccion' });
  const L = { 'x-dev-user': lu.email };
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido Clonar ${RUN}` } })).data;

  // Crear o clonar un pedido: no, por la pantalla ni por Claude.
  const nuevo = await call('POST', '/records/order', { props: { hs_order_name: `Pedido de Lu ${RUN}` } }, L);
  assert.equal(nuevo.status, 403);
  assert.match(nuevo.data.error, /Crear pedidos no está en el perfil Logística/);
  assert.equal((await call('POST', `/records/order/${ped.id}/clone`, {}, L)).status, 403);
  const deLu = herramienta(await tokenDe(lu));
  const c = await deLu('create_record', { object_type: 'order', properties: { hs_order_name: `Pedido Claude ${RUN}` } });
  assert.equal(c.isError, true);
  assert.match(c.content[0].text, /Crear pedidos no está en el perfil Logística/);
  // Producción sí.
  assert.equal((await call('POST', '/records/order', { props: { hs_order_name: `Pedido de Pepe ${RUN}` } }, { 'x-dev-user': pepe.email })).status, 201);

  // Productos: las dos listas no; la ficha de un producto (la abre desde el pedido y Producción) sí.
  assert.equal((await call('GET', '/productos/vendidos', undefined, L)).status, 403);
  const notas = await call('GET', '/productos/notas', undefined, L);
  assert.equal(notas.status, 403);
  assert.match(notas.data.error, /Productos no está en el perfil Logística/);
  assert.equal((await call('GET', `/productos/sku/SKU-${RUN}`, undefined, L)).status, 200);
  assert.equal((await deLu('notas_de_producto', { vendidos: true })).isError, true);
  assert.equal((await deLu('notas_de_producto', {})).isError, true);
  assert.equal((await deLu('notas_de_producto', { sku: `SKU-${RUN}` })).isError, undefined);
  for (const r of ['/productos/vendidos', '/productos/notas']) assert.equal((await call('GET', r, undefined, { 'x-dev-user': pepe.email })).status, 200, r);
});
