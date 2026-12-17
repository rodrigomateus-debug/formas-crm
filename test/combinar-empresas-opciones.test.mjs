// Combinar empresas (17/12/2026): sus opciones de proveedor/impresor de Producción pasan a la empresa que queda,
// por la pantalla y por merge_records del conector (que ahora pasa por la misma ruta de la API).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString();
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const empresa = async (nombre) => (await call('POST', '/records/company', { props: { name: nombre, tipo_de_relacion: 'proveedor' } })).data;
const empresaDe = (opcion) => JSON.parse(sql(`SELECT company_id FROM produccion_opciones WHERE option_id = '${opcion}'`))[0].results[0].company_id;

test('combinar empresas por el conector mueve sus opciones de impresor a la que queda', async () => {
  const admin = (await call('POST', '/users', { email: `admin-comb.${RUN}@formas.ar`, name: `Admin ${RUN}`, role: 'admin' })).data;
  const tok = (await call('POST', '/tokens', { name: `MCP ${RUN}`, source: 'mcp', user_id: admin.id })).data.token;
  const queda = await empresa(`IMPRENTA ${RUN}`);
  const sale = await empresa(`IMPRENTA${RUN}`);
  const OP = `imp-emp-${RUN}`;
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada, company_id) VALUES ('impresor', '${OP}', 'IMPRENTA${RUN}', 950, 1, ${sale.id})`);

  const res = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'merge_records', arguments: { primary_id: queda.id, secondary_id: sale.id } } }) })).json();
  assert.ok(!res.result.isError, JSON.stringify(res.result));
  assert.equal(empresaDe(OP), queda.id);
});

test('combinar empresas por la pantalla también mueve sus opciones', async () => {
  const queda = await empresa(`GRAFICA ${RUN}`);
  const sale = await empresa(`GRAFICA${RUN}`);
  const OP = `imp-emp2-${RUN}`;
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada, company_id) VALUES ('impresor', '${OP}', 'GRAFICA${RUN}', 951, 1, ${sale.id})`);
  assert.equal((await call('POST', `/records/company/${queda.id}/merge`, { other_id: sale.id })).status, 200);
  assert.equal(empresaDe(OP), queda.id);
});
