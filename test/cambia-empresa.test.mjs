// Cambiar de empresa (docs/EMPRESAS.md): la marca que muestra el pase al otro Hub la da solo un administrador, desde la pantalla o
// desde Claude. Qué hubs salen con la marca lo prueba test/empresas.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const tokenDe = async (u) => (await call('POST', '/api/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const claude = async (token, name, args = {}) => {
  const r = await call('POST', `/mcp/${token}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const c = r.data.result;
  return c.isError ? { error: c.content[0].text } : JSON.parse(c.content[0].text);
};

test('la marca «Cambia de empresa» la da un administrador', async () => {
  const crear = async (n, extra) => (await call('POST', '/api/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const u = await crear('pasa', { profile: 'marketing' }), otra = await crear('mira', { profile: 'comercial' });
  const { me } = (await call('GET', '/api/meta')).data;
  const admin = await tokenDe(me), suyo = await tokenDe(u);
  const marca = async (id) => !!(await claude(admin, 'list_users')).users.find((x) => x.id === id).cambia_empresa;
  assert.equal(await marca(u.id), false, 'arranca sin la marca');
  assert.equal((await call('PATCH', `/api/users/${u.id}`, { cambia_empresa: true })).status, 200);
  assert.equal(await marca(u.id), true);
  assert.equal((await call('PATCH', `/api/users/${u.id}`, { name: `pasa ${RUN}` })).status, 200);
  assert.equal(await marca(u.id), true, 'cambiar otra cosa no la toca');
  assert.ok((await claude(suyo, 'usuario_cambia_empresa', { user_id: otra.id, si: true })).error, 'quien la tiene no la reparte');
  assert.equal(await marca(otra.id), false);
  assert.equal((await claude(admin, 'usuario_cambia_empresa', { user_id: u.id, si: false })).cambia_empresa, false);
  assert.equal(await marca(u.id), false);
});
