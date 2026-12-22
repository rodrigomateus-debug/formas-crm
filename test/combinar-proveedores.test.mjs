// Combinar proveedores e impresores repetidos de Producción (17/12/2026): los productos pasan al que queda, el repetido
// sale de los desplegables sin borrarse, y vale igual por la pantalla y por el conector, con los mismos perfiles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('combinar impresores repetidos: productos al que queda, el otro sale del desplegable, perfiles y conector', async (t) => {
  const cfgAntes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });
  // Dos opciones de la misma imprenta (como «FYR SA» y «FYRSA» de ClickUp) y una tercera aparte.
  const A = `imp-a-${RUN}`, B = `imp-b-${RUN}`, C = `imp-c-${RUN}`;
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada) VALUES ('impresor', '${A}', 'GRAFICA ${RUN} SA', 900, 1), ('impresor', '${B}', 'GRAFICA${RUN}', 901, 1), ('impresor', '${C}', 'IMPRENTA ${RUN}', 902, 1)`);
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, nombre, estado, impresor) VALUES ('art1${RUN}', 'pdv${RUN}', 0, 'Taza', 'en el impresor', '${B}'), ('art2${RUN}', 'pdv${RUN}', 0, 'Gorra', 'entregados', '${B}'), ('art3${RUN}', 'pdv${RUN}', 0, 'Bolsa', 'pdv', '${A}')`);

  // La lista: el uso y el repetido por nombre.
  const lista = (await call('GET', '/produccion/opciones')).data;
  const b = lista.opciones.find((o) => o.option_id === B);
  assert.equal(b.usos, 2); assert.equal(b.abiertos, 1);
  assert.ok(lista.repetidos.some((g) => g.motivo === 'mismo_nombre' && g.opciones.includes(A) && g.opciones.includes(B) && !g.opciones.includes(C)));

  // Ventas no la ve; Logística la ve pero no combina; el conector dice lo mismo.
  const vera = await usuario('vera-comb', { profile: 'comercial' });
  const lucas = await usuario('lucas-comb', { perfiles: ['logistica'] });
  assert.equal((await call('GET', '/produccion/opciones', undefined, { 'x-dev-user': vera.email })).status, 403);
  assert.equal((await call('GET', '/produccion/opciones', undefined, { 'x-dev-user': lucas.email })).status, 200);
  const noPuede = await call('POST', '/produccion/opciones/combinar', { campo: 'impresor', de: [B], a: A }, { 'x-dev-user': lucas.email });
  assert.equal(noPuede.status, 403);
  const porClaude = await mcpDe(await tokenDe(lucas))('produccion_combinar_opciones', { campo: 'impresor', de: [B], a: A });
  assert.equal(porClaude.isError, true);
  assert.equal(porClaude.content[0].text, `Error: ${noPuede.data.error}`);

  // Validaciones.
  assert.equal((await call('POST', '/produccion/opciones/combinar', { campo: 'impresor', de: [A], a: A })).status, 400);
  assert.equal((await call('POST', '/produccion/opciones/combinar', { campo: 'impresor', de: ['no-existe'], a: A })).status, 404);

  // Producción combina por el conector.
  const sole = await usuario('sole-comb', { profile: 'produccion' });
  const r = await mcpDe(await tokenDe(sole))('produccion_combinar_opciones', { campo: 'impresor', de: [B], a: A });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const res = JSON.parse(r.content[0].text);
  assert.equal(res.productos_movidos, 2);
  assert.ok(!res.opciones.some((o) => o.option_id === B), 'el repetido sale de la lista');
  assert.equal(res.opciones.find((o) => o.option_id === A).usos, 3);
  // Ya no está en los desplegables del tablero, y no se puede elegir.
  const tablero = (await call('GET', '/produccion')).data;
  assert.ok(!tablero.opciones.some((o) => o.option_id === B));
  // Combinarlo de nuevo: ya no está.
  assert.equal((await call('POST', '/produccion/opciones/combinar', { campo: 'impresor', de: [B], a: C })).status, 404);
  // No se borró: queda marcado.
  const fila = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', `SELECT combinada_en FROM produccion_opciones WHERE option_id = '${B}'`]).toString())[0].results[0];
  assert.equal(fila.combinada_en, A);
});
