// Intermediarios de compra (src/worker/intermediarios.ts, docs/INTERMEDIARIOS.md): una agencia que compra a nombre de
// marcas. Su venta va al «Cliente final» de cada negocio y pedido, con los permisos de la pantalla también desde Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const PDV_A = String(800000000 + Math.floor(Math.random() * 90000000));
const PDV_B = String(Number(PDV_A) + 1);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const herramienta = (mcp) => (name, args = {}) => mcp('tools/call', { name, arguments: args });
const crear = async (type, props) => { const r = await call('POST', `/records/${type}`, { props }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };

test('intermediario: cliente final del negocio y del pedido, ficha de las dos empresas y lista del tablero', async () => {
  const agencia = await crear('company', { name: `Agencia Compras ${RUN}`, intermediario: true });
  const marca = await crear('company', { name: `Marca Final ${RUN}` });
  const otraAgencia = await crear('company', { name: `Otra Agencia ${RUN}`, intermediario: true });
  const deal = await crear('deal', { dealname: `MARCA FINAL - Gorras ${RUN}` });
  await call('POST', '/associations', { from_id: deal.id, to_id: agencia.id });

  // El negocio de un intermediario muestra la tarjeta sin cliente final.
  let r = await call('GET', `/intermediarios/negocio/${deal.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.intermediario.id, agencia.id);
  assert.equal(r.data.cliente_final, null);

  // Otro intermediario no puede ser cliente final.
  r = await call('PUT', `/intermediarios/negocio/${deal.id}`, { cliente_final_id: otraAgencia.id });
  assert.equal(r.status, 400);
  r = await call('PUT', `/intermediarios/negocio/${deal.id}`, { cliente_final_id: marca.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cliente_final.id, marca.id);
  const props = (await call('GET', `/records/deal/${deal.id}`)).data.record.props;
  assert.equal(props.cliente_final, marca.name, 'el nombre queda en el negocio, para la lista y los filtros');

  // Un pedido viejo de Finnegans (no está en el Hub): con el intermediario, importe y fecha.
  r = await call('PUT', `/intermediarios/pedido/${PDV_A}`, { cliente_final_id: marca.id });
  assert.equal(r.status, 400, 'sin pedido en el Hub hay que decir el intermediario');
  r = await call('PUT', `/intermediarios/pedido/PDV - ${PDV_A}`, { cliente_final_id: marca.id, intermediario_id: agencia.id, importe: 1000, fecha: '2026-03-05' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.pdv, PDV_A);
  assert.equal(r.data.origen, 'pedido');

  // Un pedido del Hub en el negocio: toma el cliente final del negocio.
  const order = await crear('order', { hs_order_name: `PDV ${PDV_B} ${RUN}`, pdv_finnegans: PDV_B, hs_total_price: 500, fecha_pedido: '2026-04-01' });
  await call('POST', '/associations', { from_id: order.id, to_id: deal.id });
  r = await call('GET', `/intermediarios/pedido/${PDV_B}`);
  assert.equal(r.data.cliente_final?.id, marca.id, JSON.stringify(r.data));
  assert.equal(r.data.origen, 'negocio');

  // Ficha del intermediario: la marca con sus negocios y pedidos. Ficha de la marca: «también compra vía».
  const vi = (await call('GET', `/intermediarios/empresa/${agencia.id}`)).data;
  assert.equal(vi.intermediario, true);
  const m = vi.marcas.find((x) => x.id === marca.id);
  assert.ok(m, JSON.stringify(vi));
  assert.equal(m.negocios, 1);
  assert.equal(m.pedidos, 2);
  assert.equal(m.importe, 1500);
  const vm = (await call('GET', `/intermediarios/empresa/${marca.id}`)).data;
  assert.equal(vm.intermediario, false);
  assert.deepEqual(vm.via.map((v) => v.id), [agencia.id]);

  // La lista del tablero: los dos pedidos, con la marca y el intermediario.
  const l = (await call('GET', '/intermediarios/lista')).data;
  assert.ok(l.intermediarios.some((i) => i.id === agencia.id));
  const ps = l.pedidos.filter((p) => [PDV_A, PDV_B].includes(p.pdv));
  assert.deepEqual(ps.map((p) => [p.pdv, p.cliente_final_id, p.intermediario_id, p.origen]),
    [[PDV_A, marca.id, agencia.id, 'pedido'], [PDV_B, marca.id, agencia.id, 'negocio']]);

  // Combinar la marca con otra empresa: la que queda toma su lugar.
  const marca2 = await crear('company', { name: `Marca Final bis ${RUN}` });
  r = await call('POST', `/records/company/${marca2.id}/merge`, { other_id: marca.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call('GET', `/intermediarios/negocio/${deal.id}`)).data.cliente_final.id, marca2.id);
  assert.equal((await call('GET', `/intermediarios/pedido/${PDV_A}`)).data.cliente_final.id, marca2.id);

  // Quitar el cliente final del pedido viejo.
  r = await call('PUT', `/intermediarios/pedido/${PDV_A}`, { cliente_final_id: null });
  assert.equal(r.data.cliente_final, null);
});

test('intermediario: desde Claude, con los permisos de la pantalla', async () => {
  const vera = await usuario('vera-int', { profile: 'comercial' });
  const ana = await usuario('ana-int', { profile: 'comercial' });
  const agencia = await crear('company', { name: `Agencia Vera ${RUN}`, intermediario: true, owner_id: vera.id });
  const marca = await crear('company', { name: `Marca Vera ${RUN}`, owner_id: vera.id });
  const deal = await crear('deal', { dealname: `Negocio Vera ${RUN}`, owner_id: vera.id });
  await call('POST', '/associations', { from_id: deal.id, to_id: agencia.id });
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deAna = herramienta(mcpDe(await tokenDe(ana)));

  const ok = deVera('cliente_final_negocio', { deal_id: deal.id, cliente_final_id: marca.id });
  const res = await ok;
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.equal(res.structuredContent.cliente_final.id, marca.id);
  // Ana no puede cambiar el negocio de Vera: el mismo «no» que en la pantalla.
  const pantalla = await call('PUT', `/intermediarios/negocio/${deal.id}`, { cliente_final_id: null }, { 'x-dev-user': ana.email });
  assert.ok(pantalla.status >= 400);
  const a = await deAna('cliente_final_negocio', { deal_id: deal.id, cliente_final_id: null });
  assert.equal(a.isError, true);
  assert.equal(a.content[0].text, `Error: ${pantalla.data.error}`);
  // La ficha del intermediario, desde Claude.
  const v = await deVera('intermediarios', { company_id: agencia.id });
  assert.equal(v.isError, undefined, v.content?.[0]?.text);
  assert.ok(v.structuredContent.marcas.some((x) => x.id === marca.id));
});
