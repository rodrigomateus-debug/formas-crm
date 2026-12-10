// Chat interno de los pedidos (pedido de Producción, 10/12/2026; src/worker/conversacion.ts): Producción y Logística hablan
// de un pedido sin que lo vean los comerciales ni Back office. Admin ve todo. Lo interno no le llega al comercial por ningún
// lado: la conversación, la bandeja, la campanita, los archivos, las tarjetas ni el conector de Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const herramienta = (mcp) => (name, args = {}) => mcp('tools/call', { name, arguments: args });

test('chat interno del pedido: solo Producción, Logística y admin', async () => {
  const andrea = await usuario('andrea-int', { profile: 'comercial' });
  const bo = await usuario('bo-int', { perfiles: ['backoffice'] });
  const ceci = await usuario('ceci-int', { profile: 'produccion' });
  const martin = await usuario('martin-int', { profile: 'logistica' });
  const mixta = await usuario('mixta-int', { perfiles: ['comercial', 'produccion'] });
  // Back office ve lo de Andrea (si no, ni el pedido vería).
  assert.equal((await call('PATCH', `/users/${bo.id}`, { ve_usuarios: [andrea.id] })).status, 200);
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Interno`, owner_id: andrea.id } })).data;
  const url = `/records/order/${pedido.id}/conversacion`;

  // Uno de todos y uno interno.
  const publico = await call('POST', url, { body: 'Entra al impresor mañana' }, como(ceci));
  assert.equal(publico.status, 201, JSON.stringify(publico.data));
  assert.equal(publico.data.interno, false);
  const interno = await call('POST', url, { body: `Vinieron 40 con el bordado corrido. @[${martin.name}](${martin.id}) pasamos la entrega al viernes`, interno: true }, como(ceci));
  assert.equal(interno.status, 201, JSON.stringify(interno.data));
  assert.equal(interno.data.interno, true);

  // Quién lo ve: Producción, Logística, admin y quien tiene Producción además de Comercial. El comercial y Back office no.
  const ids = async (u) => { const r = (await call('GET', url, undefined, u ? como(u) : {})).data; return { ids: r.items.filter((i) => i.kind === 'mensaje').map((i) => i.id), pestana: r.interno }; };
  for (const u of [ceci, martin, mixta, null]) {
    const r = await ids(u);
    assert.ok(r.ids.includes(interno.data.id), `${u?.name ?? 'admin'} ve lo interno`);
    assert.equal(r.pestana, true);
  }
  for (const u of [andrea, bo]) {
    const r = await ids(u);
    assert.ok(r.ids.includes(publico.data.id) && !r.ids.includes(interno.data.id), `${u.name} no ve lo interno`);
    assert.equal(r.pestana, false);
  }

  // El comercial y Back office no escriben ahí, ni lo tocan aunque sepan el número.
  assert.equal((await call('POST', url, { body: 'hola', interno: true }, como(andrea))).status, 403);
  assert.equal((await call('POST', url, { body: 'hola', interno: true }, como(bo))).status, 403);
  assert.equal((await call('POST', `/mensajes/${interno.data.id}/reacciones`, { emoji: '👍' }, como(andrea))).status, 404);
  assert.equal((await call('POST', url, { body: 'respondo', responde_a: interno.data.id }, como(andrea))).status, 400);

  // En lo interno no se menciona a quien no lo ve; una respuesta queda del mismo lado.
  const conAndrea = await call('POST', url, { body: `@[${andrea.name}](${andrea.id}) mirá`, interno: true }, como(martin));
  assert.equal(conAndrea.status, 400);
  assert.match(conAndrea.data.error, /no ve el chat interno/);
  assert.equal((await call('POST', url, { body: 'x', responde_a: interno.data.id }, como(martin))).status, 400, 'a lo interno se responde en lo interno');
  assert.equal((await call('POST', url, { body: 'x', responde_a: publico.data.id, interno: true }, como(martin))).status, 400);
  // Solo en pedidos.
  const negocio = (await call('POST', '/records/deal', { props: { dealname: `Negocio ${RUN}` } })).data;
  assert.equal((await call('POST', `/records/deal/${negocio.id}/conversacion`, { body: 'x', interno: true })).status, 400);

  // Martín (mencionado) lo tiene sin leer como interno; a Andrea (propietaria) solo le cuenta lo de todos.
  const deMartin = (await call('GET', '/conversaciones?no_leidas=1', undefined, como(martin))).data.conversaciones.find((c) => c.record_id === pedido.id);
  assert.deepEqual([deMartin?.no_leidos, deMartin?.internos_no_leidos, deMartin?.menciones], [1, 1, 1], JSON.stringify(deMartin));
  const deAndrea = (await call('GET', '/conversaciones?no_leidas=1', undefined, como(andrea))).data.conversaciones.find((c) => c.record_id === pedido.id);
  assert.equal(deAndrea?.no_leidos, 1, 'el mensaje de todos');
  assert.equal(deAndrea?.internos_no_leidos, 0);
  assert.equal(deAndrea?.ultimo.id, publico.data.id, 'la vista previa es la de todos');

  // La campanita: Martín tiene la mención; leer la pestaña de todos no la marca, leer la interna sí.
  const campanita = async (u) => (await call('GET', '/notificaciones', undefined, como(u))).data.items.filter((n) => n.mensaje_id === interno.data.id && !n.leido_at);
  assert.equal((await campanita(martin)).length, 1);
  await call('POST', `${url}/leido`, { hasta: interno.data.id }, como(martin));
  assert.equal((await campanita(martin)).length, 1, 'leer «Todos» no lee lo interno');
  const deMartin2 = (await call('GET', '/conversaciones?no_leidas=1', undefined, como(martin))).data.conversaciones.find((c) => c.record_id === pedido.id);
  assert.equal(deMartin2?.internos_no_leidos, 1);
  await call('POST', `${url}/leido`, { hasta: interno.data.id, interno: true }, como(martin));
  assert.equal((await campanita(martin)).length, 0);
  assert.equal((await call('POST', `${url}/leido`, { hasta: interno.data.id, interno: true }, como(andrea))).status, 403);

  // El candado de las tarjetas: el equipo lo ve; el comercial, nada.
  const cand = async (u) => (await call('GET', `/conversaciones/internos?ids=${pedido.id}`, undefined, como(u))).data.pedidos[pedido.id];
  assert.deepEqual(await cand(martin), { total: 1, no_leidos: 0 });
  assert.equal(await cand(andrea), undefined);
  assert.equal(await cand(bo), undefined);

  // Los archivos de un mensaje interno, solo para el equipo.
  const fd = new FormData();
  fd.append('archivo', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: 'image/png' }), 'foto.png');
  const sub = await (await fetch(`${CRM}/api${url}/adjuntos`, { method: 'POST', body: fd, headers: como(ceci) })).json();
  const conFoto = await call('POST', url, { body: '', adjuntos: [sub.id], interno: true }, como(ceci));
  assert.equal(conFoto.status, 201, JSON.stringify(conFoto.data));
  assert.equal((await fetch(`${CRM}/api/mensaje-adjuntos/${sub.id}`, { headers: como(martin) })).status, 200);
  assert.equal((await fetch(`${CRM}/api/mensaje-adjuntos/${sub.id}`, { headers: como(andrea) })).status, 404);

  // Editar o borrar lo interno: el comercial no lo encuentra.
  assert.equal((await call('PATCH', `/mensajes/${interno.data.id}`, { body: 'otra cosa' }, como(andrea))).status, 404);
  assert.equal((await call('DELETE', `/mensajes/${interno.data.id}`, undefined, como(andrea))).status, 404);
});

test('chat interno por el conector: mismos permisos que la pantalla', async () => {
  const andrea = await usuario('andrea-int-mcp', { profile: 'comercial' });
  const ceci = await usuario('ceci-int-mcp', { profile: 'produccion' });
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const deCeci = herramienta(mcpDe(await tokenDe(ceci)));
  const deAndrea = herramienta(mcpDe(await tokenDe(andrea)));
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Interno MCP`, owner_id: andrea.id } })).data;

  const m = ok(await deCeci('escribir_en_ficha', { id: pedido.id, texto: 'Falla del proveedor, ya está resuelto', interno: true }));
  assert.equal(m.interno, true);
  assert.equal((await deAndrea('escribir_en_ficha', { id: pedido.id, texto: 'hola', interno: true })).isError, true, 'el Claude del comercial no escribe ahí');
  const deEllaConv = ok(await deAndrea('conversacion_ficha', { id: pedido.id }));
  assert.ok(!deEllaConv.items.some((i) => i.id === m.id), 'el Claude del comercial no lo ve');
  assert.ok(ok(await deCeci('conversacion_ficha', { id: pedido.id })).items.some((i) => i.id === m.id));
  assert.deepEqual(ok(await deCeci('chat_interno_pedidos', { ids: [pedido.id] })).pedidos[pedido.id], { total: 1, no_leidos: 0 });
  assert.deepEqual(ok(await deAndrea('chat_interno_pedidos', { ids: [pedido.id] })).pedidos, {});
  assert.equal((await deAndrea('mensaje_ficha', { mensaje: m.id, accion: 'reaccionar', emoji: '👍' })).isError, true);
  ok(await deCeci('marcar_conversacion', { id: pedido.id, accion: 'leida', interno: true }));
});
