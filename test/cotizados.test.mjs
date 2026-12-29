// Productos cotizados en el negocio y cuáles se vendieron (cotizadosCalc.ts y cotizados.ts). Datos inventados.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { cruzar, productosCotizados } from '../src/worker/cotizadosCalc.ts';
import { enLaBase } from './enLaBase.mjs';

const pal = (s) => new Set(s.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Z]+/).filter((w) => w.length > 3 && !['NEGRO', 'NEGRA', 'AZUL', 'GRIS'].includes(w)));
const p = (nombre, sku = null, ...cant) => ({ sku, nombre, opciones: (cant.length ? cant : [10]).map((cantidad) => ({ cantidad })) });
const c = (id, ...productos) => ({ id, numero: `N${id}`, productos });
const sit = (renglones, extra = {}) => ({ pedidos: 1, sinLeer: 0, perdido: false, renglones, resultados: new Map(), ...extra });
const estados = (r) => Object.fromEntries(r.productos.map((x) => [x.nombre, x.estado]));

test('cada producto una vez: cantidades juntas, por SKU, por nombre sin SKU o genérico, y los talles de una prenda', () => {
  const r = productosCotizados([
    c(1, p('Botella térmica', 'BOT1', 100, 30), p('Bolso a medida', 'PICPS_GE_6000'), p('Cuaderno A5')),
    c(2, p('Botella termica 2026', 'bot1', 200), p('Paraguas a medida', 'PICPS_GE_6000'), p('CUADERNO  A5', null, 50)),
    c(3, p('Remera Soul Negro S - Algodon', 'ZZ_ST_RM_SOUL_NE_S'), p('Remera Soul Negro M - Algodon', 'ZZ_ST_RM_SOUL_NE_M')),
  ]);
  assert.equal(r.length, 5);
  assert.deepEqual(r[0].cantidades, [30, 100, 200]);
  assert.deepEqual(r[0].cotizaciones.map((x) => x.id), [1, 2]);
  assert.deepEqual(r[2].cantidades, [10, 50]);
  assert.doesNotMatch(r[4].nombre, / [SM] /);
});

test('con el pedido: vendido, no vendido, para confirmar y lo que no se había cotizado', () => {
  const cots = [c(1, p('Botella térmica', 'BOT1'), p('Mochila urbana', 'MOC1'), p('Mochila urbana negra', 'MOC2'), p('Bolso de trabajo reforzado'), p('Taza', 'TAZ1'), p('Remera Soul Negro S', 'ZZ_ST_RM_SOUL_NE_S'))];
  const reng = [{ sku: 'bot1 ', nombre: 'Otro nombre' }, { sku: 'MOC1', nombre: 'Mochila urbana' }, { sku: 'PICPS_GE_1', nombre: 'bolso trabajo' }, { sku: 'LLA1', nombre: 'Llavero' }, { sku: 'ZZ_ST_RM_SOUL_NE_XL', nombre: 'Remera Soul Negro XL', talle: 'XL' }];
  const r = cruzar(cots, sit(reng), pal);
  // La otra mochila no queda en duda: la del pedido ya es de la que tiene su mismo SKU.
  assert.deepEqual(estados(r), { 'Botella térmica': 'ganado', 'Mochila urbana': 'ganado', 'Mochila urbana negra': 'perdido', 'Bolso de trabajo reforzado': 'dudoso', Taza: 'perdido', 'Remera Soul Negro S': 'ganado' });
  assert.deepEqual(r.productos[3].parecidos, ['bolso trabajo']);
  assert.deepEqual(r.sin_cotizar, ['bolso trabajo', 'Llavero']);
  const clave = r.productos[3].clave;
  const si = cruzar(cots, sit(reng, { resultados: new Map([[clave, 'ganado']]) }), pal);
  assert.equal(si.productos[3].estado, 'ganado');
  assert.deepEqual(si.sin_cotizar, ['Llavero']);
  // El mismo producto en otro color: se pregunta. Con un nombre distinto y su propio SKU, no.
  assert.deepEqual(estados(cruzar([c(1, p('Gorra trucker negra', 'GOR1'), p('Gorra lisa', 'GOR9'))], sit([{ sku: 'GOR2', nombre: 'Gorra trucker azul' }]), pal)), { 'Gorra trucker negra': 'dudoso', 'Gorra lisa': 'perdido' });
  // El pedido manda sobre lo que se había contestado.
  assert.equal(cruzar(cots, sit(reng, { resultados: new Map([['s:BOT1', 'perdido']]) }), pal).productos[0].estado, 'ganado');
});

test('sin pedido, negocio perdido y pedido que todavía no trajo sus productos', () => {
  const cots = [c(1, p('Botella', 'BOT1'), p('Taza', 'TAZ1'))];
  const uno = (s) => cruzar(cots, s, pal).productos.map((x) => x.estado);
  assert.deepEqual(uno(sit([], { pedidos: 0 })), ['cotizado', 'cotizado']);
  assert.deepEqual(uno(sit([], { pedidos: 0, perdido: true })), ['perdido', 'perdido']);
  assert.deepEqual(uno(sit([{ sku: 'BOT1', nombre: 'Botella' }], { pedidos: 2, sinLeer: 1 })), ['ganado', 'esperando']);
});

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const U = RUN.toUpperCase();
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t && (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(t) : t };
};
const api = (method, path, body, user) => call(method, `/api${path}`, body, user ? { 'x-dev-user': user } : {});
const st = {};
const manda = async (id, negocio, productos, extra = {}) => {
  const r = await call('POST', '/hooks/stp/cotizaciones', { id: `${RUN}-${id}`, numero: id, comercial: st.ana, negocio, cliente: 'Café del Puerto', link: 'https://formas.shop/app/order-cotization/detail/1', moneda: 'ARS',
    productos: productos.map(([nombre, sku, ...cant]) => ({ nombre, sku, opciones: cant.map((cantidad) => ({ cantidad, precio_unitario: 100 })) })), ...extra }, { authorization: `Bearer ${st.clave}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
};
const ver = async (id, user) => (await api('GET', `/cotizaciones/productos?negocio=${id}`, undefined, user));
const corto = (d) => Object.fromEntries(d.productos.map((x) => [x.nombre, x.estado]));
const negocio = async (n) => (await api('POST', '/records/deal', { props: { dealname: `${n} ${RUN}` } }, st.ana)).data.id;
const pedido = async (n, deal, renglones) => {
  const r = await api('POST', '/records/order', { props: { hs_order_name: `${n} ${RUN}` }, associations: [deal] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  if (renglones.length) enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${renglones.map(([code, name], i) => `(${r.data.id}, ${i}, '${code}', '${name}', 10)`).join(', ')}`);
  return r.data.id;
};

before(async () => {
  for (const [k, profile] of [['ana', 'comercial'], ['bea', 'comercial'], ['pro', 'produccion']]) {
    st[k] = `${k}.cz.${RUN}@formas.ar`;
    const r = await api('POST', '/users', { email: st[k], name: `${k} ${RUN}`, profile, role: 'member' });
    assert.ok(r.data.id, JSON.stringify(r.data));
  }
  st.clave = (await api('POST', '/stp/claves', { nombre: `Cotizados ${RUN}` })).data.clave;
});

test('la versión nueva reemplaza sus productos, varias cotizaciones se suman y una anulada no cuenta', async () => {
  const d = await negocio('Versiones');
  await manda('1', d, [['Botella', `BOT${U}`, 50, 100], ['Taza', null, 30]]);
  await manda('2', d, [['Botella', `BOT${U}`, 200], ['Gorra', null, 20]]);
  let r = await ver(d, st.ana);
  assert.deepEqual(Object.keys(corto(r.data)).sort(), ['Botella', 'Gorra', 'Taza']);
  assert.deepEqual(r.data.productos.find((x) => x.nombre === 'Botella').cantidades, [50, 100, 200]);
  await manda('1', d, [['Mochila', null, 30]]);
  assert.deepEqual(Object.keys(corto((await ver(d, st.ana)).data)).sort(), ['Botella', 'Gorra', 'Mochila']);
  await manda('2', d, [['Botella', `BOT${U}`, 200], ['Gorra', null, 20]], { estado: 'anulada' });
  assert.deepEqual(corto((await ver(d, st.ana)).data), { Mochila: 'cotizado' });
  // Las fotos salen por SKU y el tablero trae los mismos productos.
  enLaBase(`INSERT INTO stp_imagenes (pedido, sku, image_url) VALUES ('', 'FOT${U}', 'https://img.ejemplo/x.jpg')`);
  await manda('1', d, [['Mochila', `fot${U}`, 30]]);
  r = await ver(d, st.ana);
  assert.equal(r.data.productos[0].foto, 'https://img.ejemplo/x.jpg');
  const pipe = (await api('GET', `/records/deal/${d}`)).data.record.props.pipeline;
  const tarjeta = (await api('GET', `/board?pipeline=${pipe}&per_page=200&per_stage=200`, undefined, st.ana)).data.columns.flatMap((x) => x.deals).find((x) => x.id === d);
  assert.deepEqual(tarjeta.cotizados, r.data.productos);
});

test('con pedidos: se cruzan todos los vivos, la comercial confirma lo dudoso y solo ella', async () => {
  const d = await negocio('Pedido');
  await manda('3', d, [['Botella térmica', `BOT${U}`, 50], ['Bolso reforzado', null, 30], ['Paraguas largo', `PAR${U}`, 10], ['Lapicera', `LAP${U}`, 10]]);
  const clave = async (n) => (await ver(d, st.ana)).data.productos.find((x) => x.nombre === n).clave;
  const dice = (n, resultado, user = st.ana) => clave(n).then((k) => api('PUT', '/cotizaciones/productos', { negocio: d, clave: k, resultado }, user));
  assert.equal((await dice('Lapicera', 'ganado')).status, 400, 'sin pedido todavía no se sabe');
  const vacio = await pedido('Sin productos', d, []);
  assert.deepEqual([...new Set(Object.values(corto((await ver(d, st.ana)).data)))], ['esperando']);
  await pedido('Primera entrega', d, [[`BOT${U}`, 'Botella']]);
  enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${vacio}, 0, 'PICPS_GE_${U}', 'Bolso de trabajo', 5), (${vacio}, 1, 'LLA${U}', 'Llavero', 5), (${vacio}, 2, 'ENV${U}', 'Envio', 1);
    INSERT OR REPLACE INTO line_item_tipos (record_id, code, tipo, user_id, updated_at) VALUES (${vacio}, 'ENV${U}', 'servicio', 1, '2026-12-01')`);
  let r = (await ver(d, st.ana)).data;
  assert.deepEqual(corto(r), { 'Botella térmica': 'ganado', 'Bolso reforzado': 'dudoso', 'Paraguas largo': 'perdido', Lapicera: 'perdido' });
  assert.deepEqual(r.sin_cotizar, ['Bolso de trabajo', 'Llavero'], 'el envío es un servicio: no figura');
  for (const [user, status] of [[st.bea, 404], [st.pro, 403]]) assert.equal((await dice('Bolso reforzado', 'ganado', user)).status, status);
  assert.equal((await ver(d, st.pro)).status, 403);
  assert.equal((await dice('Bolso reforzado', 'quizás')).status, 400);
  assert.equal((await dice('Botella térmica', 'perdido')).status, 400, 'está en el pedido');
  r = (await dice('Bolso reforzado', 'ganado')).data;
  assert.equal(corto(r)['Bolso reforzado'], 'ganado');
  assert.deepEqual(r.sin_cotizar, ['Llavero']);
  assert.equal(corto((await dice('Bolso reforzado', null)).data)['Bolso reforzado'], 'dudoso');
  // Uno de beneficios al personal tampoco es una venta del negocio, y sigue en el Hub como estaba.
  enLaBase(`UPDATE records SET props = json_set(props, '$.tipo_de_pedido', 'BENEFICIOS AL PERSONAL') WHERE id = ${vacio}`);
  r = (await ver(d, st.ana)).data;
  assert.deepEqual([r.pedidos, r.sin_cotizar, corto(r)['Bolso reforzado']], [1, [], 'perdido']);
  assert.equal((await api('GET', `/records/order/${vacio}`)).status, 200);
  enLaBase(`UPDATE records SET props = json_remove(props, '$.tipo_de_pedido') WHERE id = ${vacio}`);
  // Un pedido anulado no cuenta.
  enLaBase(`UPDATE records SET stage_id = '3c85a297-e9ce-400b-b42e-9f16853d69d6' WHERE id = ${vacio}`);
  assert.deepEqual((await ver(d, st.ana)).data.sin_cotizar, []);
});

test('negocio perdido: ninguno se vendió. Por el conector se ve y se confirma igual', async () => {
  const d = await negocio('Perdido');
  await manda('4', d, [['Botella', `BOT${U}`, 50]]);
  enLaBase(`UPDATE records SET stage_id = (SELECT id FROM stages WHERE is_closed = 1 AND is_won = 0 AND pipeline_id = records.pipeline_id LIMIT 1) WHERE id = ${d}`);
  assert.deepEqual(corto((await ver(d, st.ana)).data), { Botella: 'perdido' });
  const yo = (await api('GET', '/users')).data;
  const id = (yo.users ?? yo).find((x) => x.email === st.ana).id;
  const { token } = (await api('POST', '/tokens', { name: `mcp ${RUN}`, source: 'mcp', user_id: id })).data;
  const mcp = async (name, args) => (await call('POST', `/mcp/${token}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).data.result;
  const v = JSON.parse((await mcp('negocio_productos_cotizados', { negocio_id: d })).content[0].text);
  assert.equal(v.productos[0].estado, 'perdido');
  assert.ok((await mcp('negocio_producto_vendido', { negocio_id: d, clave: v.productos[0].clave, resultado: 'ganado' })).isError, 'sin pedido no se puede');
  await pedido('Conector', d, [[`OTR${U}`, 'Otra cosa']]);
  const s = JSON.parse((await mcp('negocio_producto_vendido', { negocio_id: d, clave: v.productos[0].clave, resultado: 'ganado' })).content[0].text);
  assert.equal(s.productos[0].estado, 'ganado');
});
