// Proveedores e impresores en Empresas (17/12/2026): una empresa puede ser cliente y además proveedor o impresor
// («Proveedor de»), sin dejar de ser cliente. Producción y Logística entran a Empresas y ven solo proveedores e
// impresores, en la pantalla y en el conector. Al agregar un proveedor en Producción se reusa el cliente con ese nombre.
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
const buscar = (filters, headers) => call('POST', '/records/company/search', { q: RUN, filters, limit: 50 }, headers);
const nombres = (r) => r.data.results.map((x) => x.name).sort();

test('proveedores e impresores: cliente que provee, Empresas para Producción y Logística, conector', async () => {
  const cliente = (await call('POST', '/records/company', { props: { name: `Cliente Solo ${RUN}` } })).data;
  const mixto = (await call('POST', '/records/company', { props: { name: `Cliente Imprime ${RUN}`, tipo_de_relacion: 'cliente;impresor' } })).data;
  const prov = (await call('POST', '/records/company', { props: { name: `Proveedor Puro ${RUN}`, tipo_de_relacion: 'proveedor' } })).data;
  assert.ok(cliente.id && mixto.id && prov.id);

  // «Relación» de varias opciones (17/12/2026): el cliente que imprime sigue siendo cliente y además es impresor.
  assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['cliente'] }])), [`Cliente Imprime ${RUN}`, `Cliente Solo ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['proveedor'] }])), [`Proveedor Puro ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['impresor'] }])), [`Cliente Imprime ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['proveedor', 'impresor'] }])), [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'not_in', values: ['cliente'] }])), [`Proveedor Puro ${RUN}`]);
  // Filtros por la propiedad, como en una vista guardada o el conector: tiene alguna de esas relaciones.
  assert.deepEqual(nombres(await buscar([{ prop: 'tipo_de_relacion', op: 'eq', value: 'impresor' }])), [`Cliente Imprime ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: 'tipo_de_relacion', op: 'in', values: ['proveedor', 'impresor'] }])), [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: 'tipo_de_relacion', op: 'neq', value: 'cliente' }])), [`Proveedor Puro ${RUN}`]);
  // Vistas guardadas antes del 17/12/2026 que filtran u ordenan por «Proveedor de»: siguen andando, ahora por «Relación».
  assert.deepEqual(nombres(await buscar([{ prop: 'proveedor_de', op: 'contains', value: 'impresion' }])), [`Cliente Imprime ${RUN}`]);
  assert.deepEqual(nombres(await buscar([{ prop: 'proveedor_de', op: 'known' }])), [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`]);
  assert.equal((await call('GET', `/records/company?q=${RUN}&sort=proveedor_de&dir=asc`)).status, 200, 'ordenar por la vieja no falla');
  // «Proveedor de» ya no está: es parte de «Relación».
  const propsEmpresa = (await call('GET', '/meta')).data.properties.filter((p) => p.object_type === 'company');
  assert.ok(!propsEmpresa.some((p) => p.name === 'proveedor_de'), 'Proveedor de no se ve');
  const rel = propsEmpresa.find((p) => p.name === 'tipo_de_relacion');
  assert.equal(rel.type, 'multienum');
  assert.equal(rel.label, 'Relación');

  // Producción y Logística: solo proveedores e impresores, aunque pidan clientes.
  const sole = await usuario('sole-prov', { profile: 'produccion' });
  const lucas = await usuario('lucas-prov', { perfiles: ['logistica'] });
  for (const u of [sole, lucas]) {
    const h = { 'x-dev-user': u.email };
    assert.deepEqual(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['cliente'] }], h)), [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`], u.name);
    assert.deepEqual(nombres(await buscar([], h)), [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`], u.name);
    // El menú le muestra Empresas.
    const menu = (await call('GET', '/menu', undefined, h)).data;
    assert.ok(JSON.stringify(menu).includes('"companies"'), `${u.name} ve Empresas en el menú`);
    assert.equal((await call('POST', '/import/company', { rows: [] }, h)).status, 403, 'no importa empresas');
  }
  // Una vendedora sigue viendo sus clientes como siempre (no cambia nada para el lado comercial).
  const vera = await usuario('vera-prov', { profile: 'comercial' });
  const deVera = (await call('POST', '/records/company', { props: { name: `Cliente Vera ${RUN}`, owner_id: vera.id } }, { 'x-dev-user': vera.email })).data;
  assert.ok(deVera.id);
  assert.ok(nombres(await buscar([{ prop: '__relacion', op: 'in', values: ['cliente'] }], { 'x-dev-user': vera.email })).includes(`Cliente Vera ${RUN}`));

  // Conector: lo mismo para Producción.
  const r = await mcpDe(await tokenDe(sole))('search_records', { object_type: 'company', query: RUN, limit: 50 });
  assert.ok(!r.isError, r.content?.[0]?.text);
  // Trae todas con quién las tiene (empresas-de-quien.test.mjs); enteras, solo proveedores e impresores.
  const lista = JSON.parse(r.content[0].text).results.filter((x) => !x.solo_resumen).map((x) => x.name).sort();
  assert.deepEqual(lista, [`Cliente Imprime ${RUN}`, `Proveedor Puro ${RUN}`]);
});

test('proveedores e impresores: el nuevo de Producción reusa el cliente con ese nombre y lo deja cliente', async (t) => {
  const cfgAntes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });
  const cliente = (await call('POST', '/records/company', { props: { name: `Imprenta Clara ${RUN} S.A.` } })).data;
  const r = await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: `IMPRENTA CLARA ${RUN}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.opcion.company_id, cliente.id, 'atado al cliente que ya estaba, sin crear otra empresa');
  const d = (await call('GET', `/records/company/${cliente.id}`)).data;
  const despues = d.record ?? d;
  assert.equal(despues.props.tipo_de_relacion, 'cliente;impresor', 'sigue siendo cliente y además impresor');
  const iguales = (await call('POST', '/records/company/search', { q: `Imprenta Clara ${RUN}`, limit: 10 })).data;
  assert.equal(iguales.total, 1);
});
