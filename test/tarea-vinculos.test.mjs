// Vínculos de las tareas como en las fichas (src/worker/tareaVinculos.ts, VinculosTarea.tsx, tareaClienteMcp.ts; pedido de
// Rodrigo del 17/12/2026): por tipo con sus datos, sugeridos, sumar el contacto del pedido, sacar, a quién escribirle,
// con los permisos de la tarea y del perfil, y lo mismo desde Claude. Datos inventados (el repositorio es público).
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
const contacto = (nombre, owner, extra = {}) => call('POST', '/records/contact', { props: { origen_del_contacto: 'Contacto por Whatsapp', firstname: nombre, lastname: RUN, owner_id: owner.id, ...extra } }).then((r) => r.data);

test('vínculos de las tareas: como en la ficha, con datos, sugeridos y a quién escribirle', async () => {
  const vera = await usuario('vera-vinc', { profile: 'comercial' });
  const otra = await usuario('otra-vinc', { profile: 'comercial' });
  const ana = await contacto('Ana', vera, { mobilephone: '11 5555-0202', email: `ana.${RUN}@ejemplo.com`, jobtitle: 'Compras' });
  const beto = await contacto('Beto', vera, { email: `beto.${RUN}@ejemplo.com` });
  const ajeno = await contacto('Ajeno', otra, { mobilephone: '11 5555-0303' });
  const negocio = (await call('POST', '/records/deal', { props: { dealname: `Negocio vinc ${RUN}`, pipeline: 'default', amount: 1234, owner_id: vera.id }, associations: [ana.id, beto.id] })).data;
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV 5 · Vinc ${RUN}`, pdv_finnegans: '5', owner_id: vera.id }, associations: [ana.id, negocio.id] })).data;

  // Alta con un pedido y `sumar_contacto`: se suma su contacto (el que tiene celular o mail).
  const t = (await call('POST', '/activities', { type: 'task', subject: `Seguimiento ${RUN}`, owner_id: vera.id, links: [pedido.id], sumar_contacto: true }, como(vera))).data;
  assert.ok(t.links.some((l) => l.id === ana.id), JSON.stringify(t.links));
  // Sin el pedido de sumar, como hasta ahora: solo lo pedido.
  const sin = (await call('POST', '/activities', { type: 'task', subject: `Sin sumar ${RUN}`, owner_id: vera.id, links: [pedido.id] }, como(vera))).data;
  assert.ok(!sin.links.some((l) => l.type === 'contact'));

  // Los vínculos por tipo, con sus datos; Beto (del negocio) todavía no: aparece cuando se vincula el negocio.
  let v = (await call('GET', `/tasks/${t.id}/vinculos`, undefined, como(vera))).data;
  assert.equal(v.vinculos.contact[0].celular, '11 5555-0202');
  assert.equal(v.vinculos.contact[0].email, `ana.${RUN}@ejemplo.com`);
  assert.equal(v.vinculos.order[0].pdv, '5');
  v = (await call('POST', `/tasks/${t.id}/vinculos`, { record_id: negocio.id }, como(vera))).data;
  assert.equal(v.contacto_sumado, null, 'ya tenía contacto: no suma otro');
  assert.equal(v.vinculos.deal[0].monto, 1234);
  assert.ok(v.sugeridos.some((s) => s.id === beto.id), JSON.stringify(v.sugeridos));

  // Sumar el sugerido y elegir a quién se le escribe.
  v = (await call('POST', `/tasks/${t.id}/vinculos`, { record_id: beto.id }, como(vera))).data;
  assert.equal(v.vinculos.contact.length, 2);
  assert.equal((await call('PUT', `/tasks/${t.id}/escribir-a`, { contact_id: ajeno.id }, como(vera))).status, 400, 'no vinculado');
  v = (await call('PUT', `/tasks/${t.id}/escribir-a`, { contact_id: beto.id }, como(vera))).data;
  assert.equal(v.escribir_a, beto.id);
  // «Escribirle» toma el elegido (aunque Ana tenga celular): la tarea de reseña usa a Beto.
  await call('PATCH', `/activities/${t.id}`, { subject: `Pedir reseña ${RUN}` }, como(vera));
  const c = (await call('GET', `/tasks/${t.id}/contactar-cliente`, undefined, como(vera))).data;
  assert.equal(c.contacto.id, beto.id);
  assert.equal(c.email, `beto.${RUN}@ejemplo.com`);

  // Permisos: un contacto de otra vendedora no se vincula; otra vendedora no ve ni cambia la tarea.
  assert.equal((await call('POST', `/tasks/${t.id}/vinculos`, { record_id: ajeno.id }, como(vera))).status, 403);
  assert.equal((await call('GET', `/tasks/${t.id}/vinculos`, undefined, como(otra))).status, 403);
  assert.equal((await call('DELETE', `/tasks/${t.id}/vinculos/${beto.id}`, undefined, como(otra))).status, 403);

  // Sacar: el elegido deja de serlo.
  v = (await call('DELETE', `/tasks/${t.id}/vinculos/${beto.id}`, undefined, como(vera))).data;
  assert.equal(v.vinculos.contact.length, 1);
  assert.equal(v.escribir_a, null);

  // Desde Claude, lo mismo y con los mismos permisos.
  const deVera = mcpDe(await tokenDe(vera));
  const m = await deVera('tarea_vinculos', { id: t.id });
  assert.equal(m.isError, undefined, m.content?.[0]?.text);
  assert.equal(m.structuredContent.vinculos.contact[0].id, ana.id);
  const m2 = await deVera('tarea_vincular', { id: t.id, agregar: [beto.id], escribir_a: beto.id });
  assert.equal(m2.isError, undefined, m2.content?.[0]?.text);
  assert.equal(m2.structuredContent.escribir_a, beto.id);
  const m3 = await deVera('tarea_vincular', { id: t.id, quitar: [pedido.id] });
  assert.equal(m3.structuredContent.vinculos.order.length, 0);
  assert.equal((await deVera('tarea_vincular', { id: t.id, agregar: [ajeno.id] })).isError, true);
  assert.equal((await mcpDe(await tokenDe(otra))('tarea_vinculos', { id: t.id })).isError, true);
  // create_task desde Claude también suma el contacto del pedido (salvo sumar_contacto: false).
  const ct = await deVera('create_task', { subject: `Desde Claude ${RUN}`, record_ids: [pedido.id] });
  assert.ok(ct.structuredContent.links.some((l) => l.id === ana.id), JSON.stringify(ct.structuredContent.links));
  const ct2 = await deVera('create_task', { subject: `Desde Claude sin ${RUN}`, record_ids: [pedido.id], sumar_contacto: false });
  assert.ok(!ct2.structuredContent.links.some((l) => l.type === 'contact'));
});
