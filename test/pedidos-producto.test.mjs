// Buscar pedidos por lo que llevan (idea de Lara en el Buzón, 23/12/2026; src/worker/pedidosProducto.ts): por nombre, SKU o la
// descripción de un genérico, sin tildes, con filtros, totales y permisos, en la API de la pantalla y en el conector.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase as sql } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const qs = (o) => `?${new URLSearchParams(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))}`;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const herramienta = async (u) => {
  const tok = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  return async (name, args) => {
    const r = (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
};
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
const ENTREGADO = '1237498998';

test('buscar pedidos por producto: nombre, SKU, descripción, filtros, totales, permisos y conector', async () => {
  const vera = await usuario('vera-prod', { profile: 'comercial' });
  const lu = await usuario('lu-prod', { profile: 'logistica' });
  const M = `Zafiro${RUN}`;   // una palabra que no tiene ningún otro pedido de la base de prueba
  const pedido = async (nombre, props, lineas) => {
    const r = await call('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, hs_pipeline_stage: CONFIRMADO, ...props } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    for (const [i, l] of lineas.entries()) {
      sql(`INSERT OR IGNORE INTO products (code, name, tipo, checked_at) VALUES ('${l.code}', '${l.ficha}', '${l.tipo ?? 'producto'}', '2999-01-01');
        INSERT INTO line_items (record_id, position, code, description, quantity) VALUES (${r.data.id}, ${i}, '${l.code}', ${l.desc ? `'${l.desc}'` : 'NULL'}, 10)`);
    }
    return r.data.id;
  };
  const mochila = { code: `MOC${RUN}`.toUpperCase(), ficha: `MOCHILA ÚNICA ${M} NEGRA` };
  const deVera = await pedido('Cliente Uno', { owner_id: vera.id, hs_total_price: 1000 }, [mochila, { code: `TAZ${RUN}`.toUpperCase(), ficha: `Taza ${RUN}` }]);
  const ajeno = await pedido('Cliente Dos', { hs_total_price: 500, hs_pipeline_stage: ENTREGADO }, [mochila]);
  const generico = await pedido('Cliente Tres', { hs_total_price: 20 }, [{ code: `PICPS_GE_${RUN}`.toUpperCase(), ficha: `PRODUCCION SIMPLE HOGAR GENERICO`, desc: `señalador acrílico ${M}` }]);
  const envio = await pedido('Cliente Cuatro', {}, [{ code: `SRV${RUN}`.toUpperCase(), ficha: `Envío ${M}`, tipo: 'servicio' }]);

  const buscar = async (q, extra = {}, h) => {
    const r = await call('GET', `/records/order${qs({ q, por_producto: '1', limit: '10', ...extra })}`, undefined, h);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const ids = (d) => d.results.map((r) => r.id).sort((a, b) => a - b);

  // Por nombre: mayúsculas, tildes, plural, palabras salteadas y en otro orden. Un servicio no cuenta.
  for (const q of [`mochila unica ${M}`, `MOCHILAS ${M}`, `negra ${M} mochila`, `mochíla única ${M}`]) assert.deepEqual(ids(await buscar(q)), [deVera, ajeno], q);
  assert.deepEqual(ids(await buscar(M)), [deVera, ajeno, generico], `sin el envío (${envio})`);
  assert.deepEqual(ids(await buscar(`mochila blanca ${M}`)), [], 'tienen que estar todas las palabras');
  assert.deepEqual(ids(await buscar(`taza ${M}`)), [], 'y en el mismo producto');
  // Por SKU, y dice que fue por el SKU. Por la descripción de un genérico, con su nombre de verdad.
  const porSku = await buscar(mochila.code.toLowerCase());
  assert.deepEqual(ids(porSku), [deVera, ajeno]);
  assert.deepEqual(porSku.results[0].coincide.productos, [{ nombre: mochila.ficha, detalle: mochila.code }]);
  const gen = await buscar(`senalador acrilico ${M}`);
  assert.deepEqual(ids(gen), [generico]);
  assert.deepEqual(gen.results[0].coincide.productos, [{ nombre: `señalador acrílico ${M}`, detalle: null }]);
  // El cliente y el nombre del pedido siguen andando, sin marcar ningún producto.
  const porNombre = await buscar(`Cliente Uno ${RUN}`);
  assert.deepEqual(ids(porNombre), [deVera]);
  assert.equal(porNombre.results[0].coincide, undefined);
  // Un texto larguísimo o con signos no rompe.
  for (const q of ['mochilas térmicas reforzadas personalizadas para excursiones interminables '.repeat(4), '100%_x', `o'brien`, '"']) await buscar(q);

  // El nombre que le puso Producción a un artículo también vale; uno anulado, no.
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, estado) VALUES ('p-${RUN}', 'p-${RUN}', 1, ${envio}, 'PDV', 'pdv'),
    ('a-${RUN}', 'p-${RUN}', 0, NULL, 'Botellón Rubí${RUN}', 'pdv'), ('b-${RUN}', 'p-${RUN}', 0, NULL, 'Gorra Topacio${RUN}', 'anulado')`);
  assert.deepEqual(ids(await buscar(`botellon rubi${RUN}`)), [envio]);
  assert.deepEqual(ids(await buscar(`topacio${RUN}`)), []);

  // Con filtros, seleccionar todos, exportar y el tablero con sus totales: lo mismo que la lista.
  const etapa = { groups: [[{ prop: 'hs_pipeline_stage', op: 'eq', value: CONFIRMADO }]] };
  assert.deepEqual(ids(await buscar(M, etapa)), [deVera, generico]);
  assert.deepEqual((await call('GET', `/records/order/ids${qs({ q: M, por_producto: '1' })}`)).data.ids.sort((a, b) => a - b), [deVera, ajeno, generico]);
  const csv = (await call('GET', `/export/order${qs({ q: M, por_producto: '1', columns: 'hs_order_name' })}`)).data;
  assert.equal(csv.trim().split('\n').length, 4, csv);
  const tab = (await call('GET', `/board-prop/order${qs({ prop: 'hs_pipeline_stage', q: M, por_producto: '1' })}`)).data;
  assert.equal(tab.activos, 2);
  assert.equal(tab.activos_monto, 1020);
  const col = (v) => tab.columns.find((c) => c.value === v);
  assert.equal(col(CONFIRMADO).amount, 1020);
  assert.deepEqual(col(ENTREGADO).records.map((r) => [r.id, r.coincide.productos[0].nombre]), [[ajeno, mochila.ficha]]);

  // Sin pedirlo (la lupa de arriba, elegir un pedido) no se busca por producto: ahí ganan el número y el nombre.
  assert.deepEqual((await call('GET', `/records/order${qs({ q: M })}`)).data.results, []);
  assert.deepEqual((await call('GET', `/search${qs({ q: M })}`)).data.order, []);

  // Cada perfil, lo suyo; en el conector, igual.
  assert.deepEqual(ids(await buscar(M, {}, { 'x-dev-user': vera.email })), [deVera]);
  const claudeVera = await (await herramienta(vera))('search_records', { object_type: 'order', query: `mochila ${M}` });
  assert.equal(claudeVera.total, 1);
  assert.deepEqual(claudeVera.results.map((r) => [r.id, r.productos_que_coinciden]), [[deVera, [{ nombre: mochila.ficha, detalle: null }]]]);
  const claudeAdmin = await (await herramienta((await call('GET', '/me')).data))('search_records', { object_type: 'order', query: M, filters: etapa.groups[0] });
  assert.deepEqual(ids(claudeAdmin), [deVera, generico]);
  assert.equal((await call('GET', `/records/order${qs({ q: M, por_producto: '1', limit: '50' })}`, undefined, { 'x-dev-user': lu.email })).status, 403, 'Logística sigue sin la lista');
});
