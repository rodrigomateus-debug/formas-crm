// Puente del conector de Claude a la API de la pantalla (src/worker/mcpPuente.ts): las herramientas que pasan por las
// rutas de api.ts heredan los permisos de perfil y las validaciones, igual que en el Hub (regla del 04/12/2026).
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
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const herramienta = (mcp) => (name, args = {}) => mcp('tools/call', { name, arguments: args });

test('conector: las herramientas que pasan por la API tienen los permisos de la pantalla', async () => {
  const vera = await usuario('vera-con', { profile: 'comercial' });
  const eva = await usuario('eva-con', { perfiles: ['marketing'] });
  const pepe = await usuario('pepe-con', { profile: 'produccion' });
  const prov = (await call('POST', '/records/company', { props: { name: `Proveedor Conector ${RUN}` } })).data;

  const admin = herramienta(mcpDe(await tokenDe({ id: (await call('GET', '/me')).data.id, name: 'admin' })));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deEva = herramienta(mcpDe(await tokenDe(eva)));
  const dePepe = herramienta(mcpDe(await tokenDe(pepe)));

  // Están en la lista.
  const lista = await mcpDe(await tokenDe(pepe))('tools/list', {});
  for (const t of ['notificaciones', 'marcar_notificaciones', 'produccion_de_empresa']) assert.ok(lista.tools.some((x) => x.name === t), t);

  // Producción de una empresa: como en la pantalla, Ventas y Marketing no; Producción y admin sí.
  const pantalla = (u) => call('GET', `/records/company/${prov.id}/produccion`, undefined, { 'x-dev-user': u.email });
  assert.equal((await pantalla(vera)).status, 403);
  const v = await deVera('produccion_de_empresa', { company_id: prov.id });
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${(await pantalla(vera)).data.error}`, 'el mismo «no» que en la pantalla');
  const e = await deEva('produccion_de_empresa', { company_id: prov.id });
  assert.equal(e.isError, true);
  assert.match(e.content[0].text, /no está en el perfil Marketing/);
  // Producción ve una empresa solo si está en un pedido o es proveedor (alcance.ts): esta no, y Claude dice lo mismo.
  const p = await dePepe('produccion_de_empresa', { company_id: prov.id });
  assert.equal(p.isError, true);
  assert.equal(p.content[0].text, `Error: ${(await pantalla(pepe)).data.error}`);
  const a = await admin('produccion_de_empresa', { company_id: prov.id });
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.deepEqual(a.structuredContent.articulos, []);

  // La campanita: una mención en un comentario de tarea le llega a Pepe y la marca leída desde Claude.
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Tarea conector ${RUN}`, owner_id: pepe.id, record_ids: [prov.id] })).data;
  await call('POST', `/tasks/${tarea.id}/comentarios`, { body: `Mirá esto @[${pepe.name}](${pepe.id})` });
  const antes = (await dePepe('notificaciones', { no_leidas: true })).structuredContent;
  assert.ok(antes.no_leidas >= 1, JSON.stringify(antes));
  const aviso = antes.items.find((n) => n.activity_id === tarea.id);
  assert.ok(aviso, JSON.stringify(antes.items));
  assert.equal((await dePepe('marcar_notificaciones', { ids: [aviso.id] })).isError, undefined);
  assert.ok(!(await dePepe('notificaciones', { no_leidas: true })).structuredContent.items.some((n) => n.id === aviso.id));
  // Las de Pepe no las ve Vera.
  assert.ok(!(await deVera('notificaciones')).structuredContent.items.some((n) => n.id === aviso.id));
});

// PR 2 del plan: la conversación interna de las fichas y los comentarios de tareas por el conector (conversacion.ts, tareas.ts).
test('conector: conversación de la ficha y comentarios de tareas, con los permisos de la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const olga = await usuario('olga-conv', { profile: 'comercial' });
  const vera = await usuario('vera-conv', { profile: 'comercial' });
  const admin = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const deOlga = herramienta(mcpDe(await tokenDe(olga)));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `Conversación conector ${RUN}`, owner_id: olga.id } })).data;

  // Escribir con mención: le llega a Olga y aparece en su bandeja sin leer.
  const m = ok(await admin('escribir_en_ficha', { id: pedido.id, texto: `¿Ya mandaron la OC, @[${olga.name}](${olga.id})?` }));
  const bandeja = ok(await deOlga('conversaciones', { no_leidas: true }));
  assert.ok(JSON.stringify(bandeja).includes(String(pedido.id)), JSON.stringify(bandeja));
  const conv = ok(await deOlga('conversacion_ficha', { id: pedido.id }));
  assert.ok(JSON.stringify(conv).includes('Ya mandaron la OC'));
  ok(await deOlga('marcar_conversacion', { id: pedido.id, accion: 'leida' }));
  assert.ok(!JSON.stringify(ok(await deOlga('conversaciones', { no_leidas: true }))).includes(`"${pedido.id}"`));
  ok(await deOlga('mensaje_ficha', { mensaje: m.id, accion: 'reaccionar', emoji: '👍' }));
  ok(await deOlga('escribir_en_ficha', { id: pedido.id, texto: 'Sí, ayer', responde_a: m.id }));

  // Editar o borrar un mensaje ajeno, no (el mismo «no» que en la pantalla).
  const ajeno = await deOlga('mensaje_ficha', { mensaje: m.id, accion: 'editar', texto: 'otra cosa' });
  const ajenoPantalla = await call('PATCH', `/mensajes/${m.id}`, { body: 'otra cosa' }, { 'x-dev-user': olga.email });
  assert.equal(ajeno.isError, true);
  assert.equal(ajeno.content[0].text, `Error: ${ajenoPantalla.data.error}`);
  ok(await admin('mensaje_ficha', { mensaje: m.id, accion: 'editar', texto: '¿Ya mandaron la orden de compra?' }));

  // Otra vendedora no ve la conversación de un pedido que no es suyo.
  const v = await deVera('conversacion_ficha', { id: pedido.id });
  const vPantalla = await call('GET', `/records/order/${pedido.id}/conversacion`, undefined, { 'x-dev-user': vera.email });
  assert.equal(vPantalla.status, 403);
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${vPantalla.data.error}`);
  assert.equal((await deVera('escribir_en_ficha', { id: pedido.id, texto: 'hola' })).isError, true);

  // Comentarios de tareas: editar el propio, no el ajeno; marcar la tarea leída.
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Tarea conv ${RUN}`, owner_id: olga.id, record_ids: [pedido.id] })).data;
  const com = (await call('POST', `/tasks/${tarea.id}/comentarios`, { body: 'Primer comentario' })).data;
  assert.equal((await deOlga('comentario_tarea', { comentario: com.id, accion: 'editar', texto: 'cambio' })).isError, true);
  ok(await admin('comentario_tarea', { comentario: com.id, accion: 'editar', texto: 'Primer comentario, corregido' }));
  ok(await deOlga('tarea_leida', { id: tarea.id }));
  ok(await admin('comentario_tarea', { comentario: com.id, accion: 'borrar' }));
});
