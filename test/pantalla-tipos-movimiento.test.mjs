// Prueba de PANTALLA: las entregas al cliente y los envíos al impresor no se confunden (Rodrigo 29/12/2026). Controla:
// - en «Hoy en el depósito», que Sale tenga dos bloques (cliente e impresor) y Entra otros dos, cada tarjeta en el suyo y
//   ninguna repetida, también en Atrasado, y que las flechas del teclado sigan el orden que se ve;
// - que la tarjeta abierta y el buscador de PDV digan qué movimiento es, con palabras;
// - que en el celular nada se salga a lo ancho;
// - en la app del chofer, que cada parada diga qué se hace, con las mismas palabras.
//
// Los movimientos se inventan con page.route. Necesita `npm run build` y `npm run dev` corriendo; sin Chromium se saltea,
// salvo en CI. Con CAPTURAS=carpeta guarda las capturas del PR. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CAPTURAS = process.env.CAPTURAS;
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
const foto = (p, nombre) => (CAPTURAS ? p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }) : null);

const HOY = '2026-12-29', AYER = '2026-12-28';
const QUE = { entrega: 'Entrega', egreso: 'Va al impresor', ingreso: 'Llega del proveedor', ingreso_impresor: 'Vuelve del impresor', retiro_proveedor: 'Lo trae nuestro chofer del proveedor', retiro_impresor: 'Lo trae nuestro chofer del impresor' };
const tarjeta = (pdv, tipo, cliente, lugar, chofer, mas = {}) => ({
  clave: `${mas.fecha ?? HOY}|${tipo}|${pdv}|${lugar ?? ''}`, sentido: tipo === 'entrega' || tipo === 'egreso' ? 'sale' : 'entra', tipo, que: QUE[tipo], fecha: HOY, hora: null, chofer, retira_en_formas: false,
  cliente, pdv, lugar, sitio: null, parte: null, unidad: null, evento: false, hecho: false, bultos: null, renglones: null, notas: [], avisos: [], comercial: null, responsables: [], pedido_id: null, chat: null,
  productos: [{ id: `${pdv}:${tipo}`, ids: [`${pdv}:${tipo}`], nombre: 'Botella térmica', cantidad: 120, talles: null, foto: null, listo: true, hecho: false, control: null, falta: null, np: null }], ...mas,
});
// Como las manda el servidor: por día y por chofer, con los dos tipos mezclados.
const TARJETAS = [
  tarjeta('90111', 'egreso', 'Clínica del Parque', 'Bordados Sur', 'Chofer Dos', { fecha: AYER }), tarjeta('90112', 'entrega', 'Vivero El Ceibo', null, 'Chofer Uno', { fecha: AYER }),
  tarjeta('90121', 'egreso', 'Clínica del Parque', 'Bordados Sur', 'Chofer Dos'), tarjeta('90122', 'entrega', 'Vivero El Ceibo', null, 'Chofer Dos'),
  tarjeta('90123', 'egreso', 'Estudio Lindero', 'Impresor Norte', 'Chofer Uno'), tarjeta('90124', 'entrega', 'Cooperativa Los Aromos', null, 'Chofer Uno'),
  tarjeta('90125', 'entrega', 'Transportes Ñandú', null, null, { retira_en_formas: true, que: 'Lo retira el cliente' }),
  tarjeta('90131', 'ingreso', 'Hotel Las Lomas', 'Textil Oeste', null), tarjeta('90132', 'ingreso_impresor', 'Librería Andén', 'Impresor Norte', null),
  tarjeta('90133', 'retiro_impresor', 'Estudio Lindero', 'Bordados Sur', 'Chofer Uno'),
];
const DIA = { hoy: HOY, motivos: ['Otro'], tarjetas: TARJETAS, dias: [[AYER, 'atrasado'], [HOY, 'hoy'], ['2026-12-30', 'manana']].map(([fecha, nombre]) => {
  const ts = TARJETAS.filter((t) => t.fecha === fecha), sale = ts.filter((t) => t.sentido === 'sale').length;
  return { fecha, nombre, sale, entra: ts.length - sale, pendientes: ts.length, total: ts.length, faltan: ts.length, problemas: 0 };
}) };

async function mesa(usuario, viewport, tema) {
  const ctx = await navegador.newContext({ viewport, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': usuario } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  await p.route('**/api/deposito/dia', (r) => r.fulfill({ json: DIA }));
  await p.route('**/api/deposito/buscar?*', (r) => r.fulfill({ json: { pdv: '90123', encontrado: true, cliente: 'Estudio Lindero', estado: 'en produccion', hoy: HOY, bultos: null, sin_fecha: [], tarjetas: TARJETAS.filter((t) => t.pdv === '90123') } }));
  await p.goto(`${CRM}/`);
  await p.locator('.dep-fila').first().waitFor();
  if (tema) { await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema); await p.waitForTimeout(400); }
  return p;
}
const bloques = (p) => p.locator('.dep-bloque').evaluateAll((bs) => bs.map((b) => [b.querySelector('.dep-bloque-t').textContent, ...[...b.querySelectorAll('.dep-fila-pdv-n')].map((x) => x.textContent)]));
const aLoAncho = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.dep-scroll, .dep-detalle')].every((e) => e.scrollWidth <= e.clientWidth + 1));

test('pantalla depósito: lo del cliente y lo del impresor, en bloques separados', opciones, async () => {
  const res = await fetch(`${CRM}/api/users`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `Mesa bloques ${RUN}`, role: 'member', perfiles: ['deposito'] }) });
  assert.ok(res.ok, `alta de la mesa: ${res.status}`);
  const { email } = await res.json();
  await Promise.all([['celular', { width: 390, height: 1000 }], ['compu', { width: 1200, height: 820 }], ['celular-oscuro', { width: 390, height: 1000 }, 'dark']].map(async ([nombre, viewport, tema]) => {
    const p = await mesa(email, viewport, tema);
    assert.deepEqual(await bloques(p), [['Entregas al cliente3', '90122', '90124', '90125'], ['Van al impresor2', '90121', '90123']], `${nombre}: Sale`);
    assert.ok(await aLoAncho(p), `${nombre}: la lista se sale a lo ancho`);
    await foto(p, `${nombre}-sale`);
    if (nombre === 'compu') {
      // Las flechas siguen lo que se ve: después de la última entrega viene lo del impresor.
      for (const pdv of ['90122', '90124', '90125', '90121']) {
        assert.equal(await p.locator('.dep-fila.on .dep-fila-pdv-n').innerText(), pdv, 'el orden de las flechas');
        await p.keyboard.press('ArrowDown');
      }
    }
    await p.locator('.dep-fila', { hasText: '90123' }).click();
    assert.equal((await p.locator('.dep-det .dep-mov').innerText()).trim(), 'Va al impresor', `${nombre}: la tarjeta abierta`);
    assert.match(await p.locator('.dep-det-titulo p').innerText(), /^Impresor Norte · PDV 90123$/);
    assert.ok(await aLoAncho(p), `${nombre}: la tarjeta se sale a lo ancho`);
    await foto(p, `${nombre}-abierta`);
    if (nombre !== 'compu') await p.locator('.dep-volver').click();
    await p.locator('.dep-sentido', { hasText: /entra/i }).click();
    assert.deepEqual(await bloques(p), [['Lo traen al depósito2', '90131', '90132'], ['Lo va a buscar nuestro chofer1', '90133']], `${nombre}: Entra`);
    await foto(p, `${nombre}-entra`);
    await p.locator('.dep-sentido', { hasText: /sale/i }).click();
    await p.locator('.dep-dia', { hasText: 'Atrasado' }).click();
    assert.deepEqual(await bloques(p), [['Entregas al cliente1', '90112'], ['Van al impresor1', '90111']], `${nombre}: Atrasado`);
    assert.match(await p.locator('.dep-bloque h3').first().innerText(), /lunes 28\/12 · chofer uno/i, `${nombre}: Atrasado dice el día`);
    // Buscando un PDV en todos los días no hay bloques: la fila dice qué es.
    await p.locator('#dep-buscar').fill('90123');
    assert.equal((await p.locator('.dep-pdv-todos .dep-mov').innerText()).trim(), 'Va al impresor', `${nombre}: el buscador de PDV`);
    await p.context().close();
  }));
});

test('pantalla chofer: cada parada dice si es una entrega o va al impresor', opciones, async () => {
  const m = (tipo, npdv) => ({ id: `${npdv}:${tipo}`, tipo, npdv, cliente: 'Estudio Lindero', articulo: 'Botella térmica', cantidad: 120, hecho: false });
  const parada = (clave, nombre, movimientos, mas = {}) => ({ clave, nombre, direccion: 'Calle Inventada 123, CABA', lat: null, lng: null, horario: null, fotos: 0, visita: null, expreso: null, lugar: null, movimientos, encargos: [], notas: [], ...mas });
  const recorridos = [{ n: 1, salida: 510, base: { nombre: 'Depósito', direccion: null, lat: null, lng: null }, fin: null, vuelve: true, paradas: [
    parada('a', 'Cooperativa Los Aromos', [m('entrega', '90124')]), parada('b', 'Impresor Norte', [m('egreso', '90123'), m('retiro_impresor', '90133')]),
    parada('c', 'Textil Oeste', [m('retiro_proveedor', '90140')]), parada('d', 'Expreso Prueba', [m('entrega', '90141')], { expreso: { guia: null, cliente: 'Vivero El Ceibo' } })] }];
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  const p = await ctx.newPage();
  await p.route(/\/hooks\/chofer\/api\//, (r) => { const u = r.request().url();
    return r.fulfill({ json: /\/ruta(\?|$)/.test(u) ? { fecha: HOY, recorridos } : u.endsWith('/yo') ? { nombre: 'Chofer Prueba' } : u.includes('/remitos') ? { remitos: [] } : {} }); });
  await p.goto(`${CRM}/hooks/chofer/#t=fcrm_${'0'.repeat(48)}`);
  await p.locator('.ruta-lista').waitFor({ timeout: 20000 });
  assert.deepEqual(await p.locator('.ruta-parada').evaluateAll((ps) => ps.map((x) => [...x.querySelectorAll('.ruta-mov')].map((s) => s.textContent))),
    [['Entrega al cliente'], ['Va al impresor', 'Retiro del impresor'], ['Retiro del proveedor'], ['Entrega por expreso']]);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'la lista se sale a lo ancho');
  await p.locator('.ruta-lista').scrollIntoViewIfNeeded();
  await foto(p, 'chofer-lista');
  await p.locator('.ruta-parada', { hasText: 'Impresor Norte' }).click();
  assert.deepEqual(await p.locator('.parada-tipos span').allInnerTexts(), ['Va al impresor', 'Retiro del impresor']);
  await p.waitForTimeout(400);
  await foto(p, 'chofer-parada');
  await ctx.close();
});
test.after(() => navegador?.close());
