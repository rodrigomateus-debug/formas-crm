// Prueba de PANTALLA de «Van por expreso» en la Ruta del día (Rodrigo 21/12/2026: «cuando la entrega es fuera de gran
// buenos aires, normalmente los enviamos a través de expresos… esta ruta es irreal»). Con una entrega en el AMBA y otra al
// interior (el servidor la manda con `interior`), controla:
// - que la del interior esté en «Van por expreso», con sus km y sus botones, y no en la lista del recorrido;
// - que «Lo lleva el chofer» mande PUT /cronograma/interior con directo true;
// - que «Elegir expreso» ofrezca también los expresos de la libreta;
// - que una con expreso propuesto (agenda de expresos) diga por qué y «Mandar por …» lo elija con un toque;
// - que uno «sin probar» vaya después del conocido, con la marca, y se pueda elegir;
// - que en el celular la caja no se salga a lo ancho.
//
// La ruta y la semana se inventan con page.route (no hace falta ClickUp). Necesita `npm run build` y `npm run dev`
// corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const DIA = '2026-11-25';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const mov = (id, npdv, cliente, articulo, cantidad) => ({ id: `${id}:entrega`, tipo: 'entrega', fecha: DIA, task_id: id, pdv_task: `pdv${id}`, npdv, cliente, unidad: 'FORMAS SHOP',
  record_id: 900 + Number(npdv.slice(-2)), articulo, cantidad, estado: 'listo para entregar', lugar: null, company_id: null, hecho: false, hecho_por: null, evento: false, avisos: [], url: null });
const parada = (clave, nombre, direccion, lat, lng, m, extra = {}) => ({ clave, nombre, direccion, origen: 'pedido', lat, lng, punto_manual: false, horario: null, horario_texto: null,
  company_id: null, record_id: m.record_id, movimientos: [m], encargos: [], sugerencia: null, ...extra });
const CERCA = parada('p:pdvA', 'Panadería La Espiga', 'Av. Maipú 1200, Vicente López', -34.52, -58.48, mov('A', '90011', 'Panadería La Espiga', 'Taza Bruma', 40));
const LEJOS = parada('p:pdvB', 'Cooperativa del Sur', 'Belgrano 450, Río Cuarto, Córdoba', -33.12, -64.35, mov('B', '90022', 'Cooperativa del Sur', 'Mochila Andes', 25), { interior: { km: 560 } });
const PROPUESTA = parada('p:pdvC', 'Librería Ombú', 'San Martín 80, Villa María, Córdoba', -32.41, -63.24, mov('C', '90033', 'Librería Ombú', 'Cuaderno A5', 60),
  { interior: { km: 520 }, expreso_propuesto: { nombre: 'EXPRESO PRUEBA SUR', motivo: 'Según la agenda, lleva a Villa María.', horario: '8 a 15' },
    expreso_sin_probar: { nombre: 'EXPRESO NUEVO NORTE', motivo: 'Según la agenda, lleva a Villa María (Córdoba).', horario: '9 a 16', sin_probar: true } });
const RUTA = {
  fecha: DIA, paradas: [CERCA, LEJOS, PROPUESTA], llegan: [], retiran: [], guardada: false, choferes: ['Chofer Uno'], con_link: [], expresos: [], buscando: 0, puede_editar: true, vehiculos: [],
  rutas: [{ n: 1, chofer: null, base: 'roca', salida: 510, orden: ['p:pdvA'], a_mano: false, fin: 'igual', fin_otro: null }],
  bases: [{ id: 'roca', nombre: 'Depósito', direccion: 'General Roca 4250, Florida Oeste', lat: -34.5426, lng: -58.5151 }],
  interior_km: 70, expresos_libreta: [{ id: 1, nombre: 'EXPRESO PRUEBA SUR', direccion: 'Pergamino 3751, Villa Soldati, CABA' }],
};
const SEMANA = { hoy: DIA, desde: '2026-11-23', hasta: '2026-11-29', movimientos: [CERCA.movimientos[0], LEJOS.movimientos[0], PROPUESTA.movimientos[0]], notas: [], feriados: {}, dias: {}, sin_fecha: [], puede_editar: true, choferes: [], expresos: [], encargos: [], colgados: [] };

async function abrir(ancho, alto) {
  const page = await navegador.newPage({ viewport: { width: ancho, height: alto }, deviceScaleFactor: process.env.CAPTURAS ? 2 : 1 });
  const puestos = [];
  await page.route(/router\.project-osrm\.org|tile\.openstreetmap|basemaps|cartocdn/, (r) => r.abort());
  await page.route(/\/api\/cronograma\/ruta(\?|$)/, (r) => (r.request().method() === 'GET' ? r.fulfill({ json: RUTA }) : r.fulfill({ json: { ok: true } })));
  await page.route(/\/api\/cronograma\/direcciones/, (r) => r.fulfill({ json: { direcciones: {}, buscando: 0 } }));
  await page.route(/\/api\/cronograma\/(interior|expreso)/, (r) => { puestos.push({ a: r.request().url().split('/').pop(), ...JSON.parse(r.request().postData() ?? '{}') }); return r.fulfill({ json: { ok: true } }); });
  await page.route(/\/api\/cronograma\?/, (r) => r.fulfill({ json: SEMANA }));
  await page.goto(`${CRM}/cronograma?vista=ruta&dia=${DIA}`);
  await page.locator('.cr-interior').waitFor({ timeout: 20000 });
  return { page, puestos };
}

test('pantalla: las entregas al interior van en «Van por expreso», fuera del recorrido', opciones, async () => {
  const { page, puestos } = await abrir(1280, 900);
  try {
    const caja = page.locator('.cr-interior');
    const lejos = caja.locator('li[data-clave="p:pdvB"]'), propuesta = caja.locator('li[data-clave="p:pdvC"]');
    assert.match(await caja.innerText(), /Van por expreso/);
    assert.match(await caja.innerText(), /Cooperativa del Sur/);
    assert.match(await caja.innerText(), /560 km/);
    const lista = await page.locator('.cr-paradas').innerText();
    assert.match(lista, /Panadería La Espiga/, 'la del AMBA está en el recorrido');
    assert.doesNotMatch(lista, /Cooperativa del Sur/, 'la del interior no');
    // «Elegir expreso» ofrece los de la libreta.
    await lejos.getByRole('button', { name: 'Elegir expreso' }).click();
    await lejos.getByLabel('Expreso').click();
    await page.getByText('EXPRESO PRUEBA SUR').first().waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    // «Lo lleva el chofer».
    await lejos.getByRole('button', { name: 'Lo lleva el chofer' }).click();
    await page.waitForTimeout(300);
    assert.deepEqual(puestos, [{ a: 'interior', clave: 'p:pdvB', directo: true }]);
    // El expreso propuesto: dice por qué y cuándo recibe; «Mandar por …» lo elige.
    const texto = await propuesta.innerText();
    assert.match(texto, /Conviene\s+Expreso Prueba Sur/i);
    assert.match(texto, /lleva a Villa María/);
    assert.match(texto, /Recibe 8 a 15/);
    assert.equal(await propuesta.getByRole('button', { name: 'Elegir expreso' }).count(), 0, 'con propuesta el otro botón dice «Otro expreso»');
    await propuesta.getByRole('button', { name: /Mandar por/ }).click();
    await page.waitForTimeout(300);
    assert.deepEqual(puestos[1], { a: 'expreso', clave: 'p:pdvC', record_id: PROPUESTA.record_id, expreso: 'EXPRESO PRUEBA SUR' });
    // El que todavía no se usó va después, con la marca; «Usar este» lo elige.
    assert.match(texto, /También puede ir por\s+Expreso Nuevo Norte\s+Sin probar/i);
    assert.ok(texto.indexOf('Conviene') < texto.indexOf('También puede ir por'));
    if (process.env.CAPTURAS) await caja.screenshot({ path: `${process.env.CAPTURAS}/compu.png` });
    await propuesta.getByRole('button', { name: 'Usar este' }).click();
    await page.waitForTimeout(300);
    assert.equal(puestos[2].expreso, 'EXPRESO NUEVO NORTE');
  } finally { await page.close(); }
});

test('pantalla: «Van por expreso» entra en el celular sin salirse a lo ancho', opciones, async () => {
  const { page } = await abrir(390, 844);
  try {
    const ancho = await page.evaluate(() => { const c = document.querySelector('.cr-interior'); return c ? c.scrollWidth - c.clientWidth : -1; });
    assert.ok(ancho <= 1, `la caja se sale ${ancho}px`);
    if (process.env.CAPTURAS) await page.locator('.cr-interior').screenshot({ path: `${process.env.CAPTURAS}/celular.png` });
  } finally { await page.close(); }
});

test.after(async () => { await navegador?.close(); });
