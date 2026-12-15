// Tarjeta corta del pedido (15/12/2026; facturacion.ts → proponer, Facturacion.tsx): si el agente vuelve a proponer, la
// propuesta dice qué cambió de lo que se lee («Total: $ 1.210 → $ 2.420»), para no tener que comparar tablas.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const tokenDe = async (u) => (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => {
  const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await res.json()).result;
};

after(async () => { await api('PUT', '/facturacion/config', { activa: false }); });

test('facturación: la propuesta nueva dice qué cambió', async () => {
  const agente = (await api('POST', '/users', { email: `agente.tarj.${RUN}@formas.ar`, name: `Agente tarj ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true, directa: false })).status, 200);
  const mcp = mcpDe(await tokenDe(agente));
  const p = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Tarjeta ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 7${String(Date.now()).slice(-6)}') WHERE id = ${Number(p.id)}`);
  assert.equal((await api('POST', `/records/order/${p.id}/facturacion`, {})).status, 201);
  const id = (await api('GET', `/records/order/${p.id}/facturacion`)).data.actual.id;
  const body = { EmpresaCodigo: 'EMPRE01', Productos: [{ ProductoCodigo: 'X', Cantidad: 10, Precio: 100 }], Cliente: '9995' };
  const tabla = { comprobante: 'Factura A', fecha: '14/12/2026', neto: 1000, iva: 210, total: 1210, items: [{ producto: 'X', cantidad: 10 }] };
  await mcp('facturacion_tomar', { id });
  const uno = (await mcp('facturacion_proponer', { id, tabla, body })).structuredContent;
  assert.deepEqual(uno.propuesta.que_cambio, [], 'la primera no compara con nada');
  assert.equal((await api('POST', `/facturaciones/${id}/cambios`, { texto: 'van 20' })).status, 200);
  await mcp('facturacion_tomar', { id });
  const dos = (await mcp('facturacion_proponer', { id, body: { ...body, Productos: [{ ProductoCodigo: 'X', Cantidad: 20, Precio: 100 }] },
    tabla: { ...tabla, neto: 2000, iva: 420, total: 2420, items: [{ producto: 'X', cantidad: 20 }] } })).structuredContent;
  assert.deepEqual(dos.propuesta.que_cambio.map((c) => c.campo), ['Neto', 'IVA', 'Total', 'Productos']);
  assert.deepEqual(dos.propuesta.que_cambio.find((c) => c.campo === 'Total'), { campo: 'Total', antes: '$ 1.210', ahora: '$ 2.420' });
});
