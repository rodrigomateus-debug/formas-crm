// Prueba de PANTALLA de la app del chofer: «Despachar en el expreso» (Rodrigo 21/12/2026: «tuviste en cuenta para los
// expresos lo que ven los choferes, que tienen que ir a despachar al expreso… estaría bueno que ahí tomemos el número de
// seguimiento directamente, quizás de la foto del chofer»). Con dos entregas al mismo expreso juntas en una parada
// («v:…»), controla:
// - que la lista diga «Despachar 2 envíos» con los dos clientes;
// - que la parada muestre cada envío con su guía (la leída de la foto) o «Falta la foto de la guía»;
// - que «Despaché todo» no se pueda tocar hasta tener las dos guías;
// - que «Escribir el número» mande POST /ruta/guia con la clave de ese envío;
// - que en el celular no se salga a lo ancho.
//
// El recorrido se inventa con page.route (no hace falta ClickUp). Necesita `npm run build` y `npm run dev` corriendo.
// Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const mov = (id, npdv, articulo, cantidad) => ({ id: `${id}:entrega`, tipo: 'entrega', npdv, cliente: null, articulo, cantidad, hecho: false });
function recorrido(guiaB) {
  return [{
    n: 1, salida: 510, base: { nombre: 'Depósito', direccion: 'General Roca 4250, Florida Oeste', lat: -34.5426, lng: -58.5151 }, fin: null, vuelve: true,
    paradas: [{
      clave: 'v:p:pdvA|p:pdvB', nombre: 'Expreso Prueba Sur', direccion: 'Pergamino 3751, Villa Soldati, CABA', lat: -34.66, lng: -58.44, horario: null, fotos: 1, visita: null,
      expreso: { guia: null, cliente: 'Cooperativa del Sur, Librería Ombú' }, lugar: { horario: '8 a 15', telefono: null, contacto: null, observaciones: null },
      movimientos: [mov('A', '90022', 'Mochila Andes', 25), mov('B', '90033', 'Cuaderno A5', 60)], encargos: [], notas: [],
      envios: [{ clave: 'p:pdvA', cliente: 'Cooperativa del Sur', pdvs: ['90022'], guia: '0012-345', fotos: 1 }, { clave: 'p:pdvB', cliente: 'Librería Ombú', pdvs: ['90033'], guia: guiaB, fotos: 0 }],
    }],
  }];
}

async function abrir(ancho, alto) {
  const page = await navegador.newPage({ viewport: { width: ancho, height: alto } });
  const guias = [];
  let guiaB = null;
  await page.route(/\/hooks\/chofer\/api\//, (r) => {
    const u = r.request().url();
    if (u.endsWith('/ruta/guia')) { const b = JSON.parse(r.request().postData() ?? '{}'); guias.push(b); if (b.clave === 'p:pdvB') guiaB = b.guia; return r.fulfill({ json: { ok: true, guia: b.guia } }); }
    if (/\/ruta(\?|$)/.test(u)) return r.fulfill({ json: { fecha: '2026-12-21', recorridos: recorrido(guiaB) } });
    if (u.endsWith('/yo')) return r.fulfill({ json: { nombre: 'Chofer Prueba' } });
    if (u.includes('/remitos')) return r.fulfill({ json: { remitos: [] } });
    return r.fulfill({ json: {} });
  });
  await page.route(/router\.project-osrm\.org|tile\.openstreetmap|basemaps|cartocdn/, (r) => r.abort());
  await page.goto(`${CRM}/hooks/chofer/#t=fcrm_${'0'.repeat(48)}`);
  await page.locator('.ruta-lista').waitFor({ timeout: 20000 });
  return { page, guias };
}

test('pantalla chofer: dos entregas al mismo expreso son una parada, con la guía de cada envío', opciones, async () => {
  const { page, guias } = await abrir(390, 844);
  try {
    assert.match(await page.locator('.ruta-lista').innerText(), /Despachar 2 envíos: Cooperativa del Sur, Librería Ombú/);
    await page.locator('.ruta-parada').first().click();
    const pantalla = page.locator('.parada-pantalla');
    await pantalla.waitFor();
    if (process.env.CAPTURAS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.CAPTURAS}/chofer-inicio.png` }); }
    const envios = pantalla.locator('.parada-envios li');
    // El «Parada 1 de 1» del encabezado sigue claro sobre el azul (22/12: un estilo de la lista lo había pisado).
    assert.equal(await pantalla.locator('.parada-cab .parada-cuenta').evaluate((x) => getComputedStyle(x).color === getComputedStyle(x.parentElement).color), true);
    assert.equal(await envios.count(), 2);
    assert.match(await envios.nth(0).innerText(), /Guía 0012-345/);
    assert.match(await envios.nth(1).innerText(), /Falta la foto de la guía/);
    const listo = pantalla.getByRole('button', { name: /Falta la guía de un envío/ });
    assert.equal(await listo.isDisabled(), true, 'no se marca sin todas las guías');
    if (process.env.CAPTURAS) { await envios.nth(1).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.CAPTURAS}/chofer-pendiente.png` }); }
    // El número a mano.
    await envios.nth(1).getByRole('button', { name: 'Escribir el número' }).click();
    await envios.nth(1).getByLabel('Número de guía de Librería Ombú').fill('B-778899');
    await envios.nth(1).getByRole('button', { name: 'Guardar' }).click();
    await pantalla.getByRole('button', { name: 'Despaché todo' }).waitFor({ timeout: 5000 });
    assert.deepEqual(guias, [{ clave: 'p:pdvB', guia: 'B-778899' }]);
    assert.match(await envios.nth(1).innerText(), /Guía B-778899/);
    const sale = await page.evaluate(() => { const c = document.querySelector('.parada-cuerpo'); return c ? c.scrollWidth - c.clientWidth : -1; });
    assert.ok(sale <= 1, `se sale ${sale}px`);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/chofer.png` });
  } finally { await page.close(); }
});

test.after(async () => { await navegador?.close(); });
