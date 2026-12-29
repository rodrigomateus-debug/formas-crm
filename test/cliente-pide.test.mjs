// Lo que pide cada cliente en el rótulo (pedido de Rodrigo del 29/12/2026; docs/CLIENTE-PIDE.md): su orden de compra, sus códigos y su
// etiqueta; frenar con salida si falta, y recordar lo que se completó. Datos inventados (el repositorio es público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), FOTOS = process.env.CAPTURAS;
const { outputFiles } = await build({ stdin: { contents: "export * from './web/src/rotuloPide'; export * from './web/src/rotulo';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm' });
const R = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);

// Finnegans simulado (puerto 8797, .dev.vars.example): cada pedido, con el campo de la orden de compra que se le ponga.
const enFinnegans = {};
let consultas = 0, lee = {}, cuenta = 100;
const pedidosIa = [];
const fin = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/fin/oauth/token') return res.end('"token-de-prueba"');
  res.setHeader('content-type', 'application/json');
  // Claude simulado (mismo puerto): contesta lo que la prueba deje en `lee` y guarda lo que le mandaron.
  if (p.endsWith('/v1/messages/count_tokens')) { req.resume(); return res.end(JSON.stringify({ input_tokens: cuenta })); }
  if (p.endsWith('/v1/messages')) {
    let cuerpo = ''; req.on('data', (x) => { cuerpo += x; });
    return void req.on('end', () => { pedidosIa.push(JSON.parse(cuerpo)); res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-de-prueba', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(lee) }] })); });
  }
  const n = p.match(/^\/fin\/pedidoVenta\/PEDVTAFP - 0*(\d+)$/)?.[1];
  if (n) consultas++;
  if (n && enFinnegans[n]) return res.end(JSON.stringify({ Cliente: 'C-PIDE', ...enFinnegans[n] }));
  res.statusCode = 404; res.end('{}');
});
test.before(() => new Promise((r) => fin.listen(8797, r)));
test.after(() => { fin.close(); return navegador?.close(); });

const llamar = async (method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = t; try { data = JSON.parse(t); } catch { /* es una hoja */ }
  return { status: res.status, data };
};
const api = async (...a) => { const r = await llamar(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
// Una herramienta del conector, con la sesión de desarrollo; null si no la hay.
const conector = async (name, args) => {
  const r = await fetch(`${CRM}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(process.env.MCP_HEADERS ? JSON.parse(process.env.MCP_HEADERS) : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  if (r.status === 401) return null;
  const t = await r.text(), j = JSON.parse(t.startsWith('{') ? t : t.split('\n').find((x) => x.startsWith('data:')).slice(5));
  return JSON.parse(j.result.content[0].text);
};
const base = 6000000 + (Date.now() % 900000);
const dep = await api('POST', '/users', { name: `Mesa pide ${RUN}`, role: 'member', perfiles: ['deposito'] });
const vende = await api('POST', '/users', { email: `vende.pide.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' });
const D = { 'x-dev-user': dep.email }, V = { 'x-dev-user': vende.email };
async function pdv(i, productos, cliente, { empresa, unidad = 'CORPORATE', dir = 'Calle Inventada 980, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina' } = {}) {
  const n = String(base + i), t = `pid${RUN}${i}`;
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · ${cliente}` } });
  if (empresa) await api('POST', '/associations', { from_id: id, to_id: empresa });
  enLaBase(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${n}') WHERE id = ${id};`
    + `INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado) VALUES ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', '${cliente}', '${unidad}', 'en produccion');`
    + productos.map(([nombre, cantidad], j) => `INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado) VALUES ('${t}x${j}', ${id}, '${t}', 0, '${nombre}', ${cantidad}, 'en produccion');`).join('')
    + `INSERT INTO entrega_direcciones (record_id, position, direccion, nombre, contacto, precisa) VALUES (${id}, 0, '${dir}', 'Depósito Norte', 'Recepción · 11 5555-0100', 1);`);
  return { n, id };
}
const pedir = async (n) => api('GET', `/deposito/rotulador/pdv?pdv=${n}`, undefined, D);
const hoja = (n, q = '') => llamar('GET', `/deposito/rotulador/hoja?pdv=${n}&entregas=${encodeURIComponent('[{"de":0,"bultos":2}]')}${q}`, undefined, D);

test('reglas: qué falta, el lugar, el número y lo pegado', () => {
  assert.equal(R.claveLugar('Oficinas, Av. Inventada 1170 nave 3'), R.claveLugar('avenida inventada 1170'));
  assert.notEqual(R.claveLugar('Inventada 1170'), R.claveLugar('Inventada 1171'));
  for (const [v, n] of [['4500012345', '4500012345'], ['OC 4500012345', '4500012345'], ['Adjunta', null], ['En proceso', null], ['', null], [null, null], ['4500012345 / 4500012399', '4500012345 / 4500012399'], ['ENV-0012345 del 12/11/2026', 'ENV-0012345'], ['OC-88123', '88123']]) assert.equal(R.numeroOc(v), n, String(v));
  assert.equal(R.ocDeFinnegans({ Cliente: 'X', USR_NumOC: '4500012345' }), '4500012345');
  assert.equal(R.ocDeFinnegans({ USRNUMOC: 'Adjunta' }), null);
  assert.equal(R.ocDeFinnegans({ Numero: '123456' }), null, 'no se toma cualquier número');

  const pide = [{ id: 1, tipo: 'rotulo_oc', lugar: null }, { id: 2, tipo: 'rotulo_codigo', lugar: 'inventada 1170' }, { id: 3, tipo: 'rotulo_oc', lugar: 'inventada 1170' }];
  assert.deepEqual(R.vigentes(pide, 'Inventada 1170, piso 2').map((p) => p.id), [1, 2], 'sin repetir');
  assert.deepEqual(R.vigentes(pide, 'Otra 5').map((p) => p.id), [1]);
  const ps = [{ nombre: 'Taza', codigo: '1' }, { nombre: 'Gorra', codigo: ' ' }];
  assert.deepEqual(R.faltantesPide(pide.slice(0, 2), { oc: ' ', productos: ps, etiqueta: false }), ['Falta la orden de compra.', 'Falta el código del cliente de Gorra.']);

  const conTabs = R.leerPegado('Código\tDescripción\tCantidad\n10000123\tMAZO NAIPES VERANO 27\t5.000\n10000124\tTAZA BLANCA VERANO\t1200\n\nSaludos');
  assert.deepEqual(conTabs, [{ codigo: '10000123', nombre: 'MAZO NAIPES VERANO 27', cantidad: 5000 }, { codigo: '10000124', nombre: 'TAZA BLANCA VERANO', cantidad: 1200 }]);
  assert.deepEqual(R.leerPegado('MAT-AR-0000123 GORRO PILUSO 600'), [{ codigo: 'MAT-AR-0000123', nombre: 'GORRO PILUSO', cantidad: 600 }]);
  assert.deepEqual(R.leerPegado('Hola, te paso los códigos'), []);
  const prods = [{ id: 'm', nombre: 'Mazo de cartas', cantidad: 5000 }, { id: 't', nombre: 'Taza cerámica blanca', cantidad: 1200 }, { id: 'b', nombre: 'Bolsa', cantidad: 800 }];
  assert.deepEqual(R.emparejar(prods, conTabs), { m: 0, t: 1, b: null });
  assert.deepEqual(R.emparejar([{ id: 'a', nombre: 'Gorra', cantidad: 10 }, { id: 'b', nombre: 'Taza', cantidad: 10 }], [{ codigo: '1234', nombre: 'X', cantidad: 10 }]), { a: null, b: null }, 'si empatan no se adivina');
});

test('el rótulo lleva el código y el nombre del cliente, la orden de compra y siempre el PDV', () => {
  const d = { destinatario: 'X', contacto: '', calle: 'Y 1', localidad: '', expreso: '', pdv: '32101', unidad: 'Corporate', fragil: true, oc: '4500012345' };
  const p = [{ id: 'a', nombre: 'Mazo de cartas', cantidad: 500, codigo: '10000123', en_cliente: 'MAZO <VERANO>' }];
  const h = R.htmlRotulos(d, R.armarBultos(p, [{ cantidad: 2, productos: ['a'], por_caja: 300 }], 2), '100x100');
  const hojas = h.split('<section').slice(1);
  assert.match(hojas[0], /Cód\. 10000123.*<b>300<\/b> MAZO &#60;VERANO&#62;.*Formas: Mazo de cartas/s);
  assert.match(hojas[1], /<b>200<\/b>/, 'el bulto parcial dice lo suyo');
  assert.match(h, /Orden de compra<\/span><b data-ajuste="1">4500012345/); assert.match(h, /PDV<\/span><b>32101/); assert.match(h, /Frágil/);
  assert.ok(!/Orden de compra/.test(R.htmlRotulos({ ...d, oc: '' }, R.armarBultos(p, [], 1), '100x100')), 'sin orden de compra no queda el renglón vacío');
});

test('la orden de compra: la de Finnegans se pregunta una vez, y lo escrito a mano le gana', async () => {
  const a = await pdv(1, [['Taza inventada', 100]], `Cliente OC ${RUN}`);
  enFinnegans[a.n] = { USR_NUMOC: 'OC 4500012345' };
  assert.deepEqual((await pedir(a.n)).del_cliente.oc, { numero: '4500012345', origen: 'finnegans' });
  const antes = consultas;
  await pedir(a.n);
  assert.equal(consultas, antes, 'no vuelve a preguntar');
  await api('POST', '/deposito/rotulos/cliente', { record_id: a.id, oc: '777001' }, D);
  assert.deepEqual((await pedir(a.n)).del_cliente.oc, { numero: '777001', origen: 'mano' });
  assert.match((await hoja(a.n)).data, /777001/);

  const b = await pdv(2, [['Taza inventada', 100]], `Cliente OC ${RUN}`);
  enFinnegans[b.n] = { USR_NUMOC: 'Adjunta' };
  assert.equal((await pedir(b.n)).del_cliente.oc.numero, null);
  // Al Shop no se le pregunta: no lleva.
  const s = await pdv(3, [['Taza inventada', 100]], `Cliente OC ${RUN}`, { unidad: 'FORMAS SHOP' }), van = consultas;
  await pedir(s.n);
  assert.equal(consultas, van);
  // Lo que se pide en un lugar no hace preguntar por los pedidos que van a otro, y desde el conector se ve que ahí no rige.
  const calle = `Calle Lugar ${base % 9000 + 100}`, alla = { dir: `${calle}, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina` };
  await api('POST', '/deposito/rotulos/pide', { record_id: s.id, tipo: 'rotulo_oc', alcance: 'lugar', lugar: calle });
  const otro = await pdv(4, [['Taza inventada', 100]], `Cliente Shop ${RUN}`, { unidad: 'FORMAS SHOP' }), aca = await pdv(5, [['Taza inventada', 100]], `Cliente Shop ${RUN}`, { unidad: 'FORMAS SHOP', ...alla });
  const regla = (await pedir(otro.n)).del_cliente.pide.find((x) => x.lugar_texto === calle);
  assert.equal(consultas, van, 'va a otro lado: no se pregunta');
  enFinnegans[aca.n] = { USR_NUMOC: '4500054321' };
  assert.equal((await pedir(aca.n)).del_cliente.oc.numero, '4500054321', 'va ahí: se pregunta');
  for (const [x, vale] of [[otro, false], [aca, true]]) {
    const r = await conector('deposito_rotulador', { pdv: String(x.n) });
    if (r) assert.equal(r.del_cliente.pide.find((y) => y.id === regla.id).vale_aca, vale);
  }
  const m = await conector('deposito_rotulo_cliente', { pedido_id: otro.id, calle });
  if (m) assert.equal(m.pide.find((y) => y.id === regla.id).vale_aca, true);
  await api('DELETE', `/deposito/rotulos/pide/${regla.id}`);
});

test('lo que pide el cliente frena la hoja, con salida, y sus códigos quedan para el próximo pedido', async () => {
  const cliente = `Bebidas Inventadas ${RUN} SA`;
  const emp = (await api('POST', '/records/company', { props: { name: cliente } })).id;
  const a = await pdv(10, [['Mazo inventado', 500], ['Bolsa inventada', 80]], cliente, { empresa: emp });
  assert.equal((await hoja(a.n)).status, 200, 'sin nada anotado no frena');
  await api('POST', '/deposito/rotulos/pide', { record_id: a.id, tipo: 'rotulo_codigo', detalle: 'por un mail' }, D);
  assert.equal((await llamar('POST', '/deposito/rotulos/pide', { record_id: a.id, tipo: 'rotulo_codigo' }, D)).status, 409);
  const r = await hoja(a.n);
  assert.equal(r.status, 400); assert.match(r.data.error, /Faltan 2 códigos/);

  assert.equal((await llamar('POST', '/deposito/rotulos/cliente', { record_id: a.id, igual: { motivo: '' } }, D)).status, 400, 'hay que decir por qué');
  await api('POST', '/deposito/rotulos/cliente', { record_id: a.id, codigos: [{ producto: 'Mazo inventado', codigo: '10000123', nombre: 'MAZO VERANO' }] }, D);
  assert.match((await hoja(a.n)).data.error, /código del cliente de Bolsa inventada/);
  await api('POST', '/deposito/rotulos/cliente', { record_id: a.id, igual: { falta: 'x', motivo: 'El cliente avisó que no hace falta' } }, D);
  assert.equal((await hoja(a.n)).status, 200);

  // El próximo pedido del mismo cliente ya los trae, avisando que son de otro.
  const b = await pdv(11, [['Mazo inventado', 90]], cliente, { empresa: emp });
  const p = (await pedir(b.n)).entregas[0].productos[0];
  assert.deepEqual([p.codigo, p.en_cliente, typeof p.recordado], ['10000123', 'MAZO VERANO', 'string']);
  assert.match((await hoja(b.n)).data, /10000123/);
  // A otro cliente, no.
  const c = await pdv(12, [['Mazo inventado', 90]], `Otra Inventada ${RUN}`);
  assert.equal((await pedir(c.n)).entregas[0].productos[0].codigo, undefined);

  // Dos con el mismo nombre y códigos distintos: no se recuerda ninguno, antes que poner el de otro. Con el mismo, sí.
  const g = await pdv(13, [['Genérico repetido', 10], ['Genérico repetido', 20]], cliente, { empresa: emp });
  const codigosDe = async () => (await pedir(g.n)).entregas[0].productos.map((x) => x.codigo ?? '');
  await api('POST', '/deposito/rotulos/cliente', { record_id: g.id, codigos: [{ producto: 'Genérico repetido', codigo: 'A-0001' }, { producto: 'Genérico repetido', codigo: 'B-0002' }] }, D);
  assert.ok((await codigosDe()).every((x) => x === ''));
  await api('POST', '/deposito/rotulos/cliente', { record_id: g.id, codigos: [{ producto: 'Genérico repetido', codigo: 'A-0001' }, { producto: 'Genérico repetido', codigo: '' }] }, D);
  assert.ok((await codigosDe()).every((x) => x === 'A-0001'));
  await api('POST', '/deposito/rotulos/cliente', { record_id: g.id, codigos: [{ producto: 'Genérico repetido', codigo: '' }] }, D);

  // La ficha de la empresa.
  const f = await api('GET', `/records/company/${emp}/pide`);
  assert.deepEqual([f.pide.length, f.codigos.length, f.puede], [1, 1, true]);
  await api('POST', `/records/company/${emp}/pide`, { tipo: 'rotulo_etiqueta', lugar: 'Calle Inventada 980, nave 4' });
  assert.match((await hoja(b.n)).data.error, /etiqueta del cliente/);
  assert.equal((await hoja(b.n, '&etiqueta=1')).status, 200);
  await api('DELETE', `/records/company/${emp}/codigos/${f.codigos[0].id}`);
  assert.equal((await pedir(b.n)).entregas[0].productos[0].codigo, undefined);
  await api('DELETE', `/records/company/${emp}/pide/${f.pide[0].id}`);
  assert.equal((await api('GET', `/records/company/${emp}/pide`)).pide.length, 1);
});

test('lo que pide un lugar vale para todos los clientes que van ahí', async () => {
  const dir = `Lugar Inventado ${base}, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina`;
  const a = await pdv(20, [['Taza inventada', 10]], `Marca Uno ${RUN}`, { dir }), b = await pdv(21, [['Taza inventada', 10]], `Marca Dos ${RUN}`, { dir }), c = await pdv(22, [['Taza inventada', 10]], `Marca Dos ${RUN}`);
  const { pide } = await api('POST', '/deposito/rotulos/pide', { record_id: a.id, tipo: 'rotulo_oc', alcance: 'lugar', lugar: `Lugar Inventado ${base}` }, D);
  assert.match((await hoja(b.n)).data.error, /orden de compra/);
  assert.equal((await hoja(c.n)).status, 200, 'a otra dirección, no');
  const id = pide.find((p) => p.lugar_texto === `Lugar Inventado ${base}`).id;
  const otra = await api('POST', '/users', { name: `Otra mesa ${RUN}`, role: 'member', perfiles: ['deposito'] });
  assert.equal((await llamar('DELETE', `/deposito/rotulos/pide/${id}`, undefined, { 'x-dev-user': otra.email })).status, 403, 'el Depósito quita solo lo que anotó');
  await api('DELETE', `/deposito/rotulos/pide/${id}`, undefined, D);
  assert.equal((await hoja(b.n)).status, 200);
});

test('permisos: Ventas no entra por los rótulos, y en la ficha cambia solo sus clientes', async () => {
  const p = await pdv(30, [['Taza inventada', 10]], `Permisos ${RUN}`);
  for (const [m, u, b] of [['GET', `/deposito/rotulos/cliente/${p.id}`], ['POST', '/deposito/rotulos/cliente', { record_id: p.id, oc: '1234' }], ['POST', '/deposito/rotulos/pide', { record_id: p.id, tipo: 'rotulo_oc' }]]) assert.equal((await llamar(m, u, b, V)).status, 403, u);
  assert.equal((await llamar('POST', '/deposito/rotulos/cliente', { record_id: 999999999, oc: '1234' }, D)).status, 404);
  const suya = (await api('POST', '/records/company', { props: { name: `De Vende ${RUN}` }, owner_id: vende.id })).id;
  enLaBase(`UPDATE records SET owner_id = ${vende.id} WHERE id = ${suya}`);
  await api('POST', `/records/company/${suya}/pide`, { tipo: 'rotulo_oc' }, V);
  assert.equal((await llamar('GET', `/records/company/${suya}/pide`, undefined, D)).status, 403, 'el Depósito no abre fichas');
});

test('el conector: mostrar, completar y anotar', async () => {
  const mcp = async (name, args) => { const r = await fetch(`${CRM}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(process.env.MCP_HEADERS ? JSON.parse(process.env.MCP_HEADERS) : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); return { status: r.status, t: await r.text() }; };
  const p = await pdv(40, [['Taza inventada', 10]], `Conector ${RUN}`);
  const r = await mcp('deposito_rotulo_cliente', { pedido_id: p.id, oc: '900123', codigos: [{ producto: 'Taza inventada', codigo: 'T-0001' }], anotar: { tipo: 'rotulo_oc' } });
  if (r.status === 401) return;   // sin sesión de desarrollo para el conector
  assert.match(r.t, /rotulo_oc/);
  const d = await pedir(p.n);
  assert.deepEqual([d.del_cliente.oc.numero, d.entregas[0].productos[0].codigo], ['900123', 'T-0001']);
});

test('la pantalla: se lee, se completa lo que falta en su lugar y frena con salida', { skip: navegador ? false : motivo }, async () => {
  const cliente = FOTOS ? 'Bebidas Inventadas SA' : `Pantalla Inventada ${RUN} SA`;
  const emp = (await api('POST', '/records/company', { props: { name: cliente } })).id;
  const p = await pdv(50, [['Mazo de cartas full color', 5000], ['Taza cerámica blanca', 1200], ['Bolsa de friselina', 800]], cliente, { empresa: emp });
  enFinnegans[p.n] = { USR_NUMOC: '4500012345' };
  for (const tipo of ['rotulo_oc', 'rotulo_codigo']) await api('POST', `/records/company/${emp}/pide`, { tipo, detalle: 'por un mail del cliente' });
  await api('POST', '/deposito/rotulos/cliente', { record_id: p.id, codigos: [{ producto: 'Mazo de cartas full color', codigo: '10000123', nombre: 'MAZO NAIPES VERANO 27' }] }, D);
  for (const [donde, viewport] of [['compu', { width: 1366, height: 768 }], ['tablet', { width: 820, height: 1180 }], ['celular', { width: 390, height: 844 }]]) {
    const ctx = await navegador.newContext({ viewport, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: D });
    const q = await ctx.newPage(); q.setDefaultTimeout(10000);
    const fallas = []; q.on('pageerror', (e) => fallas.push(e.message));
    await q.addInitScript(() => { window.print = () => { (window.top.impreso ??= []).push([...document.querySelectorAll('.rotulo')].map((x) => x.textContent.replace(/\s+/g, ' '))); }; });
    const foto = async (n) => { if (FOTOS) { await q.waitForTimeout(500); await q.screenshot({ path: `${FOTOS}/pide-${donde}-${n}.png`, fullPage: true }); } };
    await q.goto(`${CRM}/rotulador/?pdv=${p.n}`);
    const una = q.getByRole('region', { name: 'Entrega 1' });
    await una.getByText('Calle Inventada 980').waitFor();
    assert.equal(await una.getByLabel('Destinatario').count(), 0, 'los datos de entrega se leen, no se llenan');
    assert.equal(await q.getByLabel('Orden de compra del cliente').inputValue(), '4500012345');
    await una.getByRole('textbox', { name: 'Bultos', exact: true }).fill('17');
    await foto('1-falta');
    assert.equal(await q.getByRole('button', { name: 'Imprimir 17 rótulos' }).isDisabled(), true);
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${donde}: no se sale a lo ancho`);
    // Lo que falta lleva a su campo.
    await q.getByRole('button', { name: donde === 'compu' ? 'Faltan 2 códigos del cliente.' : 'Falta el código del cliente de Bolsa de friselina.' }).click();
    assert.equal(await una.getByLabel(`Código del cliente de ${donde === 'compu' ? 'Taza cerámica blanca' : 'Bolsa de friselina'}`).evaluate((e) => e === document.activeElement), true);
    if (donde === 'compu') {
      await una.getByRole('button', { name: 'Pegar códigos' }).click();
      await q.getByLabel(/Pegá la tabla/).fill('Código\tNombre\tCantidad\n10000124\tTAZA BLANCA VERANO 27\t1200\n10000125\tBOLSA PLAYA VERANO 27\t800');
      await foto('2-pegar');
      await q.getByRole('button', { name: 'Usar en 2 productos' }).click();
      assert.equal(await una.getByLabel('Código del cliente de Bolsa de friselina').inputValue(), '10000125');
      await foto('3-completo');
      await una.getByLabel('Código del cliente de Bolsa de friselina').fill('');
      await q.getByRole('button', { name: /Lo que pide siempre este cliente \(2\)/ }).click();
      await foto('4-lo-que-pide');
    }
    await q.getByRole('button', { name: 'Imprimir igual y decir por qué' }).click();
    await q.getByLabel('Por qué se imprime igual').fill('El cliente los manda mañana');
    await q.getByRole('button', { name: 'Imprimir igual', exact: true }).click();
    await q.waitForFunction(() => window.impreso?.length === 1);
    const [[h]] = await q.evaluate(() => window.impreso);
    assert.match(h, /10000123/); assert.match(h, /4500012345/);
    assert.equal(await q.getByRole('button', { name: 'Imprimir 17 rótulos' }).isDisabled(), false, 'ya se dijo por qué: no se pregunta de nuevo');
    assert.deepEqual(fallas, []);
    await ctx.close();
  }
  // La taza quedó guardada con lo pegado, aunque se imprimió con otra faltando.
  const guardada = (await pedir(p.n)).entregas[0].productos.find((x) => /^Taza/.test(x.nombre));
  assert.equal(guardada.codigo, '10000124');
  // La ficha de la empresa, para un administrador.
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: FOTOS ? 2 : 1 });
  const q = await ctx.newPage(); q.setDefaultTimeout(15000);
  await q.goto(`${CRM}/companies/${emp}`);
  const card = q.locator('.panel', { has: q.getByRole('heading', { name: /Cómo trabaja este cliente/ }) }).last();
  await card.getByText('Orden de compra en el rótulo').waitFor();
  await card.getByRole('button', { name: /Códigos de sus productos \(3\)/ }).click();
  await card.getByText('MAZO NAIPES VERANO 27').waitFor();
  if (FOTOS) await card.screenshot({ path: `${FOTOS}/pide-ficha.png` });
  await ctx.close();
});

const mail = (registro, asunto, cuerpo) => { const x = `mail-${RUN}-${Math.random()}`; enLaBase(`INSERT INTO activities (type, occurred_at, subject, body, direction, external_id) VALUES ('email', '${new Date().toISOString()}', '${asunto}', '${cuerpo}', 'in', '${x}'); INSERT INTO activity_links (activity_id, record_id, object_type) SELECT id, ${registro}, 'company' FROM activities WHERE external_id = '${x}';`); };
const contestar = (p, calle, clave, respuesta, h = D) => llamar('POST', '/deposito/rotulos/pregunta', { record_id: p.id, calle, clave, respuesta }, h);

test('reglas: quién recibe en un lugar y de qué habla una no conformidad', () => {
  assert.equal(R.operadorDe('MARCA UNO (Depósito Norte SA)'), 'depositonortesa');
  assert.ok(R.mismoOperador('operadorsur', 'operadorsurplanta2'));
  assert.ok(!R.mismoOperador('deposito', 'depositonorte'), 'una palabra genérica no dice quién es');
  assert.ok(!R.mismoOperador('sur', 'surtidores'));
});

test('aprende por lugar: pregunta una vez, guarda quién contestó y se puede corregir', async () => {
  const cliente = `Aprende Lugar ${RUN} SA`, emp = (await api('POST', '/records/company', { props: { name: cliente } })).id;
  const A = `Norte Inventada ${base % 9000}`, B = `Sur Inventada ${base % 8000}`;
  await api('POST', `/records/company/${emp}/pide`, { tipo: 'rotulo_etiqueta', lugar: A });
  const p = await pdv(60, [['Taza inventada', 10]], cliente, { empresa: emp, dir: `${B}, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina` });
  const [q] = (await pedir(p.n)).del_cliente.preguntas;
  assert.equal(q.texto, '¿Acá también piden pegar su propia etiqueta?'); assert.match(q.por, new RegExp(A));
  assert.equal((await hoja(p.n)).status, 200, 'preguntar no frena la impresión');
  // «No sé»: a esa persona no se le repite, a otra sí.
  assert.equal((await contestar(p, B, q.clave, 'no_se')).status, 200);
  assert.deepEqual((await pedir(p.n)).del_cliente.preguntas, []);
  const otra = await api('POST', '/users', { name: `Mesa dos ${RUN}`, role: 'member', perfiles: ['deposito'] }), O = { 'x-dev-user': otra.email };
  assert.equal((await api('GET', `/deposito/rotulador/pdv?pdv=${p.n}`, undefined, O)).del_cliente.preguntas.length, 1);
  assert.equal((await contestar(p, B, q.clave, 'no', V)).status, 403);
  assert.equal((await contestar(p, B, q.clave, 'no', O)).status, 200);
  assert.equal((await contestar(p, B, q.clave, 'si')).status, 409, 'ya está contestada');
  const [no] = (await pedir(p.n)).del_cliente.no_pide;
  assert.deepEqual([no.tipo, no.quien], ['rotulo_etiqueta', `Mesa dos ${RUN}`]);
  assert.equal((await llamar('DELETE', `/deposito/rotulos/respuesta/${no.id}`, undefined, D)).status, 403, 'el Depósito corrige solo lo suyo');
  // En la ficha se corrige, y se vuelve a preguntar.
  assert.equal((await api('GET', `/records/company/${emp}/pide`)).no_pide.length, 1);
  await api('DELETE', `/records/company/${emp}/respuestas/${no.id}`);
  assert.equal((await contestar(p, B, q.clave, 'si', O)).status, 200);
  assert.match((await hoja(p.n)).data.error, /etiqueta del cliente/, 'con el sí, se controla');
});

test('aprende por lugar: el mismo depósito que recibe para varias marcas', async () => {
  const op = `Operador${RUN}`, A = `Deposito Uno ${base % 7000}`, B = `Deposito Dos ${base % 6000}`, C = `Deposito Tres ${base % 5000}`;
  enLaBase([[`MARCA A (${op})`, A], [`MARCA B (${op} Planta)`, B], ['Otro sitio inventado', C]].map(([n, d]) => `INSERT INTO lugares (nombre, direccion) VALUES ('${n}', '${d}');`).join(''));
  const dir = (x) => ({ dir: `${x}, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina` });
  const a = await pdv(65, [['Taza inventada', 10]], `Marca A ${RUN}`, dir(A)), b = await pdv(66, [['Taza inventada', 10]], `Marca B ${RUN}`, dir(B)), c = await pdv(67, [['Taza inventada', 10]], `Marca C ${RUN}`, dir(C));
  await api('POST', '/deposito/rotulos/pide', { record_id: a.id, tipo: 'rotulo_codigo', alcance: 'lugar', lugar: A }, D);
  const [q] = (await pedir(b.n)).del_cliente.preguntas;
  assert.equal(q?.tipo, 'rotulo_codigo');
  assert.deepEqual((await pedir(c.n)).del_cliente.preguntas, [], 'donde recibe otro, no');
  await contestar(b, B, q.clave, 'si');
  const regla = (await pedir(b.n)).del_cliente.pide.find((p) => p.lugar_texto?.startsWith(B));
  assert.deepEqual([regla.cliente, regla.detalle], [null, 'Se lo preguntó el Hub'], 'vale para todo lo que va ahí');
});

test('aprende por repetición: a los tres pedidos lo sugiere, y si se saltea pregunta si lo siguen pidiendo', async () => {
  const cliente = `Aprende Repite ${RUN} SA`, emp = (await api('POST', '/records/company', { props: { name: cliente } })).id, ps = [];
  for (let i = 0; i < 3; i++) {
    const p = await pdv(70 + i, [['Taza inventada', 10]], cliente, { empresa: emp }); ps.push(p);
    assert.deepEqual((await pedir(p.n)).del_cliente.preguntas, [], `con ${i} no pregunta`);
    for (const oc of [`4400${i}`, `4500${i}`]) await api('POST', '/deposito/rotulos/cliente', { record_id: p.id, oc }, D);
  }
  const f = await api('GET', `/records/company/${emp}/pide`);
  assert.deepEqual(f.preguntas.map((q) => [q.clave, q.por]), [['repite:rotulo_oc', 'Ya se cargó a mano en 3 pedidos suyos.']]);
  await api('POST', `/records/company/${emp}/pregunta`, { clave: 'repite:rotulo_oc', respuesta: 'si' });
  const { pide, preguntas } = await api('GET', `/records/company/${emp}/pide`);
  assert.deepEqual([pide.length, preguntas.length], [1, 0]);
  for (const p of ps) await api('POST', '/deposito/rotulos/cliente', { record_id: p.id, igual: { falta: 'x', motivo: 'No la usan más', reglas: [pide[0].id] } }, D);
  // La puede sacar un administrador, no la mesa: se le pregunta a quien puede.
  assert.deepEqual((await pedir(ps[0].n)).del_cliente.preguntas, []);
  const [q] = (await api('GET', `/deposito/rotulador/pdv?pdv=${ps[0].n}`)).del_cliente.preguntas;
  assert.match(`${q.texto} ${q.por}`, /¿Todavía piden la orden de compra.*3 pedidos.*«No la usan más»/);
  await contestar(ps[0], '', q.clave, 'si', {});
  assert.deepEqual((await api('GET', `/deposito/rotulador/pdv?pdv=${ps[0].n}`)).del_cliente.preguntas, [], 'con el sí, arranca de nuevo la cuenta');
  // Una no conformidad por el rótulo alcanza, y no se cuenta qué dice.
  enLaBase(`INSERT INTO no_conformidades (numero, company_id, fecha_reclamo, destino, descripcion) VALUES (${base}, ${emp}, '2026-12-03', 'Producción', 'Rechazaron: el rotulo iba sin el codigo de ellos');`);
  assert.deepEqual((await api('GET', `/records/company/${emp}/pide`)).preguntas.map((x) => x.por), ['Hubo una no conformidad por el rótulo el 3/12.']);
});

test('leer la orden de compra y los mails: propone, no guarda, y descarta lo que no está escrito', async (t) => {
  enLaBase('DELETE FROM cliente_lecturas_usos');   // el tope es por día: que no cuenten corridas anteriores
  const cliente = `Lee Inventada ${RUN} SA`, emp = (await api('POST', '/records/company', { props: { name: cliente } })).id;
  const p = await pdv(80, [['Mazo inventado', 500], ['Bolsa inventada', 80]], cliente, { empresa: emp });
  const cuerpo = { record_id: p.id, calles: [], productos: [{ nombre: 'Mazo inventado', cantidad: 500 }, { nombre: 'Bolsa inventada', cantidad: 80 }] };
  const sin = await llamar('POST', '/deposito/rotulos/leer', cuerpo, D);
  if (sin.status === 503) return t.skip('sin ANTHROPIC_API_KEY de prueba');
  assert.deepEqual(sin.data, { filas: [], oc: null, fuentes: 0 });
  assert.equal(pedidosIa.length, 0, 'sin nada para leer no se gasta');
  mail(emp, 'Turno y códigos', '<table><tr><td>10000123</td><td>MAZO VERANO</td><td>500</td></tr></table><p>Dato privado del mail</p>');
  mail(emp, 'Saludos', 'Felices fiestas');
  lee = { productos: [{ producto: 0, codigo: '10000123', nombre: 'MAZO VERANO', fuente: 0 }, { producto: 1, codigo: '99999999', nombre: 'BOLSA', fuente: 0 }], orden_compra: '', orden_compra_fuente: -1 };
  const r = await api('POST', '/deposito/rotulos/leer', cuerpo, D);
  assert.deepEqual(r.filas.map((f) => [f.producto, f.codigo, f.nombre]), [[0, '10000123', 'MAZO VERANO']], 'el código inventado no pasa');
  assert.match(r.filas[0].fuente, /^mail del \d+\/\d+$/); assert.ok(!JSON.stringify(r).includes('privado'));
  assert.equal(r.fuentes, 1, 'el que no habla de códigos no se manda');
  await api('POST', '/deposito/rotulos/leer', cuerpo, D);
  assert.equal(pedidosIa.length, 1, 'lo mismo no se lee dos veces');
  assert.equal((await pedir(p.n)).entregas[0].productos[0].codigo, undefined, 'no guarda nada');
  assert.equal((await llamar('POST', '/deposito/rotulos/leer', cuerpo, V)).status, 403);
  // Tope de gasto: 3 lecturas por pedido y por día. Repetir lo ya leído no cuenta.
  const con = (n) => ({ ...cuerpo, productos: cuerpo.productos.map((x) => ({ ...x, cantidad: n })) });
  await api('POST', '/deposito/rotulos/leer', con(11), D); await api('POST', '/deposito/rotulos/leer', con(12), D);
  const tope = await llamar('POST', '/deposito/rotulos/leer', con(13), D);
  assert.equal(tope.status, 429); assert.equal(pedidosIa.length, 3, 'pasado el tope no se llama a Claude');
  assert.equal((await llamar('POST', '/deposito/rotulos/leer', con(12), D)).status, 200, 'lo ya leído se sigue viendo');
  // Una orden larguísima no se manda, y lo que no se cobró no gasta el tope.
  const largo = await pdv(83, [['Mazo inventado', 500]], cliente, { empresa: emp });
  await api('POST', `/records/order/${largo.id}/oc-cliente`, { base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64'), nombre: 'OC larga.pdf', tipo: 'application/pdf' });
  const antes = pedidosIa.length;
  cuenta = 90_000;
  for (let i = 0; i < 4; i++) assert.equal((await llamar('POST', '/deposito/rotulos/leer', { ...cuerpo, record_id: largo.id }, D)).status, 413);
  cuenta = 100;
  assert.equal(pedidosIa.length, antes);
  await api('POST', '/deposito/rotulos/leer', { ...cuerpo, record_id: largo.id }, D);
  assert.equal(pedidosIa.length, antes + 1);
});

test('la pantalla pregunta sin frenar ni correr nada, y usa lo que encontró', { skip: navegador ? false : motivo }, async () => {
  const cliente = FOTOS ? 'Golosinas Inventadas SA' : `Pregunta Inventada ${RUN} SA`, emp = (await api('POST', '/records/company', { props: { name: cliente } })).id;
  await api('POST', `/records/company/${emp}/pide`, { tipo: 'rotulo_etiqueta', lugar: 'Ruta Inventada 1500' });
  await api('POST', `/records/company/${emp}/pide`, { tipo: 'rotulo_codigo' });
  mail(emp, 'Códigos', '10000123 MAZO NAIPES VERANO 27 / 10000124 TAZA BLANCA VERANO 27 / OC 4500012345');
  lee = { productos: [{ producto: 0, codigo: '10000123', nombre: 'MAZO NAIPES VERANO 27', fuente: 0 }, { producto: 1, codigo: '10000124', nombre: 'TAZA BLANCA VERANO 27', fuente: 0 }], orden_compra: '4500012345', orden_compra_fuente: 0 };
  for (const [i, [donde, viewport]] of [['compu', { width: 1366, height: 768 }], ['celular', { width: 390, height: 844 }]].entries()) {
    const p = await pdv(90 + i, [['Mazo de cartas full color', 5000], ['Taza cerámica blanca', 1200], ['Bolsa de friselina', 800]], cliente, { empresa: emp, dir: `Calle Inventada ${980 + i}, B1000 Localidad Inventada, Provincia de Buenos Aires, Argentina` });
    const ctx = await navegador.newContext({ viewport, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: D });
    const q = await ctx.newPage(); q.setDefaultTimeout(10000);
    const fallas = []; q.on('pageerror', (e) => fallas.push(e.message));
    const foto = async (n) => { if (FOTOS) { await q.waitForTimeout(500); await q.screenshot({ path: `${FOTOS}/aprende-${donde}-${n}.png`, fullPage: false }); } };
    await q.goto(`${CRM}/rotulador/?pdv=${p.n}`);
    const caja = q.getByRole('region', { name: 'Pregunta del Hub' });
    await caja.getByText('¿Acá también piden pegar su propia etiqueta?').waitFor();
    await q.getByRole('textbox', { name: 'Bultos', exact: true }).fill('4');
    await q.evaluate(() => scrollTo(0, 0));
    await foto('1-pregunta');
    const alto = () => q.getByRole('region', { name: 'Entrega 1' }).evaluate((e) => e.getBoundingClientRect().top + scrollY);
    const antes = await alto();
    await caja.getByRole('button', { name: 'No', exact: true }).click();
    await caja.getByText('no se vuelve a preguntar').waitFor();
    const ahora = await alto(); assert.ok(Math.abs(ahora - antes) < 1, `${donde}: contestar no corre nada (${antes} a ${ahora})`);
    await q.getByRole('button', { name: 'Buscar códigos en la orden y los mails' }).click();
    await q.getByText('Encontré esto').waitFor();
    await q.getByRole('button', { name: 'Usar lo marcado' }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await foto('2-encontrado');
    await q.getByRole('button', { name: 'Usar lo marcado' }).click();
    assert.equal(await q.getByLabel('Código del cliente de Taza cerámica blanca').inputValue(), '10000124');
    assert.equal(await q.getByLabel('Orden de compra del cliente').inputValue(), '4500012345');
    await foto('3-usado');
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${donde}: no se sale a lo ancho`);
    assert.deepEqual(fallas, []);
    await ctx.close();
  }
  if (FOTOS) for (let i = 0; i < 3; i++) await api('POST', '/deposito/rotulos/cliente', { record_id: (await pdv(95 + i, [['Taza', 1]], cliente, { empresa: emp })).id, oc: `4500${i}` }, D);
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: FOTOS ? 2 : 1 }), q = await ctx.newPage(); q.setDefaultTimeout(15000);
  await q.goto(`${CRM}/companies/${emp}`);
  const card = q.locator('.panel', { has: q.getByRole('heading', { name: /Cómo trabaja este cliente/ }) }).last();
  await card.getByText('No pide: pegar también su propia etiqueta').first().waitFor();
  if (FOTOS) { await card.getByText('¿Este cliente pide siempre').waitFor(); await card.screenshot({ path: `${FOTOS}/aprende-ficha.png` }); }
  await ctx.close();
});
