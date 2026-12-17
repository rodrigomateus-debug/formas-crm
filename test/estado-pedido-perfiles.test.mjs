// Quién mueve el estado del pedido (17/12/2026, criterio de Rodrigo): a mano, solo antes de producción. De «Listo para
// producción» en adelante sale de los estados de los productos en Producción, para que no se desfase; el mensaje lo dice
// (ya no nombra ClickUp). Anular o desanular, solo administración (src/worker/records.ts, checkOrderStage).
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
const herramientaDe = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
const LISTO_PRODUCCION = '3725360f-519b-4b18-a593-494d60a29c9f';
const BOCETO = 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9';
const EN_PRODUCCION = '1237498994';
const LISTO_ENTREGAR = '1237498996';
const ENTREGADO = '1237498998';
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';

test('estado del pedido: a mano solo antes de producción; después sale de los productos', async () => {
  const vende = await usuario('vende-est', { profile: 'comercial' });
  const ceci = await usuario('ceci-est', { profile: 'produccion' });
  const martin = await usuario('martin-est', { profile: 'logistica' });
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Estado`, owner_id: vende.id, hs_pipeline_stage: LISTO_PRODUCCION } })).data;
  const mover = (u, stage) => call('PATCH', `/records/order/${pedido.id}`, { props: { hs_pipeline_stage: stage } }, como(u));

  // Nadie que no sea admin lo pasa a mano a En producción; el mensaje manda a cambiar los productos y no nombra ClickUp.
  for (const u of [vende, ceci, martin]) {
    const no = await mover(u, EN_PRODUCCION);
    assert.equal(no.status, 403, `${u.name} no a En producción`);
    assert.doesNotMatch(JSON.stringify(no.data), /ClickUp/);
    assert.match(JSON.stringify(no.data), /estados de sus productos/);
    assert.match(JSON.stringify(no.data), /Pendiente de boceto u OC/);
  }
  // Antes de producción, la vendedora lo sigue moviendo (también para atrás).
  assert.equal((await mover(vende, CONFIRMADO)).status, 200, 'la vendedora lo vuelve a Confirmado');
  assert.equal((await mover(vende, LISTO_PRODUCCION)).status, 200, 'y a Listo para producción');

  // Producción también lo mueve en las etapas de ventas, por si la vendedora se cuelga (desde Pedidos).
  assert.equal((await mover(vende, BOCETO)).status, 200, 'la vendedora a Pendiente Boceto Digital');
  assert.equal((await mover(ceci, LISTO_PRODUCCION)).status, 200, 'Producción lo pasa a Listo para producción');
  assert.equal((await mover(ceci, BOCETO)).status, 200, 'y lo vuelve atrás si se equivocó');
  assert.equal((await mover(ceci, LISTO_PRODUCCION)).status, 200);

  // Un pedido ya entregado (el caso del 17/12): Producción tampoco lo mueve a mano.
  assert.equal((await call('PATCH', `/records/order/${pedido.id}`, { props: { hs_pipeline_stage: ENTREGADO } })).status, 200, 'admin sí');
  assert.equal((await mover(ceci, LISTO_ENTREGAR)).status, 403, 'Producción no lo saca de Entregado a mano');
  // Anular, solo administración, con su propio mensaje.
  const an = await mover(vende, ANULADO);
  assert.equal(an.status, 403);
  assert.match(JSON.stringify(an.data), /Solo administración anula/);

  // Por el conector de Claude rige la misma regla (la vendedora, en su propio pedido).
  const herr = herramientaDe(await tokenDe(vende));
  const r = await herr('update_record', { id: pedido.id, properties: { hs_pipeline_stage: EN_PRODUCCION } });
  assert.ok(r.isError, JSON.stringify(r));
  assert.match(JSON.stringify(r), /estados de sus productos/);
  assert.equal((await call('GET', `/records/order/${pedido.id}`)).data.record.props.hs_pipeline_stage, ENTREGADO);
});
