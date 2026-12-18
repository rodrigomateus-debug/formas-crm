// Escribirle al cliente desde las tareas de reseñas y fotos (src/worker/tareaCliente.ts, ContactarCliente.tsx,
// tareaClienteMcp.ts; pedido de Rodrigo del 17/12/2026): Darwin, WhatsApp y mail con el mensaje sugerido, solo los que
// tienen datos, con los permisos de la tarea y del contacto. Datos inventados (el repositorio es público).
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

test('tareas de reseñas y fotos: Darwin, WhatsApp y mail con el mensaje sugerido', async () => {
  const vera = await usuario('vera-resena', { profile: 'comercial' });
  const otra = await usuario('otra-resena', { profile: 'comercial' });
  const DARWIN = `https://app.getdarwin.ai/agent/1986/conversations/all/15552-${RUN}`;

  const contacto = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Contacto por Whatsapp', firstname: 'Prueba', lastname: `Reseña ${RUN}`, email: `cliente.${RUN}@ejemplo.com`, mobilephone: '11 5555-0000', owner_id: vera.id } })).data;
  const negocio = (await call('POST', '/records/deal', { props: { dealname: `Negocio reseña ${RUN}`, pipeline: 'default', amount: 1, link_a_darwin: DARWIN, owner_id: vera.id }, associations: [contacto.id] })).data;
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV 9 · Reseña ${RUN}`, owner_id: vera.id }, associations: [contacto.id, negocio.id] })).data;
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Pedir fotos y reseña: Cliente ${RUN} (PDV 9)`, owner_id: vera.id, links: [pedido.id] }, como(vera))).data;
  assert.ok(tarea.id, JSON.stringify(tarea));

  // Los tres caminos, desde el pedido de la tarea: Darwin del negocio, celular y mail del contacto.
  const r = await call('GET', `/tasks/${tarea.id}/contactar-cliente`, undefined, como(vera));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.pedido, 'fotos_resena');
  assert.equal(r.data.contacto.id, contacto.id);
  assert.equal(r.data.darwin, DARWIN);
  assert.equal(r.data.telefono, '11 5555-0000');
  assert.equal(r.data.email, `cliente.${RUN}@ejemplo.com`);
  assert.match(r.data.mensaje.texto, /^¡Hola Prueba!/);
  assert.match(r.data.mensaje.texto, /foto/);
  assert.match(r.data.mensaje.texto, /reseña en Google/);
  assert.match(r.data.mensaje.texto, /Te escribe vera-resena de Formas/);

  // Otra vendedora no ve la tarea: tampoco los datos del cliente.
  assert.equal((await call('GET', `/tasks/${tarea.id}/contactar-cliente`, undefined, como(otra))).status, 403);

  // Una tarea que no pide reseña ni fotos no trae botones.
  const comun = (await call('POST', '/activities', { type: 'task', subject: `Llamar a ${RUN}`, owner_id: vera.id, links: [pedido.id] }, como(vera))).data;
  assert.equal((await call('GET', `/tasks/${comun.id}/contactar-cliente`, undefined, como(vera))).data.pedido, null);

  // Solo reseña y sin Darwin ni celular: queda el mail, y el mensaje no pide fotos.
  const soloMail = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Contacto por Whatsapp', firstname: 'Mail', email: `solo.${RUN}@ejemplo.com`, owner_id: vera.id } })).data;
  const t2 = (await call('POST', '/activities', { type: 'task', subject: `Pedir reseña a ${RUN}`, owner_id: vera.id, links: [soloMail.id] }, como(vera))).data;
  const r2 = (await call('GET', `/tasks/${t2.id}/contactar-cliente`, undefined, como(vera))).data;
  assert.equal(r2.pedido, 'resena');
  assert.equal(r2.darwin, null);
  assert.equal(r2.telefono, null);
  assert.equal(r2.email, `solo.${RUN}@ejemplo.com`);
  assert.doesNotMatch(r2.mensaje.texto, /foto/);

  // El link de la reseña: lo cambian los administradores y va en el mensaje.
  assert.equal((await call('PUT', '/mensajes-cliente', { link_resena: 'https://ejemplo.com/r' }, como(vera))).status, 403);
  assert.equal((await call('PUT', '/mensajes-cliente', { link_resena: 'no es un link' })).status, 400);
  assert.equal((await call('PUT', '/mensajes-cliente', { link_resena: 'https://ejemplo.com/resena' })).status, 200);
  assert.match((await call('GET', `/tasks/${tarea.id}/contactar-cliente`, undefined, como(vera))).data.mensaje.texto, /https:\/\/ejemplo\.com\/resena/);

  // Desde Claude: los mismos links, con el mensaje en el de WhatsApp y el de mail; y el mismo «no» para otra vendedora.
  const deVera = mcpDe(await tokenDe(vera));
  const m = await deVera('tarea_contactar_cliente', { id: tarea.id });
  assert.equal(m.isError, undefined, m.content?.[0]?.text);
  assert.equal(m.structuredContent.links.darwin, DARWIN);
  assert.match(m.structuredContent.links.whatsapp, /^https:\/\/wa\.me\/5491155550000\?text=/);
  assert.match(m.structuredContent.links.mail, new RegExp(`^mailto:cliente\\.${RUN}@ejemplo\\.com\\?subject=`));
  assert.deepEqual(m.structuredContent.sin_datos, []);
  const no = await mcpDe(await tokenDe(otra))('tarea_contactar_cliente', { id: tarea.id });
  assert.equal(no.isError, true);
  assert.equal((await deVera('mensajes_cliente_config', { link_resena: 'https://ejemplo.com/x' })).isError, true, 'solo administradores');
  assert.equal((await deVera('mensajes_cliente_config')).structuredContent.link_resena, 'https://ejemplo.com/resena');
  await call('PUT', '/mensajes-cliente', { link_resena: '' });
});
