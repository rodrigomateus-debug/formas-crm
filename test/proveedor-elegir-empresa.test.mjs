// Agregar un proveedor o impresor eligiendo una empresa que ya está en el Hub, aunque sea cliente (pedido de Rodrigo del
// 17/12/2026: «que busque entre las empresas ya cargadas, aunque sean clientes, para que no se dupliquen»). Producción ve
// solo nombre, CUIT y relación de esas empresas. Por la pantalla y por el conector, con los mismos perfiles. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('agregar un proveedor o impresor eligiendo una empresa del Hub (también un cliente)', async (t) => {
  const cfgAntes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });

  const cliente = (await call('POST', '/records/company', { props: { name: `Textil Ejemplo ${RUN} S.A.`, cuit: '30-71234567-9' } })).data;
  const sole = await usuario('sole-elige', { profile: 'produccion' });
  const vera = await usuario('vera-elige', { profile: 'comercial' });
  const comoSole = { 'x-dev-user': sole.email };

  // Producción la encuentra aunque sea cliente: por nombre (sin forma societaria) y por CUIT. Solo nombre, CUIT y relación.
  const porNombre = await call('GET', `/produccion/opciones/empresas?q=${encodeURIComponent(`textil ejemplo ${RUN} sa`)}`, undefined, comoSole);
  assert.equal(porNombre.status, 200, JSON.stringify(porNombre.data));
  const e = porNombre.data.empresas.find((x) => x.id === cliente.id);
  assert.ok(e, 'aparece el cliente');
  assert.deepEqual(Object.keys(e).sort(), ['cuit', 'en_produccion', 'id', 'igual', 'nombre', 'relacion']);
  assert.deepEqual(e.relacion, ['cliente']);
  assert.equal(e.igual, true);
  assert.ok((await call('GET', '/produccion/opciones/empresas?q=30712345679', undefined, comoSole)).data.empresas.some((x) => x.id === cliente.id), 'por CUIT');
  // Ventas no usa este buscador (no agrega proveedores).
  assert.equal((await call('GET', `/produccion/opciones/empresas?q=textil`, undefined, { 'x-dev-user': vera.email })).status, 403);
  // Producción sigue sin abrir la ficha del cliente.
  assert.notEqual((await call('GET', `/records/company/${cliente.id}`, undefined, comoSole)).status, 200);

  // Elegirla: la opción queda atada a esa empresa, con su nombre, y la empresa suma «Impresor» sin dejar de ser cliente.
  const r = await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: `Textil ${RUN}`, company_id: cliente.id }, comoSole);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.nueva, true);
  assert.equal(r.data.opcion.company_id, cliente.id);
  assert.equal(r.data.opcion.nombre, `Textil Ejemplo ${RUN} S.A.`);
  const ficha = (await call('GET', `/records/company/${cliente.id}`)).data;
  assert.equal((ficha.record ?? ficha).props.tipo_de_relacion, 'cliente;impresor');
  // Otra vez la misma: devuelve la que ya está (no duplica). Y escrita a mano con el nombre que se usó, también.
  const otra = await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: 'lo que sea', company_id: cliente.id }, comoSole);
  assert.equal(otra.data.nueva, false);
  assert.equal(otra.data.opcion.option_id, r.data.opcion.option_id);
  const aMano = await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: `Textil ${RUN}` }, comoSole);
  assert.equal(aMano.data.opcion.option_id, r.data.opcion.option_id);
  // El buscador ya la muestra como impresor de la lista.
  const ahora = (await call('GET', `/produccion/opciones/empresas?q=${encodeURIComponent(`Textil Ejemplo ${RUN}`)}`, undefined, comoSole)).data.empresas.find((x) => x.id === cliente.id);
  assert.deepEqual(ahora.en_produccion, ['impresor']);
  assert.deepEqual(ahora.relacion, ['cliente', 'impresor']);

  // Validaciones: empresa que no está, Ventas no agrega.
  assert.equal((await call('POST', '/produccion/opciones', { campo: 'proveedor', company_id: 999999999 }, comoSole)).status, 404);
  assert.equal((await call('POST', '/produccion/opciones', { campo: 'proveedor', company_id: cliente.id }, { 'x-dev-user': vera.email })).status, 403);

  // Por Claude, igual: buscar y elegir como proveedor.
  const mcp = mcpDe(await tokenDe(sole));
  const b = await mcp('produccion_buscar_empresa', { q: `Textil Ejemplo ${RUN}` });
  assert.ok(!b.isError, JSON.stringify(b));
  assert.ok(JSON.parse(b.content[0].text).empresas.some((x) => x.id === cliente.id));
  const p = await mcp('produccion_agregar_opcion', { campo: 'proveedor', company_id: cliente.id });
  assert.ok(!p.isError, JSON.stringify(p));
  assert.equal(JSON.parse(p.content[0].text).opcion.company_id, cliente.id);
  const fin = (await call('GET', `/records/company/${cliente.id}`)).data;
  assert.deepEqual((fin.record ?? fin).props.tipo_de_relacion.split(';').sort(), ['cliente', 'impresor', 'proveedor']);
  const deVera = await mcpDe(await tokenDe(vera))('produccion_buscar_empresa', { q: 'textil' });
  assert.ok(deVera.isError, 'Ventas no');
});
