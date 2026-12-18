// Los pedidos vienen de Finnegans (pedido de Rodrigo del 18/12/2026; src/worker/pedidosAMano.ts): nadie los crea a mano, ni
// por la pantalla, ni por la API, ni por Claude; tampoco clonando ni importando. Se siguen moviendo y editando. La llave
// «Crear pedidos a mano» de Configuración deja crear solo a los administradores. Que «Traer pedidos» los sigue creando con
// la llave apagada lo prueba test/produccion-traer.test.mjs. Al terminar, la llave vuelve a como estaba (sin guardar).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

after(() => sql("DELETE FROM settings WHERE key = 'pedidos_a_mano'"));

test('pedidos: nadie los crea a mano (pantalla, API, clonar, importar, Claude); editarlos sigue', async () => {
  // Uno que ya existe (como los que entran de Finnegans), armado antes de apagar.
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido Existente ${RUN}` } })).data;
  assert.ok(ped?.id, JSON.stringify(ped));
  const andrea = await usuario('andrea-sinped', { profile: 'comercial' });
  const bo = await usuario('bo-sinped', { perfiles: ['backoffice'] });
  const pepe = await usuario('pepe-sinped', { profile: 'produccion' });
  const jefa = await usuario('jefa-sinped', { role: 'admin' });

  // Apagada (como viene en producción): nadie, tampoco el administrador.
  const apagar = await call('PUT', '/config/pedidos-a-mano', { prendida: false });
  assert.equal(apagar.status, 200, JSON.stringify(apagar.data));
  assert.equal((await call('GET', '/meta')).data.crea_pedidos, false, 'sin «Crear pedido» en la pantalla');
  for (const h of [{}, ...[andrea, bo, pepe, jefa].map((u) => ({ 'x-dev-user': u.email }))]) {
    const r = await call('POST', '/records/order', { props: { hs_order_name: `No ${RUN}` } }, h);
    assert.equal(r.status, 403, JSON.stringify(h));
    assert.match(r.data.error, /Los pedidos vienen de Finnegans/);
  }
  assert.equal((await call('POST', `/records/order/${ped.id}/clone`, {})).status, 403);
  const imp = await call('POST', '/import/order', { rows: [{ hs_order_name: `Importado ${RUN}` }] });
  assert.equal(imp.status, 403);
  assert.match(imp.data.error, /Los pedidos vienen de Finnegans/);
  assert.equal((await call('GET', `/records/order?q=${encodeURIComponent(`No ${RUN}`)}`)).data.results.length, 0, 'no quedó ninguno creado');

  // Por Claude, igual.
  const deAndrea = herramienta(await tokenDe(andrea));
  const c = await deAndrea('create_record', { object_type: 'order', properties: { hs_order_name: `Claude ${RUN}` } });
  assert.equal(c.isError, true);
  assert.match(c.content[0].text, /Los pedidos vienen de Finnegans/);
  const deJefa = herramienta(await tokenDe(jefa));
  assert.equal((await deJefa('create_record', { object_type: 'order', properties: { hs_order_name: `Claude ${RUN}` } })).isError, true);
  assert.equal((await deJefa('clonar_registro', { type: 'order', id: ped.id })).isError, true);
  const tools = (await (await fetch(`${CRM}/mcp/${await tokenDe(andrea)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json()).result.tools;
  assert.match(tools.find((t) => t.name === 'create_record').description, /pedidos NO se crean a mano/);

  // Editar y mover sigue: por la pantalla y por Claude.
  const edit = await call('PATCH', `/records/order/${ped.id}`, { props: { hs_order_name: `Pedido Editado ${RUN}` } });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  const upd = await deJefa('update_record', { id: ped.id, properties: { hs_order_name: `Pedido Editado Claude ${RUN}` } });
  assert.equal(upd.isError, undefined, upd.content?.[0]?.text);
  // Contactos, empresas y negocios se siguen creando.
  assert.equal((await call('POST', '/records/company', { props: { name: `Empresa Sigue ${RUN}` } })).status, 201);
});

test('llave «Crear pedidos a mano»: prendida, solo administradores; solo un administrador la cambia', async () => {
  const andrea = await usuario('andrea-llave', { profile: 'comercial' });
  const jefa = await usuario('jefa-llave', { role: 'admin' });
  const A = { 'x-dev-user': andrea.email };
  const nadaAdmin = await call('PUT', '/config/pedidos-a-mano', { prendida: true }, A);
  assert.equal(nadaAdmin.status, 403);
  assert.equal((await call('PUT', '/config/pedidos-a-mano', { prendida: 'si' })).status, 400);

  const prender = await call('PUT', '/config/pedidos-a-mano', { prendida: true });
  assert.equal(prender.status, 200, JSON.stringify(prender.data));
  const estado = (await call('GET', '/config/pedidos-a-mano', undefined, A)).data;
  assert.equal(estado.prendida, true);
  assert.equal(estado.puedo, false, 'la comercial sigue sin poder');
  assert.equal((await call('GET', '/meta', undefined, A)).data.crea_pedidos, false);
  assert.equal((await call('GET', '/meta', undefined, { 'x-dev-user': jefa.email })).data.crea_pedidos, true);

  const r = await call('POST', '/records/order', { props: { hs_order_name: `Andrea ${RUN}` } }, A);
  assert.equal(r.status, 403);
  assert.match(r.data.error, /Solo un administrador puede crear uno a mano/);
  const ok = await call('POST', '/records/order', { props: { hs_order_name: `De la jefa ${RUN}` } }, { 'x-dev-user': jefa.email });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal((await herramienta(await tokenDe(jefa))('create_record', { object_type: 'order', properties: { hs_order_name: `Jefa Claude ${RUN}` } })).isError, undefined);

  // Se vuelve a apagar.
  assert.equal((await call('PUT', '/config/pedidos-a-mano', { prendida: false })).data.prendida, false);
  assert.equal((await call('POST', '/records/order', { props: { hs_order_name: `Otra ${RUN}` } }, { 'x-dev-user': jefa.email })).status, 403);
});
