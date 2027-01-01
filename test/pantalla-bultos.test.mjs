// Prueba de PANTALLA de la carga de bultos de Depósito con conexión lenta (Rodrigo 29/12/2026: «escribí y lo quise borrar y se
// empezó a flickear»; docs/BUGS.md #25). Los campos solo pueden mostrar lo que se escribió. Datos inventados (repositorio público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), DIA = '2026-11-25';
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());
const api = async (method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const t = await res.text(); assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`); return JSON.parse(t);
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Una tarjeta nueva con un producto, abierta en la pantalla. `lento`: cuánto tarda cada respuesta.
async function abrir(i, cantidad = 5000, lento = 700, repartir = false) {
  const dep = await api('POST', '/users', { name: `Bultos ${RUN}${i}`, role: 'member', perfiles: ['deposito'] });
  const D = { 'x-dev-user': dep.email }, n = String(5000000 + ((Date.now() + i) % 900000)), t = `bul${RUN}${i}`;
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Bultos` } });
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', '${repartir ? 'Cliente de prueba' : `Bultos ${RUN}${i}`}', 'en produccion');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES ('${t}a', ${id}, '${t}', 0, '${repartir ? 'Llavero de prueba' : `Llavero ${RUN}${i}`}', ${cantidad}, 'listo para entregar', '${DIA}')`);
  if (repartir) {
    enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity, source, status, clickup_task)
      VALUES (${id}, 0, 'LLA', 'Llavero', 100, 'clickup', 'pdv', '${t}a')`);
    await api('PUT', `/records/order/${id}/direcciones`, {
      direcciones: [{ nombre: 'Norte', direccion: 'Calle Inventada 120, CABA' }, { nombre: 'Sur', direccion: 'Otra Inventada 230, CABA' }],
      cantidades: [60, 40].map((cantidad, direccion) => ({ direccion, clave: 'LLA', cantidad })),
    });
  }
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 800 }, extraHTTPHeaders: D }), p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  const red = { guardar: lento, leer: lento, falla: false };
  await p.route('**/api/deposito/dia', async (r) => { const x = await r.fetch({ url: `${CRM}/api/deposito/dia?fecha=${DIA}` }); await espera(red.leer); await r.fulfill({ response: x }).catch(() => {}); });
  await p.route('**/api/deposito/bultos', async (r) => { await espera(red.guardar); if (red.falla) return r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"De prueba"}' }); await r.continue(); });
  await p.goto(`${CRM}/`);
  await p.locator('.dep-sentido', { hasText: /sale/i }).click();
  await p.locator('.dep-fila', { hasText: n }).first().click();
  const g = p.locator('.dep-producto').first();
  await g.waitFor();
  const entran = g.getByLabel(/^Entran por bulto/).first(), bultos = g.getByLabel(/^Cuántos bultos/).first();
  const modo = (cual) => g.getByRole('button', { name: cual, exact: true }).click(), pie = () => g.locator('.dep-renglon-pie').innerText();
  // Cada cuadro, lo que muestran los campos.
  await p.evaluate(() => { window.vistos = []; let antes = ''; const mirar = () => { const v = [...document.querySelectorAll('.dep-producto .dep-renglon')].map((r) => [...r.querySelectorAll('.dep-num input')].map((x) => x.value || '-').join('/')).join(' | ');
    if (v !== antes) { antes = v; window.vistos.push(v); } requestAnimationFrame(mirar); }; mirar(); });
  const vistos = () => p.evaluate(() => window.vistos.splice(0));
  const tarjeta = async () => (await api('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).tarjetas.find((x) => x.pdv === n);
  const guardado = async () => (await tarjeta()).renglones?.map((r) => [r.cantidad, r.por_caja ?? null]) ?? null;
  const quieto = async () => { await p.locator('.dep-bultos-estado', { hasText: 'Guardado' }).waitFor(); await espera(red.leer + 300); };
  return { ctx, p, g, n, red, entran, bultos, vistos, guardado, quieto, modo, pie, tarjeta };
}

test('bultos con conexión lenta: escribir, borrar y volver a escribir no muestra nada que no se escribió', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(1);
  await b.vistos();
  await b.entran.fill('1788'); await espera(1200);       // el primero está viajando
  await b.entran.fill(''); await espera(1300);
  await b.modo('Bultos'); await b.bultos.fill('4'); await espera(1300);
  await b.bultos.fill(''); await espera(1300);
  await b.bultos.fill('5'); await b.quieto();
  assert.deepEqual(await b.vistos(), ['1788', '-', '4', '-', '5']);
  assert.deepEqual(await b.guardado(), [[5, null]]);
  await b.ctx.close();
});

test('bultos: si no se pudo guardar, lo escrito queda y sale con el próximo cambio', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(2, 5000, 100);
  b.red.falla = true;
  await b.entran.fill('300');
  await b.p.getByText(/No se guardaron los bultos/).first().waitFor();
  assert.equal(await b.entran.inputValue(), '300');
  assert.match(await b.pie(), /^16 bultos de 300 y 1 de 200/);
  b.red.falla = false;
  await b.entran.fill('250'); await b.quieto();
  assert.deepEqual(await b.guardado(), [[20, 250]]);
  await b.ctx.close();
});

test('bultos: si se corta la conexión en el último guardado, se vuelve a mandar solo', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(8, 5000, 100);
  let cortes = 0;
  await b.p.route('**/api/deposito/bultos', (r) => (cortes++ ? r.fallback() : r.abort('connectionreset')));
  await b.entran.fill('250');
  await b.p.getByText(/No se guardaron los bultos/).first().waitFor();
  assert.equal(await b.entran.inputValue(), '250');
  await b.quieto();   // sin tocar nada más
  assert.equal(cortes, 2);
  assert.deepEqual(await b.guardado(), [[20, 250]]);
  await b.ctx.close();
});

test('bultos: volver a la tarjeta con el guardado en camino muestra lo último', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(3);
  await b.p.setViewportSize({ width: 390, height: 844 });
  await b.p.locator('.dep-volver').waitFor();
  await b.g.getByLabel(/^Entran por bulto/).first().fill('300');
  await b.p.locator('.dep-volver').click();
  await b.p.locator('.dep-fila', { hasText: b.n }).first().click();
  await b.g.waitFor();
  assert.equal(await b.entran.inputValue(), '300');
  await espera(2500);
  assert.equal(await b.entran.inputValue(), '300');
  assert.deepEqual(await b.guardado(), [[17, 300]]);
  await b.ctx.close();
});

test('bultos: un dato manda y el otro se lee; elegir cómo cargar no cambia nada hasta que se escribe', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(4, 5000, 50);
  const alto = () => b.g.evaluate((e) => e.getBoundingClientRect().height);
  const mal = [];
  // En la compu, en una más angosta con letra más ancha (los botones no pueden bajar de renglón) y en el celular.
  for (const [width, letra] of [[1366, ''], [1200, '15.5px'], [390, '']]) {
  await b.p.setViewportSize({ width, height: 800 });
  await b.p.addStyleTag({ content: letra ? `.dep-renglon-pie, .dep-renglon-pie * { font-size: ${letra}; }` : ' ' });
  await b.modo('Entran'); await b.entran.fill('1'); await b.entran.fill('');
  // Medir con la misma letra de la tarjeta: si Poppins llega después cambia el alto aunque no se haya escrito nada.
  await b.p.evaluate(() => document.fonts.ready);
  const a = await alto();
  // Lo escrito, y lo que tiene que decir abajo.
  for (const [modo, valor, dice] of [['Entran', '300', /^16 bultos de 300 y 1 de 200/], ['Entran', '', /^Poné cuántos entran/], ['Entran', '0', /^Poné cuántos entran/], ['Entran', '9000', /^1 bulto de 5\.000/],
    ['Entran', '250', /^20 bultos de 250/], ['Bultos', null, /^20 bultos de 250/], ['Bultos', '3', /^2 bultos de 1\.667 y 1 de 1\.666/], ['Entran', null, /^2 bultos de 1\.667/], ['Bultos', '6000', /^Hay más bultos que unidades/],
    ['Bultos', '', /^Poné los bultos/], ['Bultos', '1', /^1 bulto de 5\.000/], ['Entran', '5000', /^1 bulto de 5\.000/]]) {
    await b.modo(modo);
    const campo = modo === 'Entran' ? b.entran : b.bultos;
    if (valor != null) await campo.pressSequentially(valor, { delay: 5 }).then(async () => { if (!valor) await campo.fill(''); else if ((await campo.inputValue()) !== (valor === '0' ? '' : valor)) await campo.fill(valor); });
    const t = await b.pie();
    if (!dice.test(t)) mal.push(`${width}, ${modo} ${valor}: ${t}`);
    if (await alto() !== a) mal.push(`${width}, ${modo} ${valor}: se corrió`);
  }
  }
  assert.deepEqual(mal, []);
  await b.quieto();
  assert.deepEqual(await b.guardado(), [[1, 5000]]);
  await b.ctx.close();
});

test('bultos: corregir cuántos van en cada uno, y sale así en los rótulos', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(5, 1000, 50);
  await b.modo('Bultos'); await b.bultos.fill('3');
  const v = b.p.getByRole('dialog', { name: 'Cuántos van en cada bulto' }), abrirV = () => b.g.getByRole('button', { name: 'Corregir cada bulto' }).click();
  await abrirV();
  const uno = (i) => v.getByLabel(`Bulto ${i}`, { exact: true }), listo = v.getByRole('button', { name: 'Listo', exact: true });
  assert.deepEqual([await uno(1).inputValue(), await uno(2).inputValue(), await uno(3).inputValue()], ['334', '333', '333']);
  await uno(1).fill('500');
  await v.getByText('Sobran 166').waitFor();
  assert.equal(await listo.isDisabled(), true, 'si no suma, no se guarda');
  await uno(2).fill('');
  await v.getByText('Faltan 167').waitFor();
  await v.getByRole('button', { name: 'Sumarlos al último' }).click();
  await v.getByText('Hay un bulto vacío').waitFor();
  assert.equal(await listo.isDisabled(), true, 'un bulto vacío no va');
  await uno(2).fill('100'); await v.getByRole('button', { name: 'Sacarlos del último' }).click();
  await listo.click();
  assert.match(await b.pie(), /^1 bulto de 500, 1 de 100 y 1 de 400/);
  await b.quieto();
  assert.deepEqual((await b.tarjeta()).renglones[0].por_bulto, [500, 100, 400]);
  await b.p.getByRole('button', { name: 'Imprimir rótulos' }).click();
  const hoja = b.p.frameLocator('iframe').first();
  await hoja.getByText(/500/).first().waitFor();
  await b.p.getByRole('button', { name: 'Cerrar', exact: true }).first().click();
  // Cancelar no cambia nada; escribir otra cantidad de bultos vuelve a repartir parejo.
  await abrirV(); await uno(1).fill('1'); await v.getByRole('button', { name: 'Cancelar' }).click();
  assert.match(await b.pie(), /^1 bulto de 500/);
  await b.bultos.fill('2');
  assert.match(await b.pie(), /^2 bultos de 500/);
  await b.ctx.close();
});

test('bultos por destino: la mesa distingue las filas y al elegir otra parada cambia el rótulo', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(6, 100, 0, true);
  const p = b.p;
  try {
    for (const [lugar, cajas] of [['Norte', '4'], ['Sur', '2']]) {
      const fila = p.locator('.dep-producto').filter({ has: p.getByText(lugar, { exact: true }) });
      await fila.getByRole('button', { name: 'Bultos', exact: true }).click();
      await fila.getByLabel(/^Cuántos bultos/).first().fill(cajas);
    }
    await b.quieto();
    await p.getByText('Bultos totales: 6', { exact: true }).waitFor();
    await p.getByText(/Norte · 4 bultos/).waitFor();
    await p.getByText(/Sur · 2 bultos/).waitFor();
    if (process.env.CAPTURAS) {
      await p.setViewportSize({ width: 1800, height: 1600 });
      await p.locator('.dep-detalle').evaluate((x) => { x.scrollTop = 0; });
      // Solo las filas y su suma, sin los datos de la cuenta de prueba.
      const filas = await p.locator('.dep-detalle .dep-productos').boundingBox();
      const pie = await p.locator('.dep-detalle .dep-bultos-ctl').boundingBox();
      await p.screenshot({ path: `${process.env.CAPTURAS}/mesa-destinos.png`, clip: { ...filas, height: pie.y + pie.height - filas.y } });
    }
    for (const [tema, width, height] of [['light', 1366, 800], ['dark', 390, 844], ['contrast', 1280, 600]]) {
      await p.setViewportSize({ width, height });
      await p.evaluate((tema) => document.documentElement.setAttribute('data-theme', tema), tema);
      await p.getByRole('button', { name: 'Imprimir rótulos' }).click();
      const modal = p.getByRole('dialog', { name: /Rótulos del PDV/ });
      const selector = modal.getByRole('combobox').first();
      const norte = (await selector.innerText()).includes('Norte');
      const cantidad = modal.getByLabel('Bultos', { exact: true });
      assert.equal(await cantidad.inputValue(), norte ? '4' : '2');
      await selector.click();
      await p.getByRole('option', { name: norte ? 'Sur' : 'Norte', exact: true }).click();
      assert.equal(await cantidad.inputValue(), norte ? '2' : '4');
      await modal.getByRole('button', { name: norte ? 'Imprimir 2 rótulos' : 'Imprimir 4 rótulos' }).waitFor();
      await p.frameLocator('iframe').first().getByText(new RegExp(norte ? 'Sur' : 'Norte', 'i')).first().waitFor();
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tema);
      if (process.env.CAPTURAS) await modal.screenshot({ path: `${process.env.CAPTURAS}/rotulos-destinos-${tema}.png` });
      await modal.getByRole('button', { name: 'Cancelar', exact: true }).click();
    }
  } finally { await b.ctx.close(); }
});

test('bultos: «Se edita en Depósito» del Cronograma abre esa entrega, aunque sea de otro día y el mismo PDV tenga otra hoy', { skip: navegador ? false : motivo }, async () => {
  const lo = await api('POST', '/users', { name: `Logística ${RUN}`, email: `logi${RUN}@formas.ar`, role: 'member', perfiles: ['logistica'] });
  const L = { 'x-dev-user': lo.email }, n = String(6000000 + (Date.now() % 900000)), t = `enl${RUN}`, hoy = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Enlace` } });
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', 'Enlace de prueba', 'en produccion');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES
      ('${t}a', ${id}, '${t}', 0, 'Lapicera de hoy', 10, 'listo para entregar', '${hoy}'), ('${t}b', ${id}, '${t}', 0, 'Gorra de otro dia', 80, 'listo para entregar', '${DIA}')`);
  const otra = (await api('GET', `/deposito/buscar?pdv=${n}`, undefined, L)).tarjetas.find((x) => x.fecha === DIA);
  await api('POST', '/deposito/bultos', { tarjeta: otra.clave, renglones: [{ cantidad: 5, medida: '40x30', productos: [otra.productos[0].id] }] }, L);
  for (const [width, height] of [[1366, 800], [900, 700]]) {
    const ctx = await navegador.newContext({ viewport: { width: 1366, height: 800 }, extraHTTPHeaders: L }), p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    try {
      // La búsqueda del PDV llega después que la lista del día: mientras tanto no tiene que abrirse la de hoy.
      await p.route('**/api/deposito/buscar*', async (r) => { await espera(1500); await r.continue(); });
      await p.goto(`${CRM}/cronograma?semana=2026-11-23&vista=dia&dia=${DIA}`);
      const enlace = p.locator('.cr-tarjeta', { hasText: n }).getByRole('link', { name: 'Se edita en Depósito' });
      await enlace.waitFor();
      if (process.env.CAPTURAS && width > 1000) await p.locator('.cr-tarjeta', { hasText: n }).screenshot({ path: `${process.env.CAPTURAS}/enlace-tarjeta.png` });
      await p.setViewportSize({ width, height });
      await enlace.click();
      const detalle = p.locator('.dep-detalle');
      await detalle.getByText(/Gorra de otro dia/i).waitFor();
      assert.equal(await detalle.getByText(/Lapicera de hoy/i).count(), 0);
      assert.equal(await detalle.getByLabel(/^Cuántos bultos/).first().inputValue(), '5');
      if (process.env.CAPTURAS) await p.screenshot({ path: `${process.env.CAPTURAS}/enlace-deposito-${width}.png` });
    } finally { await ctx.close(); }
  }
});
