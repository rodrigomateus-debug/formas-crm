// El Rotulador (pedido de Rodrigo del 28/12/2026; docs/ROTULOS.md): elegir un PDV, que venga todo cargado aunque no tenga
// fecha, dividir la entrega, cambiar lo que haga falta e imprimir, sin tocar el pedido. Datos inventados (repositorio público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
// Google Maps simulado, en el puerto 8793 (ver .dev.vars.example).
const LUGAR = { id: 'ChIJ_inventada_1335', formattedAddress: 'Juncal Inventada 1335, C1062ABK Cdad. Autónoma de Buenos Aires, Argentina', location: { latitude: -34.59, longitude: -58.38 }, types: ['street_address'],
  addressComponents: [['1335', 'street_number'], ['Juncal Inventada', 'route'], ['Buenos Aires', 'locality'], ['Ciudad Autónoma de Buenos Aires', 'administrative_area_level_1'], ['C1062ABK', 'postal_code']].map(([longText, t]) => ({ longText, types: [t] })) };
const maps = http.createServer(async (req, res) => {
  let body = ''; for await (const x of req) body += x;
  res.setHeader('content-type', 'application/json');
  if (req.url.includes(':autocomplete')) return res.end(JSON.stringify({ suggestions: /juncal/i.test(JSON.parse(body).input) ? [{ placePrediction: { placeId: LUGAR.id, text: { text: LUGAR.formattedAddress }, structuredFormat: { mainText: { text: 'Juncal Inventada 1335' }, secondaryText: { text: 'Buenos Aires' } } } }] : [] }));
  if (req.url.includes(LUGAR.id)) return res.end(JSON.stringify(LUGAR));
  res.statusCode = 404; res.end('{}');
});
test.before(() => new Promise((r) => maps.listen(8793, r)));
test.after(() => { maps.close(); return navegador?.close(); });

const llamar = async (method, path, body, headers = {}) => {
  const init = { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) };
  const res = await fetch(`${CRM}/api${path}`, init).catch(() => fetch(`${CRM}/api${path}`, init));
  const t = await res.text();
  let data = t; try { data = JSON.parse(t); } catch { /* es una hoja */ }
  return { status: res.status, data };
};
const api = async (...a) => { const r = await llamar(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const rotulos = (html) => html.match(/<section class="rotulo">/g)?.length ?? 0;

const base = 7000000 + (Date.now() % 900000);
const dep = await api('POST', '/users', { name: process.env.CAPTURAS ? 'Mesa del depósito' : `Mesa rotulador ${RUN}`, role: 'member', perfiles: ['deposito'] });
const vende = await api('POST', '/users', { email: `vende.rtl.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' });
const D = { 'x-dev-user': dep.email };
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

// Un PDV con productos ([nombre, cantidad, fecha]) y direcciones ([dirección, nombre del lugar, contacto]).
async function pdv(i, productos, direcciones = [], cliente = `Clínica Inventada ${RUN}`) {
  const n = String(base + i), t = `rtl${RUN}${i}`;
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · ${cliente}` } });
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado) VALUES ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', '${cliente}', 'FORMAS SHOP', 'en produccion');`
    + productos.map(([nombre, cantidad, fecha], j) => `INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES ('${t}x${j}', ${id}, '${t}', 0, '${nombre}', ${cantidad}, 'en produccion', ${fecha ? `'${fecha}'` : 'NULL'});`).join('')
    + direcciones.map(([d, nombre, contacto], j) => `INSERT INTO entrega_direcciones (record_id, position, direccion, nombre, contacto, precisa) VALUES (${id}, ${j}, '${d}', ${nombre ? `'${nombre}'` : 'NULL'}, ${contacto ? `'${contacto}'` : 'NULL'}, 1);`).join(''));
  return { n, t, id };
}
const DIR = 'Calle Inventada 742, B1638 Vicente López, Provincia de Buenos Aires, Argentina';
const pedir = (n, h = D) => llamar('GET', `/deposito/rotulador/pdv?pdv=${n}`, undefined, h);

test('rotulador: un PDV sin fecha viene con todo cargado, y se busca por número o cliente', async () => {
  const p = await pdv(1, [['Taza inventada', 120], ['Gorra inventada', 50]], [[DIR, null, 'Fulana · 11 5555-0000']]);
  const r = (await pedir(p.n)).data;
  assert.equal(r.unidad, 'Formas Shop');
  assert.equal(r.entregas.length, 1);
  const [e] = r.entregas;
  assert.deepEqual([e.fecha, e.hecha, e.calle, e.localidad, e.contacto, e.bultos, e.avisos], [null, false, 'Calle Inventada 742', 'B1638 Vicente López, Provincia de Buenos Aires', 'Fulana · 11 5555-0000', null, []]);
  assert.deepEqual(e.productos.map((x) => [x.nombre, x.cantidad]).sort(), [['Gorra inventada', 50], ['Taza inventada', 120]]);

  const buscar = async (q) => (await llamar('GET', `/deposito/rotulador?q=${encodeURIComponent(q)}`, undefined, D)).data.pdvs.map((x) => x.pdv);
  assert.ok((await buscar(p.n)).includes(p.n));
  assert.ok((await buscar(`PDV ${p.n}`)).includes(p.n));
  assert.ok((await buscar(`clinica inventada ${RUN}`)).includes(p.n), 'sin la tilde');
  assert.ok(!(await buscar('')).includes(p.n), 'sin fecha no está en «Salen en estos días»');

  assert.equal((await pedir('99999999')).status, 404);
  assert.equal((await pedir(p.n, { 'x-dev-user': vende.email })).status, 403, 'Ventas no');
  assert.equal((await llamar('GET', '/deposito/rotulador', undefined, { 'x-dev-user': vende.email })).status, 403);
});

test('rotulador: una entrega por día y por lugar, con expreso, bultos y lo ya entregado', async () => {
  // Una parte sale hoy y otra no tiene fecha.
  const a = await pdv(2, [['Taza inventada', 120, hoy], ['Gorra inventada', 50]], [[DIR]]);
  enLaBase(`INSERT INTO cronograma_bultos (clave, c40, c60, otros, at) VALUES ('${a.t}x0:entrega', 2, 1, 0, '${hoy}');`);
  let r = (await pedir(a.n)).data;
  assert.deepEqual(r.entregas.map((e) => [e.fecha, e.productos.length, e.bultos, e.calle]), [[hoy, 1, 3, 'Calle Inventada 742'], [null, 1, null, 'Calle Inventada 742']]);
  assert.ok((await llamar('GET', '/deposito/rotulador', undefined, D)).data.pdvs.some((x) => x.pdv === a.n && x.fecha === hoy), 'sale en estos días');
  enLaBase(`INSERT INTO cronograma_hechos (task_id, tipo, at) VALUES ('${a.t}x0', 'entrega', '${hoy}');`);
  enLaBase(`INSERT OR REPLACE INTO entrega_expresos (clave, expreso) VALUES ('p:${a.t}', 'Expreso Inventado')`);
  r = (await pedir(a.n)).data;
  assert.deepEqual(r.entregas.map((e) => [e.hecha, e.expreso, e.calle]), [[true, 'Expreso Inventado', 'Calle Inventada 742'], [false, 'Expreso Inventado', 'Calle Inventada 742']]);

  // Dos lugares: una entrega por cada uno.
  const b = await pdv(3, [['Taza inventada', 120]], [[DIR, 'Sede Norte'], ['Otra Inventada 15, C1000 CABA, Argentina', 'Sede Sur']]);
  r = (await pedir(b.n)).data;
  assert.deepEqual(r.entregas.map((e) => [e.calle, e.bultos]), [['Calle Inventada 742', null], ['Otra Inventada 15', null]]);
  assert.match(r.entregas[1].destinatario, /Sede Sur/);
});

test('rotulador: desde Claude, con una entrega dividida, y sin tocar nada del Hub', async () => {
  const p = await pdv(4, [['Taza inventada', 120]], [[DIR]]);
  const token = (await api('POST', '/tokens', { name: `MCP rtl ${RUN}`, source: 'mcp', user_id: dep.id })).token;
  const mcp = async (args) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deposito_rotulador', arguments: args } }) })).json()).result;
  const r = JSON.parse((await mcp({ pdv: p.n, entregas: [
    { de: 0, bultos: 2, productos: [{ nombre: 'Taza inventada', cantidad: 80 }] },
    { de: 0, bultos: 1, calle: 'Otra Inventada 15', localidad: 'C1000 CABA', expreso: 'Expreso Inventado', productos: [{ nombre: 'Taza inventada', cantidad: 40 }] }] })).content[0].text);
  const u = new URL(r.imprimir);
  const hoja = await llamar('GET', u.pathname.replace('/api', '') + u.search, undefined, D);
  assert.equal(hoja.status, 200);
  assert.equal(rotulos(hoja.data), 3);
  assert.match(hoja.data, /<b>40<\/b> Taza inventada <span class="nota">\(80 en los 2 bultos, 120 en el PDV\)/);
  assert.match(hoja.data, /Otra Inventada 15/);
  const mal = (entregas) => llamar('GET', `/deposito/rotulador/hoja?${new URLSearchParams({ pdv: p.n, ...(entregas === undefined ? {} : { entregas }) })}`, undefined, D);
  assert.match((await mal()).data.error, /cuántos bultos/);
  const porBulto = (xs) => mal(JSON.stringify([{ de: 0, bultos: 2, productos: [{ nombre: 'Taza inventada', cantidad: 120, por_bulto: xs }] }]));
  assert.match((await porBulto([100, 20])).data, /<b>100<\/b>[^]*<b>20<\/b>/);
  assert.match((await porBulto([100, 10])).data.error, /suman 110 y son 120/);
  // Cuántos entran por bulto: los bultos se calculan.
  const entran = (c) => mal(JSON.stringify([{ de: 0, ...c }])), taza = (k) => ({ nombre: 'Taza inventada', cantidad: 120, entran: k });
  const con = (await entran({ productos: [taza(50)] })).data;
  assert.equal(rotulos(con), 3); assert.match(con, /<b>50<\/b>[^]*<b>50<\/b>[^]*<b>20<\/b>/);
  assert.match((await entran({ productos: [taza(50)], bultos: 5 })).data.error, /son 3 bultos/);
  assert.match((await entran({ productos: [taza(50), { nombre: 'Gorra', cantidad: 5 }] })).data.error, /Falta decir.*Gorra/);
  for (const x of ['{', '[]', '[null]', '[{"de":9,"bultos":1}]', '[{"de":0,"bultos":150},{"de":0,"bultos":150}]']) assert.equal((await mal(x)).status, 400, x);
  assert.ok(!(await mal(JSON.stringify([{ de: 0, bultos: 1, calle: '<img src=x>' }]))).data.includes('<img'));
  assert.equal((await pedir(p.n)).data.entregas[0].productos[0].cantidad, 120);
});

test('rotulador: el importador no sale en la caja, y el expreso y la dirección vienen de la lista y de Google', async () => {
  const p = await pdv(6, [['Mochila inventada - Negro - Nylon - Zecat', 15], ['Taza inventada - Importadora Inventada', 5]], [[DIR]]);
  enLaBase(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'rtl-${RUN}', 'IMPORTADORA INVENTADA', 999);`);
  assert.deepEqual((await pedir(p.n)).data.entregas[0].productos.map((x) => x.nombre).sort(), ['Mochila inventada - Negro - Nylon', 'Taza inventada']);
  const hoja = await llamar('GET', `/deposito/rotulador/hoja?${new URLSearchParams({ pdv: p.n, entregas: JSON.stringify([{ de: 0, bultos: 1, productos: [{ nombre: 'Gorro - Zecat', cantidad: 1 }] }]) })}`, undefined, D);
  assert.ok(!/zecat/i.test(hoja.data));

  const d = (await llamar('GET', `/deposito/rotulador/direcciones?q=${encodeURIComponent('juncal 1335')}`, undefined, D)).data;
  assert.equal(d.sugerencias[0].place_id, LUGAR.id);
  assert.deepEqual((await llamar('GET', `/deposito/rotulador/direccion?place_id=${LUGAR.id}`, undefined, D)).data, { calle: 'Juncal Inventada 1335', localidad: 'C1062ABK CABA', precisa: true, cp: true });

  const nuevo = (b, h = D) => llamar('POST', '/deposito/rotulador/expresos', b, h);
  const nombre = `Expreso Quimera ${RUN}`;
  assert.equal((await nuevo({ nombre })).status, 400, 'sin dirección no');
  const r = (await nuevo({ nombre, place_id: LUGAR.id })).data;
  assert.equal(r.ya_estaba, false);
  assert.deepEqual((await nuevo({ nombre: nombre.toUpperCase(), direccion: 'Otra 1' })).data, { id: r.id, nombre, ya_estaba: true }, 'no se repite');
  assert.equal((await nuevo({ nombre: `Transportes Quimera ${RUN} SRL`, direccion: 'Otra 1' })).data.parecido.nombre, nombre, 'uno parecido se pregunta');
  const lista = (await llamar('GET', `/deposito/rotulador/expresos?q=${encodeURIComponent(`quimera ${RUN}`)}`, undefined, D)).data.expresos;
  assert.equal(lista.length, 1);
  assert.match(lista[0].direccion, /Juncal Inventada 1335/);
  assert.equal((await nuevo({ nombre: 'Otro', direccion: 'Otra 1' }, { 'x-dev-user': vende.email })).status, 403);
  assert.equal((await llamar('GET', '/deposito/rotulador/direcciones?q=juncal', undefined, { 'x-dev-user': vende.email })).status, 403);
});

test('rotulador: la pantalla, en la compu y en el celular', { skip: navegador ? false : motivo }, async () => {
  const cooperativa = process.env.CAPTURAS ? 'Cooperativa Inventada del Litoral' : `Cooperativa Inventada ${RUN}`;
  enLaBase("INSERT OR REPLACE INTO deposito_entran (producto, caja, tarea, por_caja, at) VALUES ('taza inventada', '40x30', 'prueba-rtl', 60, '2026-12-01')");
  const p = await pdv(5, [['Taza inventada', 120], ['Gorra inventada', 50]], [[DIR, null, 'Fulana · 11 5555-0000']], cooperativa);
  for (const [donde, viewport] of [['compu', { width: 1366, height: 768 }], ['celular', { width: 390, height: 844 }]]) {
    const ctx = await navegador.newContext({ viewport, deviceScaleFactor: process.env.CAPTURAS ? 2 : 1, extraHTTPHeaders: D });
    const q = await ctx.newPage();
    q.setDefaultTimeout(15000);
    const fallas = []; q.on('pageerror', (e) => fallas.push(e.message));
    // El peor caso del azar: los id nuevos empezarían con «h», como los de las entregas que vienen del Hub (docs/BUGS.md, 31).
    await q.addInitScript(() => { const azar = Math.random; Math.random = () => (17 + azar()) / 36; });
    await q.addInitScript(() => { window.print = () => { (window.top.impreso ??= []).push([...document.querySelectorAll('.rotulo')].map((x) => x.textContent.replace(/\s+/g, ' '))); }; });
    const foto = async (n) => { if (process.env.CAPTURAS) { await q.waitForTimeout(500); await q.screenshot({ path: `${process.env.CAPTURAS}/rotulador-${donde}-${n}.png`, fullPage: true }); } };
    const ancho = async () => assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${donde}: no se sale a lo ancho`);
    await q.goto(`${CRM}/rotulador/`);
    await q.getByLabel('Número de PDV o cliente').fill(cooperativa.toLowerCase());
    await q.getByRole('button', { name: new RegExp(p.n) }).waitFor();
    await ancho(); await foto('1-elegir');
    await q.getByRole('button', { name: new RegExp(p.n) }).click();
    const una = q.getByRole('region', { name: 'Entrega 1' }), dos = q.getByRole('region', { name: 'Entrega 2' });
    await una.getByText('Calle Inventada 742').waitFor();
    assert.equal(await una.getByLabel('Dirección, piso o depto').count(), 0, 'los datos de entrega se leen; se abren con Cambiar');
    await una.getByRole('button', { name: 'Cambiar los datos de entrega' }).click();
    assert.equal(await una.getByLabel('Dirección, piso o depto').inputValue(), 'Calle Inventada 742');
    await una.getByRole('button', { name: 'Listo', exact: true }).click();
    assert.equal(new URL(q.url()).search, `?pdv=${p.n}`);
    // Lo que entró otras veces en Depósito se ofrece, y no se carga solo.
    const deTaza = una.getByLabel('Cuántos entran por bulto de Taza inventada');
    assert.equal(await deTaza.inputValue(), '');
    await una.getByRole('button', { name: /^Usar 60 por bulto de Taza inventada/ }).click();
    assert.equal(await deTaza.inputValue(), '60');
    await deTaza.fill('');
    assert.equal(await q.getByRole('button', { name: 'Imprimir', exact: true }).isDisabled(), true, 'sin bultos no imprime');
    // Lo que falta lleva al campo, y el botón de imprimir está a la vista sin bajar.
    await q.getByRole('button', { name: 'Falta decir cuántos bultos son.' }).click();
    assert.equal(await una.getByLabel('Bultos').evaluate((e) => e === document.activeElement), true, 'el cursor va a Bultos');
    await q.evaluate(() => window.scrollTo(0, 0));
    const imprimir = await q.getByRole('button', { name: 'Imprimir', exact: true }).boundingBox();
    assert.ok(imprimir.y >= 0 && imprimir.y + imprimir.height <= viewport.height, `${donde}: Imprimir a la vista`);
    if (donde === 'celular') {
      const chicos = await q.evaluate(() => [...document.querySelectorAll('main .btn, main .input')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.getAttribute('aria-label') || e.textContent));
      assert.deepEqual(chicos, [], 'con el dedo, 44 px o más');
    }

    // Cuántos entran por bulto: con todos los productos, los bultos salen solos; si se dividió, se vuelven a calcular al borrar.
    const entran = (n) => una.getByLabel(`Cuántos entran por bulto de ${n} inventada`);
    await entran('Taza').fill('50');
    await una.getByText(/falta la cantidad o cuántos entran de Gorra inventada/).waitFor();
    await entran('Gorra').fill('1000');
    assert.equal(await una.getByRole('textbox', { name: 'Bultos', exact: true }).inputValue(), '4', '3 de tazas y 1 de gorras');
    await una.getByText(/50 en 2 bultos y 20 en 1/).waitFor();
    // Borrar uno: los bultos calculados se van; al volver a ponerlo, vuelven.
    await entran('Gorra').fill('');
    assert.equal(await una.getByRole('textbox', { name: 'Bultos', exact: true }).inputValue(), '', 'sin el dato no queda una cuenta vieja');
    assert.equal(await entran('Taza').inputValue(), '50');
    await entran('Gorra').fill('1000');
    assert.equal(await una.getByRole('textbox', { name: 'Bultos', exact: true }).inputValue(), '4');
    await ancho(); await foto('9-entran');
    await una.getByRole('textbox', { name: 'Bultos', exact: true }).fill('6');
    assert.equal(await entran('Taza').inputValue(), '', 'con otros bultos, lo que entra ya no vale');
    await una.getByRole('textbox', { name: 'Bultos', exact: true }).fill('');

    // Dividir: 40 tazas a otra dirección, por expreso.
    await una.getByRole('button', { name: 'Dividir entrega' }).click();
    const cuanto = una.getByLabel('Cuánto de Taza inventada va a la otra entrega');
    await cuanto.fill('200');
    assert.equal(await una.getByRole('button', { name: 'Dividir', exact: true }).isDisabled(), true, 'no más de lo que hay');
    await cuanto.fill('40');
    await foto('2-dividir');
    await una.getByRole('button', { name: 'Dividir', exact: true }).click();
    await dos.waitFor();
    assert.equal(await una.getByLabel('Cantidad de Taza inventada').inputValue(), '80');
    assert.equal(await dos.getByLabel('Cantidad de Taza inventada').inputValue(), '40');
    assert.equal(await dos.getByLabel('Cantidad de Gorra inventada').count(), 0);
    assert.equal(await dos.getByLabel('Bultos').evaluate((e) => e === document.activeElement), true, 'la entrega nueva queda lista para completar');
    await una.getByLabel('Bultos').fill('2');
    await dos.getByLabel('Dirección, piso o depto').fill('Otra Inventada 15');
    await dos.getByLabel('Localidad, código postal y provincia').fill('X5000 Córdoba, Córdoba');
    await dos.getByLabel('Expreso (si va por uno)').fill('Expreso Inventado');
    await dos.getByLabel('Bultos').fill('1');
    await q.frameLocator('iframe[title="Vista previa del rótulo"]').getByText('Otra Inventada 15').waitFor();
    await ancho(); await foto('3-dos-entregas');
    await q.getByRole('button', { name: 'Imprimir 3 rótulos' }).click();
    await q.waitForFunction(() => window.impreso?.length === 1);
    const [hojas] = await q.evaluate(() => window.impreso);
    assert.equal(hojas.length, 3);
    assert.match(hojas[0], /Calle Inventada 742/); assert.match(hojas[2], /Expreso Inventado.*Otra Inventada 15.*40 Taza inventada/);

    assert.match(hojas[2], /40 Taza inventada \(120 en el PDV\)/);
    // Varios productos y sin saber en qué bulto va cada uno: el contenido entero.
    assert.match(hojas[0], /Contenido de los 2 bultos/);

    // Solo una de las dos.
    await una.getByRole('checkbox', { name: 'Imprimir la entrega 1' }).uncheck();
    await q.getByRole('button', { name: 'Imprimir 1 rótulo', exact: true }).waitFor();

    // La dirección con Google: completa la localidad, y no pierde el piso ni lo que se cambió mientras tanto.
    await dos.getByLabel('Dirección, piso o depto').fill('juncal 1335, piso 4 B');
    await q.getByRole('option', { name: /Juncal Inventada 1335/ }).waitFor();
    await foto('4-google');
    await q.getByRole('option', { name: /Juncal Inventada 1335/ }).click();
    await q.waitForFunction(() => [...document.querySelectorAll('input')].some((x) => x.value === 'C1062ABK CABA'));
    assert.equal(await dos.getByLabel('Dirección, piso o depto').inputValue(), 'Juncal Inventada 1335, piso 4 B');

    // Un expreso que no está: se carga y queda en la lista.
    const expreso = process.env.CAPTURAS ? `Expreso del Valle Inventado${donde === 'compu' ? '' : ' Norte'}` : `Expreso Ventana ${donde} ${RUN}`;
    await dos.getByLabel('Expreso (si va por uno)').fill(expreso);
    await q.getByRole('option', { name: /como expreso nuevo/ }).click();
    const alta = q.getByRole('group', { name: 'Expreso nuevo' });
    await alta.getByLabel('Dirección del expreso').fill('Depósito Inventado 100, Pompeya');
    await ancho(); await foto('5-expreso-nuevo');
    await alta.getByRole('button', { name: 'Guardar expreso' }).click();
    await alta.waitFor({ state: 'detached' });
    await dos.getByLabel('Expreso (si va por uno)').fill('Pompeya');
    await q.getByRole('option', { name: new RegExp(expreso) }).first().waitFor();
    await foto('6-expresos');
    await q.getByRole('option', { name: new RegExp(expreso) }).first().click();
    assert.equal(await dos.getByLabel('Expreso (si va por uno)').inputValue(), expreso);
    await dos.getByLabel('Dirección, piso o depto').fill('Otra Inventada 15');

    // Decir qué va en cada bulto.
    await una.getByRole('checkbox', { name: 'Imprimir la entrega 1' }).check();
    await una.getByRole('button', { name: 'Decir qué va en cada bulto' }).click();
    await una.getByLabel('Taza inventada en el bulto 1').fill('80');
    await una.getByText('De Taza inventada, los bultos suman 120 y son 80.').waitFor();
    await una.getByLabel('Taza inventada en el bulto 2').fill('');
    await una.getByLabel('Gorra inventada en el bulto 1').fill('');
    await una.getByLabel('Gorra inventada en el bulto 2').fill('50');
    await q.frameLocator('iframe[title="Vista previa del rótulo"]').getByText('120 en el PDV').waitFor();
    await ancho(); await foto('7-bulto-por-bulto');

    // Al borrar la entrega que se había dividido, la cantidad vuelve; y «Deshacer» la trae de nuevo.
    await q.getByRole('button', { name: 'Quitar la entrega 2' }).click();
    await dos.waitFor({ state: 'detached' });
    assert.equal(await una.getByLabel('Cantidad de Taza inventada').inputValue(), '120');
    await una.getByText('120 en todo el PDV').waitFor();
    await foto('8-borrada');
    await q.getByRole('button', { name: 'Deshacer', exact: true }).click();
    await dos.waitFor();
    assert.equal(await una.getByLabel('Cantidad de Taza inventada').inputValue(), '80');

    // Se recuerda en este navegador, y se vuelve a lo del Hub.
    await q.reload();
    assert.equal(await dos.getByLabel('Dirección, piso o depto').inputValue(), 'Otra Inventada 15');
    await q.getByRole('button', { name: 'Volver a lo del Hub' }).click();
    await dos.waitFor({ state: 'detached' });
    assert.equal(await una.getByLabel('Cantidad de Taza inventada').inputValue(), '120');
    await q.reload();
    await una.waitFor();
    assert.equal(await dos.count(), 0);

    // Un PDV que no está: se arma a mano.
    await q.goto(`${CRM}/rotulador/?pdv=99999999`);
    await q.getByRole('button', { name: 'Armar el rótulo a mano' }).click();
    assert.equal(await q.getByLabel('PDV', { exact: true }).inputValue(), '99999999');
    await q.getByLabel('Destinatario').fill('Cliente a mano'); await q.getByLabel('Dirección, piso o depto').fill('Calle 1'); await q.getByLabel('Bultos').fill('1');
    await q.getByRole('button', { name: 'Imprimir 1 rótulo', exact: true }).click();
    await q.waitForFunction(() => window.impreso?.length === 1);
    assert.deepEqual(fallas, []);
    await ctx.close();
  }
});

test('rotulador: entrar con el código del Depósito vuelve al Rotulador', async () => {
  const entrar = (volver) => fetch(`${CRM}/auth/codigo`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-prueba-ip': `rtl-${RUN}` }, body: new URLSearchParams({ codigo: '1', volver }) });
  const r = await entrar('/rotulador/?pdv=123');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /volver=%2Frotulador%2F%3Fpdv%3D123/);
  assert.ok(!/volver/.test((await entrar('//otro.sitio')).headers.get('location')), 'solo adentro del Hub');
  assert.match(await (await fetch(`${CRM}/login?error=codigo&volver=${encodeURIComponent('/rotulador/')}`)).text(), /name="volver" value="\/rotulador\/"/);
});

test('dos destinos el mismo día: los bultos de la mesa llegan a cada parada y a sus rótulos', async () => {
  const p = await pdv(7, [['Remera inventada', 100, hoy]]);
  enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity, source, status, clickup_task)
    VALUES (${p.id}, 0, 'REM', 'Remera inventada', 100, 'clickup', 'pdv', '${p.t}x0')`);
  await api('PUT', `/records/order/${p.id}/direcciones`, {
    direcciones: [{ nombre: 'Norte', direccion: DIR }, { nombre: 'Sur', direccion: 'Otra Inventada 15, C1000 CABA, Argentina' }],
    cantidades: [60, 40].map((cantidad, direccion) => ({ direccion, clave: 'REM', cantidad })),
  });
  const leer = async () => (await api('GET', `/deposito/dia?fecha=${hoy}`, undefined, D)).tarjetas.find((t) => t.pdv === p.n);
  const t = await leer(), tarjeta = t.clave;
  const [norte, sur] = [...t.productos].sort((a, b) => b.cantidad - a.cantidad);
  assert.deepEqual([norte.cantidad, sur.cantidad], [60, 40]);
  const guardar = (renglones) => api('POST', '/deposito/bultos', { tarjeta, renglones }, D);
  const entrega = async () => (await pedir(p.n)).data.entregas;
  const cantidades = async () => Object.fromEntries((await entrega()).map((e) => [e.nombre, e.bultos]));
  const hoja = (destino) => llamar('GET', `/deposito/rotulos/hoja?${new URLSearchParams({ tarjeta, destino })}`, undefined, D);
  // Un total viejo en el primer movimiento no dice adónde van las cajas.
  await api('POST', '/cronograma/bultos', { claves: [norte.id, sur.id], c40: 6 });
  assert.deepEqual(await cantidades(), { Norte: null, Sur: null });
  const primero = { medida: '40x30', cantidad: 4, productos: [norte.id] };
  const segundo = { medida: '60x40', cantidad: 2, productos: [sur.id], por_bulto: [35, 5] };
  await guardar([segundo, primero]);
  assert.deepEqual(await cantidades(), { Norte: 4, Sur: 2 });
  assert.deepEqual([norte.destino, sur.destino], ['Norte', 'Sur']);
  const rot = await api('GET', `/deposito/rotulos?tarjeta=${encodeURIComponent(tarjeta)}`, undefined, D);
  assert.equal(rot.bultos, null, 'el total común nunca se imprime en las dos paradas');
  for (const [i, d] of rot.destinos.entries()) {
    assert.deepEqual(d.renglones.map((r) => r.productos), [[d.nombre === 'Norte' ? norte.id : sur.id]]);
    const html = (await hoja(i)).data;
    assert.equal(rotulos(html), d.nombre === 'Norte' ? 4 : 2);
    if (d.nombre === 'Sur') assert.match(html, /<b>35<\/b>/);
  }
  await guardar([{ ...primero, cantidad: 5 }, segundo]);
  assert.deepEqual(await cantidades(), { Norte: 5, Sur: 2 });
  const ruta = await api('GET', `/cronograma/ruta?fecha=${hoy}`);
  const ms = ruta.paradas.flatMap((x) => x.movimientos).filter((m) => m.pdv_task === p.t);
  assert.deepEqual(ms.find((m) => m.id === norte.id)?.bultos, { c40: 5, c60: 0, otros: 0 });
  assert.deepEqual(ms.find((m) => m.id === sur.id)?.bultos, { c40: 0, c60: 2, otros: 0 });
  assert.deepEqual((await leer()).bultos, { c40: 5, c60: 2, otros: 0 });
  const surId = sur.dir;
  const otroDia = new Date(Date.parse(hoy) + 86400000).toISOString().slice(0, 10);
  enLaBase(`UPDATE entrega_direcciones SET fecha = '${otroDia}' WHERE id = ${surId}`);
  assert.deepEqual((await entrega()).map((e) => [e.fecha, e.bultos]), [[hoy, 5], [otroDia, 2]]);
  enLaBase(`UPDATE entrega_direcciones SET fecha = NULL WHERE id = ${surId}`);
  // Las combinadas a mano mandan aunque su cantidad coincida con la suma.
  await guardar([primero, segundo, { cantidad: 6, medida: '40x30' }]);
  assert.deepEqual(await cantidades(), { Norte: null, Sur: null });
  assert.equal((await hoja(0)).status, 400);
});
