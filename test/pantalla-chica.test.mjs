// Prueba de PANTALLA de las notebooks de 14 pulgadas o menos (web/src/pantallaChica.css, 28/12/2026), con datos inventados:
// - tablero de Pedidos: el pie de cada columna y la barra para correrlo se alcanzan siempre (con Full HD al 150 % quedaban
//   cortados) y entra más de cada tarjeta;
// - menú: angosto, con todos los nombres a la vista y enteros; el botón de arriba lo agranda y queda así al recargar;
// - nada se sale a lo ancho, y en un monitor grande y en el celular no cambia nada.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  // Con la barra de desplazamiento a la vista, como en Windows: ocupa lugar.
  try { navegador = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

const CHICAS = { 'Full HD al 150 %': [1280, 600], 'ventana de 1158': [1158, 731], 'notebook HD': [1366, 650], 'Full HD al 125 %': [1536, 730] };
const GRANDE = [1920, 950];
const CELULAR = [390, 844];

const api = async (metodo, ruta, body) => {
  const r = await fetch(`${CRM}/api${ruta}`, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  assert.ok(r.ok, `${metodo} ${ruta}: ${r.status}`);
  return r.json();
};
const NOMBRE = `PDV ${1700000 + Math.floor(Math.random() * 90000)} · Asociación Ejemplo del Museo de Artes y Oficios ${RUN}`;
let pedido;
test.before(async () => {
  if (!navegador) return;
  pedido = await api('POST', '/records/order', { props: { hs_order_name: NOMBRE, pdv_finnegans: /\d+/.exec(NOMBRE)[0], unidad_de_negocio: 'FORMAS SHOP', hs_total_price: 1250000,
    hs_pipeline_stage: '4b27b500-f031-4927-9811-68a0b525cbae' } });
});
test.after(() => pedido && fetch(`${CRM}/api/records/order/${pedido.id}`, { method: 'DELETE' }));

async function abrir(t, [width, height], ruta) {
  const p = await navegador.newPage({ viewport: { width, height } });
  t.after(() => p.close());
  p.setDefaultTimeout(15000);
  await p.goto(`${CRM}${ruta}`);
  return p;
}
const noSeSale = async (p, donde) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${donde}: la página se sale a lo ancho`);

async function tablero(t, medida) {
  const p = await abrir(t, medida, '/orders');
  await p.getByRole('button', { name: 'Tablero', exact: true }).click();
  await p.locator('.board .card', { hasText: NOMBRE }).first().waitFor();
  return p;
}

for (const [donde, medida] of Object.entries(CHICAS)) {
  test(`Pedidos en ${donde}: el pie de las columnas y la barra se alcanzan`, opciones, async (t) => {
    const p = await tablero(t, medida);
    await noSeSale(p, donde);
    const r = await p.evaluate(() => {
      const c = document.querySelector('.content'), tab = c.querySelector('.board');
      if (getComputedStyle(c).overflowY !== 'hidden') c.scrollTop = c.scrollHeight; // como quien baja con la rueda
      const tope = document.querySelector('#barra-vista').getBoundingClientRect().top;
      return { tope, tablero: tab.getBoundingClientRect().bottom,
        pies: [...tab.querySelectorAll('.col-foot')].map((x) => x.getBoundingClientRect().bottom), tarjetas: tab.querySelector('.col-body').clientHeight };
    });
    assert.ok(r.tablero <= r.tope + 1, `la barra del tablero queda tapada: ${r.tablero} > ${r.tope}`);
    assert.ok(r.pies.length && r.pies.every((y) => y <= r.tope + 1), `pie de columna tapado: ${r.pies} > ${r.tope}`);
    assert.ok(r.tarjetas >= 120, `muy poco lugar para las tarjetas: ${r.tarjetas}`);
  });
}

test('Contactos: «Guardar» entra en la barra de abajo', opciones, async (t) => {
  for (const medida of [[1024, 768], [1158, 731], [1280, 600]]) {
    const p = await abrir(t, medida, '/contacts');
    await p.locator('.barra-vista .pager .num', { hasText: ' de ' }).waitFor();
    const sobra = await p.evaluate(() => Math.max(...[...document.querySelectorAll('.barra-vista button')].map((b) => b.getBoundingClientRect().right)) - innerWidth);
    assert.ok(sobra <= 0, `a ${medida[0]} px se corta un botón (${sobra} px)`);
  }
});

test('Menú angosto: nombres a la vista, y el botón lo agranda y lo recuerda', opciones, async (t) => {
  const p = await abrir(t, CHICAS['ventana de 1158'], '/contacts');
  const ancho = () => p.locator('.sidebar').evaluate((e) => Math.round(e.getBoundingClientRect().width));
  await p.locator('.sidebar .nav-link').first().waitFor();
  assert.equal(await ancho(), 92);
  const cortados = await p.locator('.sidebar .nav-link').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || !e.textContent.trim()).map((e) => e.textContent));
  assert.deepEqual(cortados, [], 'ningún nombre cortado');
  await p.getByRole('button', { name: 'Agrandar el menú' }).click();
  assert.equal(await ancho(), 248);
  await p.reload();
  await p.getByRole('button', { name: 'Achicar el menú' }).waitFor();
  assert.equal(await ancho(), 248, 'queda como se eligió');
  await p.getByRole('button', { name: 'Achicar el menú' }).click();
  assert.equal(await ancho(), 92);
  // Haberlo agrandado en la notebook no cambia nada en un monitor grande.
  await p.setViewportSize({ width: GRANDE[0], height: GRANDE[1] });
  assert.equal(await ancho(), 248);
  assert.ok(!(await p.locator('.menu-btn').isVisible()));
});

test('Pedidos en un monitor grande y en el celular: sin cambios', opciones, async (t) => {
  const medir = (p) => p.evaluate(() => {
    const e = (q, k) => getComputedStyle(document.querySelector(q))[k];
    return { barra: getComputedStyle(document.documentElement).getPropertyValue('--topbar-h').trim(), titulo: e('.page-head h1', 'fontSize'), columna: e('.board .col', 'flexBasis') };
  });
  const p = await tablero(t, GRANDE);
  assert.deepEqual(await medir(p), { barra: '56px', titulo: '26px', columna: '272px' });
  const c = await abrir(t, CELULAR, '/orders');
  await c.locator('.page-head h1, .mv-top, h1').first().waitFor();
  await noSeSale(c, 'celular');
});
