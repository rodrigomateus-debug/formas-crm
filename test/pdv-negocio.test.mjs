// El N° de PDV de un negocio elegido de los pedidos del Hub (pdvNegocio.ts, PdvPicker.tsx; pedido de Rodrigo del 17/12/2026):
// busca por número (o su principio) y por cliente, sugiere los pedidos de la empresa del negocio que no tienen negocio,
// avisa si el pedido ya está en otro negocio o es de otra unidad, ve lo mismo que la lista de Pedidos de cada perfil y anda
// igual por el conector (negocio_pdv_pedidos). Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
// Números de PDV de esta corrida (7 cifras, no chocan con los reales). Terminan en 00: N + 1 y N + 2 comparten las primeras 5
// cifras, que es como se los busca (si N terminaba en 98 o 99, fallaba).
const N = 7100000 + Math.floor(Math.random() * 900) * 100;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => {
  const r = (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return { error: !!r?.isError, data: (() => { try { return JSON.parse(r.content[0].text); } catch { return r?.content?.[0]?.text; } })() };
};
const como = (u) => ({ 'x-dev-user': u.email });
const buscar = (q, deal, h) => call('GET', `/negocios/pdv-pedidos?${new URLSearchParams({ ...(q ? { q } : {}), ...(deal ? { deal: String(deal) } : {}) })}`, undefined, h);

test('N° de PDV: se elige de los pedidos del Hub, con cliente, monto, fecha y avisos', async () => {
  const vera = await usuario('vera-pdv', { profile: 'comercial' });
  const eva = await usuario('eva-pdv', { perfiles: ['marketing'] });
  const empresa = (await call('POST', '/records/company', { props: { name: `Cliente Pdv ${RUN} SA`, owner_id: vera.id } })).data;
  const pedido = async (n, extra = {}) => (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Cliente Pdv ${RUN}`, pdv_finnegans: String(n),
    unidad_de_negocio: 'FORMAS SHOP', hs_total_price: 250000, owner_id: vera.id, ...extra }, associations: [empresa.id] })).data;
  const libre = await pedido(N);
  const otroNeg = await pedido(N + 1);
  const corp = await pedido(N + 2, { unidad_de_negocio: 'CORPORATE' });
  const ajeno = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${N + 3} · Ajeno ${RUN}`, pdv_finnegans: String(N + 3), unidad_de_negocio: 'FORMAS SHOP' } })).data;
  // Un pedido de otra vendedora, con su empresa: Vera no lo ve en Pedidos, tampoco acá.
  const mili = await usuario('mili-pdv', { profile: 'comercial' });
  const deMili = (await call('POST', '/records/company', { props: { name: `De Mili ${RUN}`, owner_id: mili.id } })).data;
  await call('PATCH', `/records/order/${ajeno.id}`, { props: { owner_id: mili.id } });
  await call('POST', '/associations', { from_id: ajeno.id, to_id: deMili.id });
  const negocio = (await call('POST', '/records/deal', { props: { dealname: `Negocio Pdv ${RUN}`, pipeline: 'default', amount: 1, owner_id: vera.id }, associations: [empresa.id] })).data;
  const otro = (await call('POST', '/records/deal', { props: { dealname: `Otro Pdv ${RUN}`, pipeline: 'default', amount: 1, owner_id: vera.id, pdv_finnegans: String(N + 1) }, associations: [empresa.id] })).data;
  assert.ok(otro.id);

  // 1. Por número exacto: el pedido, con cliente, monto y fecha; `exacto` lo marca.
  const r1 = (await buscar(String(N), negocio.id)).data;
  assert.equal(r1.exacto?.id, libre.id);
  assert.equal(r1.pedidos[0].id, libre.id, 'el exacto va primero');
  assert.equal(r1.exacto.pdv, N);
  assert.equal(r1.exacto.cliente, empresa.name);
  assert.equal(r1.exacto.monto, 250000);
  assert.match(r1.exacto.fecha, /^\d{4}-\d{2}-\d{2}$/, 'la fecha del pedido (la de Finnegans o la de alta)');
  assert.equal(r1.exacto.negocio, null);
  assert.equal(r1.exacto.otra_unidad, false);
  // «PDV 7100000» también.
  assert.equal((await buscar(`PDV ${N}`, negocio.id)).data.exacto?.id, libre.id);

  // 2. Por el principio del número: los que empiezan así; el que ya está en otro negocio lo dice, el de Corporate es de otra unidad.
  const r2 = (await buscar(String(N).slice(0, 5), negocio.id)).data;
  const de = (id) => r2.pedidos.find((p) => p.id === id);
  assert.ok(de(libre.id));
  assert.equal(de(otroNeg.id)?.negocio?.id, otro.id, 'avisa en qué negocio está');
  assert.equal(de(corp.id)?.otra_unidad, true);
  assert.equal(r2.exacto, null);

  // 3. Por cliente (sin tildes ni mayúsculas).
  const r3 = (await buscar(`cliente pdv ${RUN}`, negocio.id)).data;
  assert.ok(r3.pedidos.some((p) => p.id === libre.id));

  // 4. Sin escribir: los pedidos recientes de la empresa del negocio que no tienen negocio.
  const r4 = (await buscar('', negocio.id)).data;
  assert.equal(r4.sugeridos, true);
  assert.ok(r4.pedidos.some((p) => p.id === libre.id));
  assert.ok(!r4.pedidos.some((p) => p.id === otroNeg.id), 'el que ya tiene negocio no se sugiere');

  // 5. Un número que no está: lista vacía y sin exacto (la pantalla avisa y deja guardarlo igual).
  const r5 = (await buscar(String(N + 50), negocio.id)).data;
  assert.equal(r5.exacto, null);
  assert.equal(r5.pedidos.length, 0);

  // 6. Perfiles: Vera ve sus pedidos y no el de otra vendedora; Marketing no ve pedidos; los dos pueden o no traer.
  const rv = (await buscar(String(N).slice(0, 5), negocio.id, como(vera))).data;
  assert.ok(rv.pedidos.some((p) => p.id === libre.id));
  assert.ok(!rv.pedidos.some((p) => p.id === ajeno.id), 'el pedido de otra vendedora no aparece');
  assert.equal(rv.puede_traer, true, 'el lado comercial puede traer los pedidos nuevos desde acá');
  const re = (await buscar(String(N), undefined, como(eva))).data;
  assert.equal(re.pedidos.length, 0);
  assert.equal(re.puede_traer, false);
  assert.equal((await call('POST', '/negocios/pdv-pedidos/traer', {}, como(eva))).status, 403, 'Marketing no trae pedidos');
  // Un negocio que no ve: 404.
  const negMili = (await call('POST', '/records/deal', { props: { dealname: `De Mili ${RUN}`, pipeline: 'default', amount: 1, owner_id: mili.id } })).data;
  assert.equal((await buscar('', negMili.id, como(vera))).status, 404);

  // 7. Elegirlo lo asocia (la misma ruta de siempre) y después aparece como de este negocio.
  const pat = await call('PATCH', `/records/deal/${negocio.id}`, { props: { pdv_finnegans: String(r1.exacto.pdv) } }, como(vera));
  assert.equal(pat.status, 200);
  assert.equal((await buscar(String(N), negocio.id)).data.exacto.negocio?.id, negocio.id);

  // 8. Conector: lo mismo, con los permisos de cada uno.
  const deVera = herramienta(await tokenDe(vera));
  const c1 = await deVera('negocio_pdv_pedidos', { buscar: String(N), negocio: negocio.id });
  assert.equal(c1.error, false);
  assert.equal(c1.data.exacto?.id, libre.id);
  const c2 = await deVera('negocio_pdv_pedidos', { buscar: String(N + 3) });
  assert.equal(c2.data.exacto, null, 'por el conector tampoco ve el de otra vendedora');
  const deEva = herramienta(await tokenDe(eva));
  assert.equal((await deEva('negocio_pdv_pedidos', { buscar: String(N) })).data.pedidos.length, 0);
});

// Ajustes de Ro (17/12/2026): igual en NoEstrés; en Corporate se pide en «Cierre Ganado»; el número escrito con espacios
// o «PDV -» se guarda solo como número; si no está, se guarda igual y el pedido que llega después lo reconoce.
test('N° de PDV: NoEstrés y Corporate, espacios, y el pedido que llega después', async () => {
  const meta = (await call('GET', '/meta')).data;
  const etapa = (id) => meta.pipelines.flatMap((p) => p.stages).find((s) => s.id === id);
  for (const id of ['990934411', '1086856840', '1087443028', '1087337889', '989921336']) {
    assert.ok((etapa(id)?.config?.ask_props ?? []).includes('pdv_finnegans'), `la etapa ${etapa(id)?.label} (${id}) pide el N° de PDV`);
  }
  const NOESTRES = '687889576', CORP = '674405796';
  const empresa = (await call('POST', '/records/company', { props: { name: `NoEstres Pdv ${RUN} SA` } })).data;
  const ne = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${N + 10} · NoEstres Pdv ${RUN}`, pdv_finnegans: String(N + 10), unidad_de_negocio: 'NO ESTRÉS', hs_total_price: 90000 }, associations: [empresa.id] })).data;
  const shop = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${N + 11} · NoEstres Pdv ${RUN}`, pdv_finnegans: String(N + 11), unidad_de_negocio: 'FORMAS SHOP' }, associations: [empresa.id] })).data;
  const negNe = (await call('POST', '/records/deal', { props: { dealname: `NoEstres Pdv ${RUN}`, pipeline: NOESTRES, amount: 1 }, associations: [empresa.id] })).data;
  // En NoEstrés: el de NoEstrés se elige; el de Formas Shop es de otra unidad.
  const r = (await buscar(`NoEstres Pdv ${RUN}`, negNe.id)).data;
  assert.equal(r.pedidos.find((p) => p.id === ne.id)?.otra_unidad, false);
  assert.equal(r.pedidos.find((p) => p.id === shop.id)?.otra_unidad, true);
  // Escrito con espacios y «PDV -»: se busca y se guarda como número, y queda asociado.
  assert.equal((await buscar(`  PDV - ${String(N + 10).slice(0, 3)} ${String(N + 10).slice(3)} `, negNe.id)).data.exacto?.id, ne.id);
  const pat = await call('PATCH', `/records/deal/${negNe.id}`, { props: { dealstage: '1087443028', pdv_finnegans: ` PDV - ${N + 10} ` } });
  assert.equal(pat.status, 200);
  assert.equal(pat.data.props.pdv_finnegans, String(N + 10));
  assert.ok((await call('GET', `/records/deal/${negNe.id}`)).data.associations.order.some((o) => o.id === ne.id));

  // Corporate: «Cierre Ganado» con un número que todavía no está; se guarda igual (con espacios, queda el número)…
  const corpEmp = (await call('POST', '/records/company', { props: { name: `Corp Pdv ${RUN} SA` } })).data;
  const negCorp = (await call('POST', '/records/deal', { props: { dealname: `Corp Pdv ${RUN}`, pipeline: CORP, amount: 1 }, associations: [corpEmp.id] })).data;
  const tarde = N + 20;
  assert.equal((await buscar(String(tarde), negCorp.id)).data.exacto, null);
  const g = await call('PATCH', `/records/deal/${negCorp.id}`, { props: { dealstage: '989921336', pdv_finnegans: ` ${String(tarde).slice(0, 2)} ${String(tarde).slice(2)} ` } });
  assert.equal(g.status, 200);
  assert.equal(g.data.props.pdv_finnegans, String(tarde));
  assert.equal((await call('GET', `/records/deal/${negCorp.id}`)).data.associations.order?.length ?? 0, 0, 'todavía no hay pedido');
  // …y cuando el pedido llega de Finnegans (informe de cada hora), lo reconoce por el número y se asocia.
  const tok = (await call('POST', '/tokens', { name: `Pdv ${RUN}`, source: 'api' })).data.token;
  const hoy = new Date().toISOString().slice(0, 10);
  const llega = await fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: { [`PEDVTAFP - ${tarde}`]: 500000 }, vendedores: {}, pedidos: { [`PEDVTAFP - ${tarde}`]: { cliente: `CORP PDV ${RUN} SA`, fecha: hoy } } }) });
  assert.equal(llega.status, 200, await llega.text());
  const asoc = (await call('GET', `/records/deal/${negCorp.id}`)).data.associations.order ?? [];
  assert.equal(asoc.length, 1, 'el pedido que llegó después quedó asociado al negocio');
});
