import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const como = (u) => { asUser = u?.email ?? u ?? null; };
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const tokenDe = async (u) => { const prev = asUser; como(null); const t = (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token; asUser = prev; return t; };
const mcpDe = (tok) => async (name, args = {}) => {
  const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await res.json()).result;
};

after(async () => { como(null); await api('PUT', '/facturacion/config', { activa: false }); });

// Regla de Rodrigo (17/12/2026): toda factura de FP DEMO sale con el imprimible «FP DEMO Proforma», nunca otro; las de Formas
// siguen como siempre y nunca con ese.
async function emitida(empresa, numero) {
  como(null);
  const vend = (await api('POST', '/users', { email: `vend.impr.${empresa}.${RUN}@formas.ar`, name: `Vend ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.impr.${empresa}.${RUN}@formas.ar`, name: `Agente ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 200);
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Impr ${empresa} ${RUN}`, owner_id: vend.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 7${String(Date.now()).slice(-5)}') WHERE id = ${Number(pedido.id)}`);
  const id = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data.id;
  const mcp = mcpDe(await tokenDe(agente));
  await mcp('facturacion_tomar', { id });
  const body = { EmpresaCodigo: empresa, TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 10, Precio: 100 }], Cliente: '1', NumeroComprobante: numero };
  const prop = (await mcp('facturacion_proponer', { id, tabla: { comprobante: 'Factura B', neto: 1000, total: 1000 }, body, avisos: ['revisar'] })).structuredContent;
  como(null);
  assert.equal((await api('POST', `/facturaciones/${id}/aprobar`, { huella: prop.huella })).status, 200);
  const tom = (await mcp('facturacion_tomar', { id })).structuredContent;
  await mcp('facturacion_emitiendo', { id, body, factura_ie: `FC IMPR-${empresa}-${RUN} 1` });
  assert.equal((await mcp('facturacion_resultado', { id, estado: 'emitida', numero, total: 1000 })).structuredContent.estado, 'emitida');
  return { id, mcp, tom, pedido };
}

test('FP DEMO: el mail solo se informa con «FP DEMO Proforma»', async () => {
  const { id, mcp, tom, pedido } = await emitida('7', 'B-0001-00000099');
  assert.equal(tom.imprimible, 'FP DEMO Proforma');
  assert.match(tom.instrucciones, /FP DEMO Proforma/);
  let r = await mcp('facturacion_mail', { id, enviado: true, texto: 'a Mili y a Lara' });
  assert.equal(r.isError, true, 'sin imprimible, en FP DEMO, no');
  r = await mcp('facturacion_mail', { id, enviado: true, texto: 'a Mili y a Lara', imprimible: 'FACTURA DE VENTA FP' });
  assert.equal(r.isError, true, 'otro imprimible, no');
  assert.match(JSON.stringify(r), /FP DEMO Proforma/);
  r = await mcp('facturacion_mail', { id, enviado: true, texto: 'a Mili y a Lara', imprimible: 'FP DEMO Proforma' });
  assert.equal(r.isError, undefined, JSON.stringify(r));
  como(null);
  const v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.mail.enviado, true);
  assert.match(v.actual.mail.texto, /imprimible «FP DEMO Proforma»/);
});

test('Formas: sigue como siempre y nunca con «FP DEMO Proforma»', async () => {
  const { id, mcp, tom } = await emitida('EMPRE01', 'B-00006-00000099');
  assert.equal(tom.imprimible, null);
  assert.doesNotMatch(tom.instrucciones, /FP DEMO Proforma/);
  let r = await mcp('facturacion_mail', { id, enviado: true, texto: 'a Mili', imprimible: 'FP DEMO Proforma' });
  assert.equal(r.isError, true);
  r = await mcp('facturacion_mail', { id, enviado: true, texto: 'a Mili' });
  assert.equal(r.isError, undefined, 'sin imprimible, como antes');
});
