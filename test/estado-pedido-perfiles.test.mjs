// Quién mueve el estado del pedido (17/12/2026): desde el 09/12 Producción usa solo el Hub, así que Producción y Logística
// mueven las etapas de producción en adelante (también por el conector); Ventas y Back office, solo las de antes de
// producción; anular o desanular, solo administración (src/worker/records.ts, checkOrderStage).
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
const EN_PRODUCCION = '1237498994';
const LISTO_ENTREGAR = '1237498996';
const ENTREGADO = '1237498998';
const ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';

test('estado del pedido: Producción y Logística mueven de producción en adelante, Ventas solo antes', async () => {
  const vende = await usuario('vende-est', { profile: 'comercial' });
  const ceci = await usuario('ceci-est', { profile: 'produccion' });
  const martin = await usuario('martin-est', { profile: 'logistica' });
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Estado`, owner_id: vende.id, hs_pipeline_stage: LISTO_PRODUCCION } })).data;
  const mover = (u, stage) => call('PATCH', `/records/order/${pedido.id}`, { props: { hs_pipeline_stage: stage } }, como(u));

  // Ventas: hasta «Listo para producción», no más; y el mensaje ya no habla de ClickUp.
  const no = await mover(vende, EN_PRODUCCION);
  assert.equal(no.status, 403, 'la vendedora no pasa a En producción');
  assert.doesNotMatch(JSON.stringify(no.data), /ClickUp/);
  assert.match(JSON.stringify(no.data), /Pendiente de boceto u OC/);

  // Producción lo pasa a En producción y a Listo para entregar; Logística lo entrega, y lo puede volver atrás si se equivocó.
  assert.equal((await mover(ceci, EN_PRODUCCION)).status, 200, 'Producción a En producción');
  assert.equal((await mover(ceci, LISTO_ENTREGAR)).status, 200, 'Producción a Listo para entregar');
  assert.equal((await mover(martin, ENTREGADO)).status, 200, 'Logística a Entregado');
  assert.equal((await mover(ceci, LISTO_ENTREGAR)).status, 200, 'Producción lo saca de Entregado (el caso del 17/12)');
  // La vendedora no lo toca una vez en producción.
  assert.equal((await mover(vende, CONFIRMADO)).status, 403, 'la vendedora no lo vuelve atrás desde producción');

  // Anular, solo administración.
  assert.equal((await mover(ceci, ANULADO)).status, 403, 'Producción no anula');
  assert.equal((await mover(martin, ANULADO)).status, 403, 'Logística no anula');

  // Por el conector de Claude rige la misma regla: la vendedora, en su propio pedido, no lo saca de producción.
  // (Además, desde Claude cada uno cambia solo lo suyo: eso no cambia acá.)
  const herr = herramientaDe(await tokenDe(vende));
  const r = await herr('update_record', { id: pedido.id, properties: { hs_pipeline_stage: CONFIRMADO } });
  assert.ok(r.isError, JSON.stringify(r));
  assert.match(JSON.stringify(r), /Pendiente de boceto u OC/);
  assert.equal((await call('GET', `/records/order/${pedido.id}`)).data.record.props.hs_pipeline_stage, LISTO_ENTREGAR);
});
