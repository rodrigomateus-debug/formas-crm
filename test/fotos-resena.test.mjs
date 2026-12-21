// «Pedir fotos y reseña» al entregar (src/worker/fotosResena.ts, pedido de Rodrigo del 21/12/2026): la configuración por
// pantalla y por el conector, solo administradores, con las mismas validaciones. La tarea al entregar se prueba en
// pedidos.test.mjs (con ClickUp simulado). Datos inventados (el repositorio es público).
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
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('fotos y reseña: configuración por pantalla y conector, solo administradores', async (t) => {
  const antes = (await call('GET', '/tareas-automaticas/fotos-resena')).data;
  t.after(() => call('PUT', '/tareas-automaticas/fotos-resena', { activo: antes.activo, dias: antes.dias, unidades: antes.unidades, owner_id: antes.owner_id }));
  assert.ok(Array.isArray(antes.responsables));

  const posventa = await usuario('posventa-fotos', { profile: 'comercial' });
  const ok = await call('PUT', '/tareas-automaticas/fotos-resena', { owner_id: posventa.id, dias: 10, unidades: ['formas shop', 'NO ESTRÉS'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.owner_id, posventa.id);
  assert.equal(ok.data.dias, 10);
  assert.deepEqual(ok.data.unidades, ['FORMAS SHOP', 'NO ESTRÉS']);

  // Validaciones: días entre 1 y 30, unidades conocidas, una persona activa.
  assert.equal((await call('PUT', '/tareas-automaticas/fotos-resena', { dias: 0 })).status, 400);
  assert.equal((await call('PUT', '/tareas-automaticas/fotos-resena', { unidades: ['OTRA'] })).status, 400);
  assert.equal((await call('PUT', '/tareas-automaticas/fotos-resena', { owner_id: 999999999 })).status, 400);

  // Otra persona (no administradora) no la ve ni la cambia, tampoco por Claude.
  const vende = await usuario('vende-fotos', { profile: 'comercial' });
  assert.equal((await call('GET', '/tareas-automaticas/fotos-resena', undefined, { 'x-dev-user': vende.email })).status, 403);
  assert.equal((await call('PUT', '/tareas-automaticas/fotos-resena', { dias: 5 }, { 'x-dev-user': vende.email })).status, 403);
  const deVende = mcpDe(await tokenDe(vende));
  assert.equal((await deVende('fotos_resena_config', { dias: 5 })).isError, true, 'solo administradores');

  // El administrador, por el conector: mira y cambia por la misma ruta.
  const admin = (await call('GET', '/me')).data;
  const deAdmin = mcpDe(await tokenDe(admin.user ?? admin));
  const visto = await deAdmin('fotos_resena_config');
  assert.equal(visto.structuredContent.owner_id, posventa.id);
  const cambio = await deAdmin('fotos_resena_config', { dias: 8, activo: false });
  assert.equal(cambio.structuredContent.dias, 8);
  assert.equal(cambio.structuredContent.activo, false);
  assert.equal(cambio.structuredContent.owner_id, posventa.id, 'lo que no se manda queda igual');
});
