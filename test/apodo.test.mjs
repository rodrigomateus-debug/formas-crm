// Apodo con el que saluda el Hub (src/worker/apodo.ts, web/src/Apodo.tsx; pedido de Rodrigo del 17/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} Prueba ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const apodoDe = async (u) => (await call('GET', '/meta', undefined, como(u))).data.me.apodo ?? null;

test('apodo: cada uno el suyo, el admin el de todos; vacío vuelve al primer nombre', async () => {
  const ana = await usuario('Anabela', { profile: 'comercial' });
  const pro = await usuario('Prudencia', { profile: 'produccion' });
  const mira = await usuario('Mirta', { profile: 'comercial', role: 'viewer' });
  // Usuarios de antes del cambio: sin apodo.
  assert.equal(await apodoDe(ana), null);

  // Cada uno el suyo, con espacios de más limpios; también «Solo mira» (no toca datos del CRM).
  assert.equal((await call('PUT', '/me/apodo', { apodo: '  Ani  ' }, como(ana))).data.apodo, 'Ani');
  assert.equal(await apodoDe(ana), 'Ani');
  assert.equal((await call('PUT', '/me/apodo', { apodo: 'Mir' }, como(mira))).status, 200);
  // Viene en la lista de usuarios de /meta para los demás.
  assert.equal((await call('GET', '/meta', undefined, como(pro))).data.users.find((u) => u.id === ana.id).apodo, 'Ani');

  // Validaciones.
  assert.equal((await call('PUT', '/me/apodo', { apodo: 'x'.repeat(31) }, como(ana))).status, 400);
  assert.equal((await call('PUT', '/me/apodo', { apodo: '<b>' }, como(ana))).status, 400);
  assert.equal((await call('PUT', '/me/apodo', { apodo: 3 }, como(ana))).status, 400);
  assert.equal(await apodoDe(ana), 'Ani', 'lo inválido no pisa lo que tenía');

  // El de otra persona: solo un administrador (Configuración → Usuarios).
  assert.equal((await call('PATCH', `/users/${pro.id}`, { apodo: 'Pru' }, como(ana))).status, 403);
  assert.equal((await call('PATCH', `/users/${pro.id}`, { apodo: 'Pru' })).status, 200);
  assert.equal(await apodoDe(pro), 'Pru');
  // Vacío: sin apodo (el saludo vuelve al primer nombre). Lo demás del usuario no cambia.
  assert.equal((await call('PATCH', `/users/${pro.id}`, { apodo: '' })).status, 200);
  assert.equal(await apodoDe(pro), null);
  assert.equal((await call('GET', '/meta', undefined, como(pro))).data.me.profile, 'produccion');
  assert.equal((await call('PUT', '/me/apodo', { apodo: null }, como(ana))).status, 200);
  assert.equal(await apodoDe(ana), null);
});

test('apodo desde Claude: apodo_guardar y list_users, con los permisos de la pantalla', async () => {
  const vera = await usuario('Veronica', { profile: 'comercial' });
  const otra = await usuario('Otilia', { profile: 'comercial' });
  const deVera = mcpDe(await tokenDe(vera));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };

  const r = ok(await deVera('apodo_guardar', { apodo: 'Vero' }));
  assert.equal(r.apodo, 'Vero');
  assert.equal(r.saludo, 'Hola, Vero');
  assert.equal(await apodoDe(vera), 'Vero', 'lo mismo que ve la pantalla');
  assert.equal(ok(await deVera('list_users')).users.find((u) => u.id === vera.id).apodo, 'Vero');

  // El de otra persona: no, con el mismo mensaje que la pantalla.
  const no = await deVera('apodo_guardar', { apodo: 'Oti', user_id: otra.id });
  const p = await call('PATCH', `/users/${otra.id}`, { apodo: 'Oti' }, como(vera));
  assert.equal(no.isError, true);
  assert.equal(no.content[0].text, `Error: ${p.data.error}`);
  assert.equal(await apodoDe(otra), null);

  // Sin apodo: saluda con el primer nombre.
  assert.equal(ok(await deVera('apodo_guardar', { apodo: null })).saludo, 'Hola, Veronica');
});
