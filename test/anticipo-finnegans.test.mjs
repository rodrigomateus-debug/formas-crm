// Cuando Finnegans registra el anticipo, el pedido pasa solo de «$ Pendiente de Anticipo» a «Pendiente Boceto Digital», y solo
// si sigue en esa etapa (pedido de Ro del 22/12/2026; aplicarSaldos en src/worker/totales.ts). Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae', ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
const BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9', LISTO = '3725360f-519b-4b18-a593-494d60a29c9f';
const PRODUCCION = '1237498994', ENTREGADO = '1237498998', ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
async function api(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const token = (await api('POST', '/tokens', { name: `Anticipo ${RUN}`, source: 'api' })).data.token;
const H = { authorization: `Bearer ${token}` };
let n = 700000 + Math.floor(Math.random() * 90000) * 3;

async function pedido(etapa) {
  const num = ++n, clave = `PEDVTASTP - ${num}`;
  const alta = await api('POST', '/hooks/pedidos/totales', { totales: { [clave]: 1000 }, pedidos: { [clave]: { cliente: `Prueba ${RUN}`, cuit: '30711111119', fecha: '2026-12-01' } } }, H);
  assert.equal(alta.data.nuevos?.creados, 1, JSON.stringify(alta.data));
  const id = (await api('GET', `/records/order?q=${encodeURIComponent(`PDV ${num}`)}`)).data.results[0].id;
  await mover(id, etapa);
  return { id, clave };
}
async function mover(id, etapa) {
  const r = await api('PATCH', `/records/order/${id}`, { props: { hs_pipeline_stage: etapa } }, { 'x-confirmar': 'anular' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
const cobrar = async (p, cobrado, falta = 1000 - cobrado) => {
  const r = await api('POST', '/hooks/pedidos/saldos', { filas: [], cobrado: { [p.clave]: cobrado }, porFacturar: { [p.clave]: falta } }, H);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const etapaDe = async (p) => (await api('GET', `/records/order/${p.id}`)).data.record.props.hs_pipeline_stage;

test('sin pago, o con menos del 1 %, sigue en «$ Pendiente de Anticipo»; con el anticipo pasa a «Pendiente Boceto Digital»', async () => {
  const p = await pedido(ANTICIPO);
  await cobrar(p, 0);
  assert.equal(await etapaDe(p), ANTICIPO);
  await cobrar(p, 5);
  assert.equal(await etapaDe(p), ANTICIPO, 'un redondeo no es un pago');
  assert.equal((await cobrar(p, 500)).con_anticipo, 1);
  assert.equal(await etapaDe(p), BOCETO);
  const h = (await api('GET', `/records/order/${p.id}/history?property=hs_pipeline_stage`)).data;
  const filas = h.results ?? h;
  assert.ok(filas.some((c) => c.prop === 'hs_pipeline_stage' && c.old_value === ANTICIPO && c.new_value === BOCETO && c.source === 'finnegans'), JSON.stringify(filas).slice(0, 600));
});

test('pagado entero en la primera lectura, también', async () => {
  const p = await pedido(ANTICIPO);
  await cobrar(p, 1000);
  assert.equal(await etapaDe(p), BOCETO);
});

test('en cualquier otra etapa el pago no lo mueve, ni para adelante ni para atrás', async () => {
  for (const etapa of [CONFIRMADO, BOCETO, LISTO, PRODUCCION, ENTREGADO, ANULADO]) {
    const p = await pedido(etapa);
    await cobrar(p, 500);
    await cobrar(p, 1000);
    assert.equal(await etapaDe(p), etapa);
  }
});

test('si la comercial lo vuelve a «$ Pendiente de Anticipo», queda ahí hasta que entre otro pago', async () => {
  const p = await pedido(ANTICIPO);
  await cobrar(p, 300);
  await mover(p.id, ANTICIPO);
  await cobrar(p, 300);
  assert.equal(await etapaDe(p), ANTICIPO, 'la lectura de cada hora no se lo pisa');
  await cobrar(p, 600);
  assert.equal(await etapaDe(p), BOCETO);
});
