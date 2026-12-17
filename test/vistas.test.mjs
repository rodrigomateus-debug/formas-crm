// «Guardar» de las vistas (pedido de Rodrigo del 10/12/2026): guardar en una vista la cambia (solo quien la creó o un
// administrador); guardar en «Todos» o «Míos» guarda cómo se abre esa pestaña para quien guarda, sin crear una vista;
// crear una vista nueva va aparte. Lo mismo por el conector de Claude (vistasMcp.ts), con los permisos de la pantalla.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const datos = (r) => JSON.parse(r.content[0].text);

test('vistas: «Guardar» en Todos y Míos es de cada uno y no crea vistas', async () => {
  const ana = await usuario('ana-vistas'), beto = await usuario('beto-vistas');
  const antes = (await call('GET', '/views/order', undefined, como(ana))).data.length;
  const cfg = { q: 'acme', groups: [], columns: ['hs_order_name'], sort: 'hs_lastmodifieddate', dir: 'desc', owners: [], mode: 'table' };
  assert.equal((await call('PUT', '/views/order/defecto/all', { config: cfg }, como(ana))).status, 200);
  assert.equal((await call('GET', '/views/order', undefined, como(ana))).data.length, antes, 'no crea una vista nueva');
  assert.deepEqual((await call('GET', '/views/order/defecto', undefined, como(ana))).data, { all: cfg, mine: null });
  assert.deepEqual((await call('GET', '/meta', undefined, como(ana))).data.vistas_defecto.order.all, cfg, 'viene en /meta');
  // Es solo de quien lo guardó.
  assert.deepEqual((await call('GET', '/views/order/defecto', undefined, como(beto))).data, { all: null, mine: null });
  // Pisa lo anterior; borrarlo la vuelve a como viene.
  await call('PUT', '/views/order/defecto/all', { config: { ...cfg, q: 'otra' } }, como(ana));
  assert.equal((await call('GET', '/views/order/defecto', undefined, como(ana))).data.all.q, 'otra');
  await call('DELETE', '/views/order/defecto/all', undefined, como(ana));
  assert.equal((await call('GET', '/views/order/defecto', undefined, como(ana))).data.all, null);
  // Validaciones.
  assert.equal((await call('PUT', '/views/order/defecto/otra', { config: cfg }, como(ana))).status, 400);
  assert.equal((await call('PUT', '/views/order/defecto/mine', {}, como(ana))).status, 400);
  // Producción: quien tiene la pantalla guarda sus pestañas; Ventas no tiene Producción.
  const ceci = await usuario('ceci-vistas', { profile: 'produccion' });
  const prod = { q: '', unidades: [], persona: 'yo', cerrados: true, modo: 'lista' };
  assert.equal((await call('PUT', '/views/produccion/defecto/mine', { config: prod }, como(ceci))).status, 200);
  assert.deepEqual((await call('GET', '/views/produccion/defecto', undefined, como(ceci))).data.mine, prod);
  assert.equal((await call('PUT', '/views/produccion/defecto/mine', { config: prod }, como(ana))).status, 403);
  // Logística no tiene la pantalla Pedidos: tampoco sus pestañas.
  const lu = await usuario('lu-vistas', { profile: 'logistica' });
  assert.equal((await call('PUT', '/views/order/defecto/all', { config: cfg }, como(lu))).status, 403);
});

test('vistas por el conector: el mismo modelo y los mismos permisos que «Guardar»', async () => {
  const ana = await usuario('ana-vmcp'), beto = await usuario('beto-vmcp');
  const mcpAna = mcpDe(await tokenDe(ana)), mcpBeto = mcpDe(await tokenDe(beto));
  // Crear una vista nueva es un camino aparte (con nombre y sin vista).
  const nueva = datos(await mcpAna('vista_guardar', { modulo: 'deal', nombre: `Mis negocios ${RUN}`, la_ve: 'todos', config: { q: 'x', groups: [], columns: ['dealname'], sort: 'createdate', dir: 'desc' } }));
  assert.ok(nueva.id);
  assert.match(nueva.url, new RegExp(`/deals\\?v=${nueva.id}$`));
  // Guardar en esa vista la cambia.
  datos(await mcpAna('vista_guardar', { modulo: 'deal', vista: nueva.id, config: { q: 'y', groups: [], columns: ['dealname'], sort: 'createdate', dir: 'desc' } }));
  const lista = datos(await mcpBeto('vistas', { modulo: 'deal' }));
  const vista = lista.vistas.find((v) => v.id === nueva.id);
  assert.equal(vista.config.q, 'y');
  assert.equal(vista.la_ve, 'todos');
  assert.equal(vista.puede_cambiarla, false);
  // Otro no la puede cambiar (el mismo «no» de la pantalla).
  const no = await mcpBeto('vista_guardar', { modulo: 'deal', vista: nueva.id, config: { q: 'z' } });
  assert.equal(no.isError, true);
  assert.match(no.content[0].text, /Solo quien creó la vista/);
  // «Todos» y «Míos»: se guardan para quien guarda.
  datos(await mcpBeto('vista_guardar', { modulo: 'deal', vista: 'mine', config: { q: 'beto', groups: [], columns: ['dealname'], sort: 'createdate', dir: 'desc' } }));
  assert.equal(datos(await mcpBeto('vistas', { modulo: 'deal' })).mios.config.q, 'beto');
  assert.equal(datos(await mcpAna('vistas', { modulo: 'deal' })).mios.guardada, false);
  assert.equal((await call('GET', '/views/deal/defecto', undefined, como(beto))).data.mine.q, 'beto', 'lo ve la pantalla');
  datos(await mcpBeto('vista_guardar', { modulo: 'deal', vista: 'mine', volver_a_como_viene: true }));
  assert.equal(datos(await mcpBeto('vistas', { modulo: 'deal' })).mios.guardada, false);
  // Logística: sin las vistas de Pedidos, como en la pantalla.
  const lu = await usuario('lu-vmcp', { profile: 'logistica' });
  const r = await mcpDe(await tokenDe(lu))('vistas', { modulo: 'order' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no está en el perfil Logística/);
});
