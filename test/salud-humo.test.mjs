// Salud del Hub, parte 3: el resultado de la prueba de humo (scripts/humo.mjs → /api/salud/humo; saludMcp.ts salud_humo).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const TAG = RUN.replace(/\d/g, (d) => 'abcdefghij'[d]);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;

test('prueba de humo: el resultado queda en el Hub y lo que falló, en Salud del Hub; solo administradores', async () => {
  const vera = await usuario('vera-humo', { profile: 'comercial' });
  const resultado = { paginas: 18, fallas: [{ pagina: '/produccion', problema: `La API contestó 500 en /api/produccion ${TAG}` }], commit: 'abc1234def', corrida: 'https://github.com/x/y/actions/runs/1', motivo: 'deploy' };
  assert.equal((await call('POST', '/salud/humo', resultado, como(vera))).status, 403);
  assert.equal((await call('POST', '/salud/humo', resultado)).status, 200);
  const h = (await call('GET', '/salud/humo')).data.humo;
  assert.equal(h.ok, false);
  assert.equal(h.paginas, 18);
  assert.equal(h.fallas[0].pagina, '/produccion');
  assert.equal(h.motivo, 'deploy');
  assert.equal((await call('GET', '/salud/humo', undefined, como(vera))).status, 403);

  // Anotar como «humo» solo un administrador; una comercial no puede hacerse pasar por la prueba.
  const msg = `Prueba de humo: no cargó ${TAG}`;
  assert.equal((await call('POST', '/errores', { origen: 'humo', mensaje: msg, ruta: '/cronograma' }, como(vera))).status, 403);
  assert.equal((await call('POST', '/errores', { origen: 'humo', mensaje: msg, ruta: '/cronograma' })).status, 200);
  let e;
  for (let i = 0; i < 20 && !e; i++) {
    e = (await call('GET', '/salud/errores?origen=humo&limite=300')).data.errores.find((x) => x.mensaje === msg);
    if (!e) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(e, 'queda con origen humo');

  // Todo bien: sin fallas.
  assert.equal((await call('POST', '/salud/humo', { paginas: 18, fallas: [], motivo: 'mañana' })).status, 200);
  assert.equal((await call('GET', '/salud/humo')).data.humo.ok, true);

  // Desde Claude, solo administradores.
  const admin = await usuario('admin-humo', { role: 'admin' });
  const r = await (await fetch(`${CRM}/mcp/${await tokenDe(admin)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'salud_humo', arguments: {} } }) })).json();
  assert.equal(r.result.isError, undefined, r.result.content?.[0]?.text);
  assert.equal(r.result.structuredContent.humo.ok, true);
  const tools = (await (await fetch(`${CRM}/mcp/${await tokenDe(vera)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })).json()).result.tools.map((t) => t.name);
  assert.ok(!tools.includes('salud_humo'));
});
