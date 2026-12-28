// Orden de compra del cliente en el pedido (src/worker/ocCliente.ts, 28/12/2026): se adjunta en el pedido o se marca un
// archivo de la conversación. Controla la carga, el número, reemplazar y quitar, quién puede, que un archivo del chat interno
// no se muestre a todos, que borrar el mensaje no borre la orden y que el conector respete lo mismo. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numeroDeNombre, pareceOc } from '../src/worker/ocClienteRegla.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const como = (u) => (u ? { 'x-dev-user': u.email } : {});
async function usuario(slug, body) {
  const email = `${slug}-${RUN}@formas.ar`;
  const r = await call('POST', '/users', { email, name: `${slug} ${RUN}`, role: 'member', ...body });
  assert.ok(r.data?.id, JSON.stringify(r.data));
  return { id: r.data.id, email };
}
const PDF = (s) => Buffer.from(`%PDF-1.4\n% ${s}\n%%EOF`);
const formulario = (bytes, nombre, extra = {}) => {
  const fd = new FormData();
  fd.append('archivo', new File([bytes], nombre, { type: 'application/pdf' }));
  for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
  return fd;
};
const nuevoPedido = async (owner) => (await call('POST', '/records/order', { props: { hs_order_name: `PDV OC ${RUN}`, ...(owner ? { owner_id: owner.id } : {}) } })).data.id;

test('el nombre del archivo: qué parece una orden de compra y con qué número', () => {
  for (const [nombre, numero] of [['OC_4500123.pdf', '4500123'], ['Orden de compra 88.pdf', '88'], ['orden de compra Nº 1234.pdf', '1234'], ['O.C. 77-2026.pdf', '77-2026'],
    ['PO-7781.pdf', '7781'], ['Purchase Order 991.pdf', '991'], ['Orden de Compra.pdf', null], ['oc4500.pdf', '4500']]) {
    assert.equal(pareceOc(nombre), true, nombre);
    assert.equal(numeroDeNombre(nombre), numero, nombre);
  }
  for (const nombre of ['Boceto botella.pdf', 'logo choco 2.pdf', 'Foto docena.jpg', 'propuesta 2026.pdf', 'Cotización 455.pdf', 'poster 3.png', 'IMG_2041.jpg', 'doc 12.pdf']) {
    assert.equal(pareceOc(nombre), false, nombre);
  }
});

test('cargar, numerar, reemplazar y quitar, con sus permisos', async () => {
  const ana = await usuario('ana-oc', { profile: 'comercial' });
  const beto = await usuario('beto-oc', { profile: 'comercial' });
  const prod = await usuario('prod-oc', { profile: 'produccion' });
  const eva = await usuario('eva-oc', { perfiles: ['marketing'] });
  const id = await nuevoPedido(ana);
  const url = `/records/order/${id}/oc-cliente`;

  assert.deepEqual((await call('GET', url, undefined, como(ana))).data, { ocs: [], puede_cargar: true });
  const r = await call('POST', url, formulario(PDF('uno'), 'OC 4500123.pdf'), como(ana));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const [oc] = r.data.ocs;
  assert.equal(oc.numero, '4500123');
  assert.equal(oc.user_id, ana.id);
  assert.equal(oc.se_ve, true);
  assert.equal((await call('POST', url, formulario(PDF('uno'), 'OC 4500123.pdf'), como(ana))).status, 409, 'la misma dos veces, no');
  assert.equal((await call('POST', url, formulario(PDF(''), 'x.pdf', { reemplaza: 99999999 }), como(ana))).status, 404);

  // Otra vendedora y Marketing no la cargan ni la tocan; Producción sí.
  for (const u of [beto, eva]) {
    assert.ok([403, 404].includes((await call('POST', url, formulario(PDF('x'), 'OC 1.pdf'), como(u))).status), u.email);
    assert.ok([403, 404].includes((await call('PATCH', `/oc-cliente/${oc.id}`, { numero: '1' }, como(u))).status), u.email);
    assert.ok([403, 404].includes((await call('DELETE', `/oc-cliente/${oc.id}`, undefined, como(u))).status), u.email);
  }
  const num = await call('PATCH', `/oc-cliente/${oc.id}`, { numero: ' 4500124 ' }, como(prod));
  assert.equal(num.data.ocs[0].numero, '4500124');
  assert.equal((await call('PATCH', `/oc-cliente/${oc.id}`, { numero: '<b>' }, como(prod))).status, 400);

  // El archivo: se ve en el navegador o se baja.
  const ver = await fetch(`${CRM}/api/oc-cliente/${oc.id}/archivo`);
  assert.equal(ver.headers.get('content-type'), 'application/pdf');
  assert.match(ver.headers.get('content-disposition'), /^inline/);
  assert.deepEqual(Buffer.from(await ver.arrayBuffer()), PDF('uno'));
  const bajar = await fetch(`${CRM}/api/oc-cliente/${oc.id}/archivo?descargar=1`);
  await bajar.arrayBuffer();
  assert.match(bajar.headers.get('content-disposition'), /^attachment/);

  // Una segunda, y reemplazar la primera: queda la nueva y la vieja deja de estar.
  await call('POST', url, formulario(PDF('dos'), 'Orden de compra 88.pdf'), como(ana));
  const rem = await call('POST', url, formulario(PDF('tres'), 'OC 4500125.pdf', { reemplaza: oc.id }), como(ana));
  assert.deepEqual(rem.data.ocs.map((o) => o.numero), ['88', '4500125']);
  assert.equal((await call('GET', `/oc-cliente/${oc.id}/archivo`)).status, 404);
  assert.deepEqual((await call('DELETE', `/oc-cliente/${rem.data.ocs[0].id}`, undefined, como(ana))).data.ocs.map((o) => o.numero), ['4500125']);

  // Un negocio no tiene este recuadro.
  const neg = (await call('POST', '/records/deal', { props: { dealname: `Neg ${RUN}`, pipeline: 'default' } })).data.id;
  assert.equal((await call('GET', `/records/order/${neg}/oc-cliente`)).status, 404);
});

test('desde la conversación: marcar, «No», chat interno y borrar el mensaje', async () => {
  const id = await nuevoPedido();
  const conv = `/records/order/${id}/conversacion`;
  const subir = async (s, nombre) => (await call('POST', `${conv}/adjuntos`, formulario(PDF(s), nombre))).data;
  const a = await subir('oc del chat', 'OC 777.pdf'), otro = await subir('no es', 'OC vieja 5.pdf'), priv = await subir('priv', 'OC interna 9.pdf');
  const m = await call('POST', conv, { body: 'Mandaron la orden', adjuntos: [a.id, otro.id] });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  assert.equal((await call('POST', conv, { body: 'interno', interno: true, adjuntos: [priv.id] })).status, 201);

  let c = (await call('GET', conv)).data;
  assert.deepEqual([c.oc_cliente.hay, c.oc_cliente.puede, c.oc_cliente.adjuntos], [false, true, []], 'nada se marca solo');
  assert.equal((await call('PUT', `${conv}/adjuntos/${otro.id}/no-es-oc`)).status, 200);
  assert.equal((await call('POST', `/records/order/${id}/oc-cliente`, { adjunto_id: priv.id })).status, 400, 'lo del chat interno no se muestra a todos');
  const ajeno = await nuevoPedido();
  assert.equal((await call('POST', `/records/order/${ajeno}/oc-cliente`, { adjunto_id: a.id })).status, 404, 'ni el archivo de otro pedido');

  const r = await call('POST', `/records/order/${id}/oc-cliente`, { adjunto_id: a.id });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.ocs[0].numero, '777');
  c = (await call('GET', conv)).data;
  assert.equal(c.oc_cliente.hay, true);
  assert.deepEqual(c.oc_cliente.adjuntos, [a.id]);
  const adj = c.items.flatMap((i) => i.adjuntos ?? []);
  assert.ok(adj.find((x) => x.id === otro.id).no_es_oc, 'el «No» queda');
  assert.ok(!adj.find((x) => x.id === a.id).no_es_oc);

  assert.equal((await call('DELETE', `/mensajes/${m.data.id}`)).status, 200);
  const q = (await call('GET', `/records/order/${id}/oc-cliente`)).data;
  assert.equal(q.ocs.length, 1, 'borrar el mensaje no borra la orden');
  assert.equal((await fetch(`${CRM}/api${q.ocs[0].url.replace('/api', '')}`)).status, 200);
});

test('desde Claude: pedido_oc_cliente y pedido_detalle, con los mismos permisos', async () => {
  const ana = await usuario('ana2-oc', { profile: 'comercial' });
  const beto = await usuario('beto2-oc', { profile: 'comercial' });
  const id = await nuevoPedido(ana);
  const tok = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.id}`, source: 'mcp', user_id: u.id })).data.token;
  const mcp = (t) => async (name, args) => (await (await fetch(`${CRM}/mcp/${t}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const deAna = mcp(await tok(ana)), deBeto = mcp(await tok(beto));
  const carga = { id, accion: 'cargar', base64: PDF('claude').toString('base64'), nombre: 'oc.pdf', numero: '900' };
  assert.equal((await deBeto('pedido_oc_cliente', carga)).isError, true);
  const r = await deAna('pedido_oc_cliente', carga);
  assert.ok(!r.isError, JSON.stringify(r));
  const leer = async () => JSON.parse((await deAna('pedido_detalle', { id, partes: ['oc_cliente'] })).content[0].text).oc_cliente;
  const oc = (await leer()).ocs[0];
  assert.equal(oc.numero, '900');
  assert.ok(!(await deAna('pedido_oc_cliente', { id, accion: 'numero', oc: oc.id, numero: '901' })).isError);
  assert.equal((await leer()).ocs[0].numero, '901');
  assert.equal((await deAna('pedido_oc_cliente', { id: await nuevoPedido(ana), accion: 'quitar', oc: oc.id })).isError, true, 'la de otro pedido, no');
  assert.ok(!(await deAna('pedido_oc_cliente', { id, accion: 'quitar', oc: oc.id })).isError);
  assert.deepEqual((await leer()).ocs, []);
});
