// Tag «Sin facturar» de Pedidos (src/worker/facturado.ts y facturacionPedido en web/src/lib.tsx): sale de lo que Finnegans
// dice que falta facturar. El conector de Claude devuelve lo mismo al listar pedidos. Sin dato de Finnegans o anulado: nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('pedidos: sin facturar, facturado en parte, facturado y sin dato', async () => {
  const nuevo = async (n, props) => {
    const r = (await call('POST', '/records/order', { props: { hs_order_name: `PDV SF ${n} ${RUN}` } })).data;
    sql(`UPDATE records SET props = json_patch(props, '${JSON.stringify(props)}') WHERE id = ${Number(r.id)}`);
    return Number(r.id);
  };
  const ids = {
    sin: await nuevo('sin', { pedido_finnegans: 'PEDVTAFP - 1', hs_total_price: 1000, importe_por_facturar: 1000 }),
    parte: await nuevo('parte', { pedido_finnegans: 'PEDVTAFP - 2', hs_total_price: 1000, importe_por_facturar: 400 }),
    parteConFactura: await nuevo('parteFc', { pedido_finnegans: 'PEDVTAFP - 3', hs_total_price: 1000, importe_por_facturar: 1000, factura_numero: 'A-1' }),
    facturado: await nuevo('fact', { pedido_finnegans: 'PEDVTAFP - 4', hs_total_price: 1000, importe_por_facturar: 0, factura_numero: 'A-2' }),
    sinDato: await nuevo('dato', { pedido_finnegans: 'PEDVTAFP - 5', hs_total_price: 1000 }),
    anulado: await nuevo('anul', { pedido_finnegans: 'PEDVTAFP - 6', hs_total_price: 1000, importe_por_facturar: 1000, hs_pipeline_stage: '3c85a297-e9ce-400b-b42e-9f16853d69d6' }),
  };
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP SF ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'search_records', { object_type: 'order', query: `SF`, filters: [{ prop: 'hs_order_name', op: 'contains', value: RUN }], limit: 50 });
  const res = r.structuredContent ?? JSON.parse(r.content[0].text);
  const de = (id) => res.results.find((x) => x.id === id)?.facturacion;
  assert.equal(de(ids.sin), 'sin_facturar');
  assert.equal(de(ids.parte), 'en_parte');
  assert.equal(de(ids.parteConFactura), 'en_parte');
  assert.equal(de(ids.facturado), null);
  assert.equal(de(ids.sinDato), null, 'sin dato de Finnegans no es «sin facturar»');
  assert.equal(de(ids.anulado), null);
  // El filtro de la tabla («Sin facturar»): importe_por_facturar > 0. El anulado entra por el dato crudo, pero en Finnegans
  // los anulados no traen lo que falta facturar (aplicarSaldos lo borra), así que en la práctica no aparece.
  const f = await mcp(tok, 'search_records', { object_type: 'order', filters: [{ prop: 'hs_order_name', op: 'contains', value: RUN }, { prop: 'importe_por_facturar', op: 'gt', value: 0 }], limit: 50 });
  const fr = f.structuredContent ?? JSON.parse(f.content[0].text);
  for (const id of [ids.sin, ids.parte, ids.parteConFactura]) assert.ok(fr.results.some((x) => x.id === id));
  for (const id of [ids.facturado, ids.sinDato]) assert.ok(!fr.results.some((x) => x.id === id));
});
