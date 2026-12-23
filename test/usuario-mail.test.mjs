// Cambiar el mail con el que entra un usuario (PATCH /users/:id con email, Configuración → Usuarios; 23/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} Prueba ${RUN}`, role: 'member', profile: 'comercial', ...extra })).data;
const con = (email) => ({ 'x-dev-user': email });
const fila = async (id) => (await call('GET', '/users')).data.find((u) => u.id === id);

test('mail de ingreso: entra con el nuevo, no con el anterior, y sigue siendo el mismo usuario', async () => {
  const u = await usuario('mudanza', { perfiles: ['comercial', 'backoffice'] });
  const nuevo = `mudanza.${RUN}@formaspublicitarias.com`;
  const r = await call('PATCH', `/users/${u.id}`, { email: `  ${nuevo.toUpperCase()} ` });
  assert.equal(r.status, 200, r.data?.error);
  assert.equal(r.data.email, nuevo, 'sin espacios y en minúscula');
  const me = await call('GET', '/meta', undefined, con(nuevo));
  assert.equal(me.data.me.id, u.id);
  assert.equal((await call('GET', '/meta', undefined, con(u.email))).status, 403, 'con el anterior no entra');
  const f = await fila(u.id);
  assert.equal(f.perfiles, u.perfiles);
  assert.equal(f.name, u.name);
  // Guardar el mismo no hace nada.
  assert.equal((await call('PATCH', `/users/${u.id}`, { email: nuevo })).data.email, undefined);
});

test('mail de ingreso: lo que no se puede, y nada queda guardado a medias', async () => {
  const u = await usuario('fija');
  const otro = await usuario('ocupada');
  const baja = await usuario('eliminada');
  await call('DELETE', `/users/${baja.id}`, {});
  const no = async (id, body, status, headers) => {
    const r = await call('PATCH', `/users/${id}`, body, headers);
    assert.equal(r.status, status, JSON.stringify([body, r.data]));
    return r.data.error;
  };
  for (const email of ['', 'sin-arroba', 'a b@formas.ar', `x;y.${RUN}@formas.ar`, `x.${RUN}@deposito.invalid`, null]) await no(u.id, { email }, 400);
  assert.match(await no(u.id, { email: otro.email.toUpperCase(), apodo: 'Fifi' }, 400), /Ya hay un usuario/);
  assert.match(await no(u.id, { email: baja.email }, 400), /eliminado/);
  assert.match(await no(u.id, { email: `fija.${RUN}@afuera.com` }, 400), /Solo mira/);
  await no(u.id, { email: `fija2.${RUN}@formas.ar` }, 403, con(otro.email));
  const f = await fila(u.id);
  assert.equal(f.email, u.email);
  assert.equal(f.apodo ?? null, null, 'el apodo que venía junto tampoco se guardó');
  // De afuera, sí con «Solo mira» (también en el mismo pedido).
  assert.equal((await call('PATCH', `/users/${u.id}`, { email: `fija.${RUN}@afuera.com`, role: 'viewer' })).status, 200);

  // Un administrador que no es superadmin: ni el propio, ni el de un superadmin, ni el de quien aprueba facturas.
  const adm = await usuario('jefa', { profile: 'admin' });
  const sup = await usuario('super', { profile: 'admin' });
  assert.equal((await call('PATCH', `/users/${sup.id}`, { superadmin: true })).status, 200);
  assert.equal((await call('PATCH', `/users/${otro.id}`, { aprueba_facturas: true })).status, 200);
  await no(adm.id, { email: `jefa2.${RUN}@formas.ar` }, 400, con(adm.email));
  await no(sup.id, { email: `super2.${RUN}@formas.ar` }, 403, con(adm.email));
  await no(otro.id, { email: `ocupada2.${RUN}@formas.ar` }, 403, con(adm.email));
  assert.equal((await call('PATCH', `/users/${otro.id}`, { email: `ocupada2.${RUN}@formas.ar` })).status, 200, 'un superadmin sí');
  const principal = (await call('GET', '/users')).data.find((x) => x.principal);
  if (principal) await no(principal.id, { email: `principal2.${RUN}@formas.ar` }, 400, con(sup.email));
  for (const x of [adm, sup]) await call('DELETE', `/users/${x.id}`, {});
  await call('PATCH', `/users/${otro.id}`, { aprueba_facturas: false });
});

test('mail de ingreso: si Gmail y el calendario se leen de una lista, la casilla se cambia ahí', async (t) => {
  const u = await usuario('listada');
  const nuevo = `listada.${RUN}@formaspublicitarias.com`;
  for (const cual of ['gmail', 'calendar']) {
    const antes = (await call('GET', `/${cual}`)).data.config;
    t.after(() => call('PUT', `/${cual}`, antes));
    assert.equal((await call('PUT', `/${cual}`, { ...antes, users: ['otra@formas.ar', u.email] })).status, 200);
  }
  assert.equal((await call('PATCH', `/users/${u.id}`, { email: nuevo })).status, 200);
  for (const cual of ['gmail', 'calendar']) assert.deepEqual((await call('GET', `/${cual}`)).data.config.users, ['otra@formas.ar', nuevo]);
});

test('mail de ingreso desde Claude: usuario_mail_cambiar, con los permisos de la pantalla', async () => {
  const u = await usuario('conector');
  const adm = await usuario('admconector', { profile: 'admin' });
  const mcp = async (de, args) => {
    const { token } = (await call('POST', '/tokens', { name: `MCP ${de.name}`, source: 'mcp', user_id: de.id })).data;
    return (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'usuario_mail_cambiar', arguments: args } }) })).json()).result;
  };
  const email = `conector2.${RUN}@formas.ar`;
  assert.equal((await mcp(u, { user_id: u.id, email })).isError, true, 'una vendedora no');
  const r = await mcp(adm, { user_id: u.id, email });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.equal(r.structuredContent.email, email);
  await call('DELETE', `/users/${adm.id}`, {});
});
