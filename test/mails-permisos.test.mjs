// Mails según permisos (pedido de Rodrigo del 09/12/2026, src/worker/alcance.ts `mailVisibleSql`, docs/PERFILES.md): «si Martín
// le manda un mail a un cliente de Andrea, Andrea no debería poder ver en la actividad ese mail, a menos que Andrea tenga
// permisos para ver cosas de Martín». Vale en la ficha, la conversación, el detalle de la actividad y el conector de Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra = {}) => {
  const r = await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, profile: 'comercial', role: 'manager', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const mail = async (subject, owner, extra = {}, links) => {
  const r = await call('POST', '/activities', { type: 'email', direction: 'out', subject: `${subject} ${RUN}`, body: 'Hola', owner_id: owner, links, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};

test('mails: cada uno ve los suyos, los que lo incluyen y los de quienes tiene permiso de ver', async () => {
  const andrea = await usuario('andrea-mail');
  const martin = await usuario('martin-mail');
  const carmen = await usuario('carmen-mail');
  const pepe = await usuario('pepe-mail', { profile: 'produccion' });
  const A = { 'x-dev-user': andrea.email };
  const C = { 'x-dev-user': carmen.email };
  const cliente = (await call('POST', '/records/contact', { props: { email: `compras@cliente-${RUN}.com.ar`, firstname: 'Compras', origen_del_contacto: 'Linkedin', owner_id: andrea.id } })).data;
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido mails ${RUN}` } })).data;
  const L = [cliente.id];

  const deMartin = await mail('De Martín', martin.id, { meta: { from: martin.email, to: cliente.properties?.email ?? `compras@cliente-${RUN}.com.ar` } }, L);
  const conCopia = await mail('Martín con copia a Andrea', martin.id, { meta: { from: martin.email, to: `compras@cliente-${RUN}.com.ar`, cc: `Otro@formas.ar;${andrea.email.toUpperCase()}` } }, L);
  const casilla = await mail('Llegó también a Andrea', martin.id, { meta: { from: martin.email, to: 'lista@formas.ar', casillas: andrea.email } }, L);
  // Sin dueño (como los mails viejos de HubSpot sin propietario): al cargarlo queda a nombre de quien lo carga, así que se le saca.
  const sinDueno = (await call('PATCH', `/activities/${(await mail('Viejo de HubSpot sin propietario', null, {}, L)).id}`, { owner_id: null })).data;
  const deAndrea = await mail('De Andrea', andrea.id, { meta: { from: andrea.email } }, L);
  const nota = (await call('POST', '/activities', { type: 'note', body: `Nota de Martín ${RUN}`, owner_id: martin.id, links: L })).data;
  const enPedido = await mail('De Martín en un pedido', martin.id, {}, [pedido.id]);
  assert.equal(deMartin.owner_id, martin.id);
  assert.equal(sinDueno.owner_id, null, 'un mail se puede cargar sin dueño');

  const ficha = async (h, id = cliente.id, type = 'contact') => {
    const r = await call('GET', `/records/${type}/${id}/timeline`, undefined, h);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };

  // Andrea: su cliente, sin el mail de Martín (pero con su nota, que no es un mail).
  let t = await ficha(A);
  let ids = t.activities.map((x) => x.id);
  for (const x of [conCopia, casilla, sinDueno, deAndrea, nota]) assert.ok(ids.includes(x.id), x.subject || 'nota');
  assert.ok(!ids.includes(deMartin.id), 'el mail de Martín no está en la ficha de Andrea');
  assert.equal(t.counts.email, 4, 'tampoco en la cuenta de la pestaña');
  assert.equal((await call('GET', `/activities/${deMartin.id}`, undefined, A)).status, 403, 'ni abriéndolo por su número');
  assert.equal((await call('GET', `/activities/${conCopia.id}`, undefined, A)).status, 200);
  assert.equal((await call('PATCH', `/activities/${deMartin.id}`, { subject: 'x' }, A)).status, 403);

  // Claude, igual que la pantalla.
  const deAndreaMcp = herramienta(await tokenDe(andrea));
  const r = await deAndreaMcp('get_activity', { id: deMartin.id });
  assert.equal(r.isError, true, JSON.stringify(r));
  assert.equal((await deAndreaMcp('get_activity', { id: deAndrea.id })).isError, undefined);
  const rec = await deAndreaMcp('get_record', { id: cliente.id, activity_limit: 50 });
  const txt = rec.content.map((c) => c.text).join('');
  assert.ok(!txt.includes(`De Martín ${RUN}`) && txt.includes(`De Andrea ${RUN}`), 'get_record con su actividad');

  // Carmen ve lo de Andrea: ve el cliente, pero los mails de Martín no hasta que también ve lo de Martín.
  assert.equal((await call('PATCH', `/users/${carmen.id}`, { ve_usuarios: [andrea.id] })).status, 200);
  ids = (await ficha(C)).activities.map((x) => x.id);
  assert.ok(ids.includes(deAndrea.id) && !ids.includes(deMartin.id));
  assert.ok(ids.includes(conCopia.id), 'el de Martín con copia a Andrea sí: Andrea está en el mail y Carmen ve lo de Andrea');
  assert.equal((await call('PATCH', `/users/${carmen.id}`, { ve_usuarios: [andrea.id, martin.id] })).status, 200);
  ids = (await ficha(C)).activities.map((x) => x.id);
  assert.ok(ids.includes(deMartin.id) && ids.includes(conCopia.id), 'con permiso para ver lo de Martín, sí');
  // «Lo de todos»: todo.
  assert.equal((await call('PATCH', `/users/${carmen.id}`, { ve_usuarios: [], ve: 'todos' })).status, 200);
  assert.ok((await ficha(C)).activities.some((x) => x.id === deMartin.id));

  // Producción ve el pedido, pero no los mails de otros que estén en él.
  ids = (await ficha({ 'x-dev-user': pepe.email }, pedido.id, 'order')).activities.map((x) => x.id);
  assert.ok(!ids.includes(enPedido.id));
  const conv = async (h) => {
    const c = await call('GET', `/records/order/${pedido.id}/conversacion`, undefined, h);
    assert.equal(c.status, 200, JSON.stringify(c.data));
    return JSON.stringify(c.data);
  };
  assert.ok(!(await conv({ 'x-dev-user': pepe.email })).includes(`De Martín en un pedido ${RUN}`), 'ni en la conversación del pedido');
  assert.ok((await conv({})).includes(`De Martín en un pedido ${RUN}`));

  // El administrador, todo.
  ids = (await ficha({})).activities.map((x) => x.id);
  for (const x of [deMartin, conCopia, casilla, sinDueno, deAndrea]) assert.ok(ids.includes(x.id));
});
