// Etapas del pedido según la unidad (pedido de Rodrigo del 17/12/2026, src/worker/etapasPedido.ts): Corporate no usa
// «$ Pendiente de Anticipo» y su «Pendiente Boceto Digital» se llama «Pendiente de boceto u OC». Una sola lista de etapas:
// donde se mezclan unidades, «Pendiente boceto / OC». Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
const BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9';
const CORPORATE = 58079782;
const SHOP = 57132078;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => {
  const r = (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return JSON.parse(r.content[0].text);
};
const tablero = async (q, headers) => (await call('GET', `/board-prop/order?prop=hs_pipeline_stage&q=${encodeURIComponent(q)}`, undefined, headers)).data.columns;
const etapaDe = (meta) => meta.properties.find((p) => p.object_type === 'order' && p.name === 'hs_pipeline_stage');

test('Corporate: sin anticipo y con «Pendiente de boceto u OC»; «Todos» junto', async () => {
  const corp = await usuario('corp-etapas', { profile: 'comercial', team_id: CORPORATE });
  const shop = await usuario('shop-etapas', { profile: 'comercial', team_id: SHOP });
  const C = { 'x-dev-user': corp.email };
  const oC = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Corp ${RUN}`, unidad_de_negocio: 'CORPORATE', owner_id: corp.id, hs_pipeline_stage: BOCETO } })).data;
  const oS = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Shop ${RUN}`, unidad_de_negocio: 'FORMAS SHOP', owner_id: shop.id, hs_pipeline_stage: BOCETO } })).data;
  assert.ok(oC.id && oS.id);

  // Tablero solo con Corporate: sin la columna del anticipo y con el nombre de Corporate.
  let cols = await tablero(`PDV Corp ${RUN}`);
  assert.ok(!cols.some((c) => c.value === ANTICIPO), 'sin anticipo');
  assert.equal(cols.find((c) => c.value === BOCETO).label, 'Pendiente de boceto u OC');
  assert.equal(cols.find((c) => c.value === BOCETO).total, 1);
  // Solo Shop: como siempre.
  cols = await tablero(`PDV Shop ${RUN}`);
  assert.ok(cols.some((c) => c.value === ANTICIPO));
  assert.equal(cols.find((c) => c.value === BOCETO).label, 'Pendiente Boceto Digital');
  // Juntos («Todos»): una sola columna para los dos, con el nombre mezclado, y el anticipo.
  cols = await tablero(RUN);
  assert.ok(cols.some((c) => c.value === ANTICIPO));
  assert.equal(cols.find((c) => c.value === BOCETO).label, 'Pendiente boceto / OC');
  assert.equal(cols.find((c) => c.value === BOCETO).total, 2, 'los dos en la misma etapa');
  // La comercial de Corporate ve solo lo suyo: su tablero, como Corporate.
  cols = await tablero(RUN, C);
  assert.ok(!cols.some((c) => c.value === ANTICIPO));
  assert.equal(cols.find((c) => c.value === BOCETO).label, 'Pendiente de boceto u OC');

  // Sus filtros y desplegables (meta): sin anticipo y con su nombre. La de Shop, como siempre; el admin, la lista entera.
  const mC = etapaDe((await call('GET', '/meta', undefined, C)).data);
  assert.ok(!mC.options.some((o) => o.value === ANTICIPO));
  assert.equal(mC.options.find((o) => o.value === BOCETO).label, 'Pendiente de boceto u OC');
  const mS = etapaDe((await call('GET', '/meta', undefined, { 'x-dev-user': shop.email })).data);
  assert.ok(mS.options.some((o) => o.value === ANTICIPO));
  assert.equal(mS.options.find((o) => o.value === BOCETO).label, 'Pendiente Boceto Digital');
  const mA = etapaDe((await call('GET', '/meta')).data);
  assert.equal(mA.options.find((o) => o.value === BOCETO).label, 'Pendiente Boceto Digital', 'Configuración sigue con el nombre guardado');

  // Sigue sin poder pasar un pedido de Corporate al anticipo (también como administrador).
  assert.equal((await call('PATCH', `/records/order/${oC.id}`, { props: { hs_pipeline_stage: ANTICIPO } }, C)).status, 400);

  // Conector: las etapas de cada unidad, el nombre en el pedido y la misma regla al mover.
  const mcp = herramienta(await tokenDe(corp));
  const props = await mcp('list_properties', { object_type: 'order', query: 'hs_pipeline_stage' });
  const etapa = props.find((p) => p.name === 'hs_pipeline_stage');
  assert.ok(!etapa.etapas_por_unidad.CORPORATE.some((o) => o.value === ANTICIPO));
  assert.equal(etapa.etapas_por_unidad.CORPORATE.find((o) => o.value === BOCETO).label, 'Pendiente de boceto u OC');
  assert.ok(etapa.etapas_por_unidad['FORMAS SHOP'].some((o) => o.value === ANTICIPO));
  assert.equal((await mcp('get_record', { id: oC.id, activity_limit: 0 })).etapa_nombre, 'Pendiente de boceto u OC');
  const r = await (await fetch(`${CRM}/mcp/${await tokenDe(corp)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_record', arguments: { id: oC.id, properties: { hs_pipeline_stage: ANTICIPO } } } }) })).json();
  assert.match(r.result.content[0].text, /solo para Formas Shop y No Estrés/);
});
