// Prueba de PANTALLA de los destinos de un expreso (Rodrigo 22/12/2026: «lo de a qué ciudades va cada uno en el listado
// de expresos deberían poder elegirlo, por provincia y localidad»). En la ficha de un expreso de la libreta controla:
// - que lo cargado antes se vea en chips: la provincia entera, la localidad con su provincia y, marcado, lo que se
//   escribió a mano y no está en el listado;
// - que el buscador encuentre provincias y localidades sin tildes, con la provincia al lado, y que Enter agregue;
// - que la × saque un chip y que al guardar vaya la lista de {provincia, localidad} sin lo que no está en el listado;
// - que la marca «Sin probar» se vea y se pueda sacar;
// - que en el celular los chips no se salgan a lo ancho.
//
// La libreta se inventa con page.route. Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium
// se saltea, salvo en CI. Datos inventados.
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

const EXPRESO = {
  id: 501, nombre: 'EXPRESO PRUEBA SUR', sucursal: null, tipo: 'expreso', tipo_origen: 'manual', grupo_id: null, company_id: null, empresa: null,
  direccion: 'Pergamino 3751', localidad: 'Villa Soldati', provincia: 'Ciudad Autónoma de Buenos Aires', codigo_postal: null, zona: null,
  completa: 'Pergamino 3751, Villa Soldati, CABA', place_id: null, lat: -34.66, lng: -58.44, mapa: 'ok', punto_manual: false,
  horario: '8 a 15', contacto: null, telefono: null, whatsapp: null, email: null, observaciones: null,
  destinos: [{ provincia: 'Córdoba', localidad: null }, { provincia: 'Entre Ríos', localidad: 'Gualeguaychú' }, { provincia: null, localidad: 'Zona Núcleo' }],
  sin_probar: true,
  viajes: { seis: 2, total: 9, ultimo: '2026-12-10', proximo: null }, origen: 'hub', editado: true, faltan: [],
  ia_estado: null, ia_nota: null, ia_antes: null, ia_sugerida: null, puede_editar: true, puede_borrar: true,
};
const LIBRETA = { total: 1, organiza: true, ia: false, maps: false, copia: { at: 0, filas: 0, error: null },
  resumen: { en_mapa: 1, completos: 1, sin_buscar: 0, para_revisar: 0 }, grupos: [], sugeridos: [], destinos: [EXPRESO] };

async function abrir(ancho, alto) {
  const page = await navegador.newPage({ viewport: { width: ancho, height: alto } });
  const guardados = [];
  await page.route(/tile\.openstreetmap|basemaps|cartocdn/, (r) => r.abort());
  await page.route(/\/api\/recorridos\/libreta(\/\d+)?(\?|$)/, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: LIBRETA });
    guardados.push(JSON.parse(r.request().postData() ?? '{}'));
    return r.fulfill({ json: { id: EXPRESO.id } });
  });
  await page.goto(`${CRM}/recorridos?tab=destinos`);
  await page.getByRole('button', { name: /EXPRESO PRUEBA SUR|Expreso Prueba Sur/ }).first().click({ timeout: 20000 });
  await page.locator('.dx').waitFor({ timeout: 10000 });
  return { page, guardados };
}

test('pantalla: los destinos de un expreso se eligen por provincia y localidad', opciones, async () => {
  const { page, guardados } = await abrir(1280, 900);
  try {
    const chips = page.locator('.dx-chip');
    assert.equal(await chips.count(), 3);
    assert.match(await chips.nth(0).innerText(), /Córdoba\s*toda la provincia/);
    assert.match(await chips.nth(1).innerText(), /Gualeguaychú\s*Entre Ríos/);
    assert.match(await page.locator('.dx-chip.fuera').innerText(), /Zona Núcleo/);
    assert.ok(await page.locator('.dx-aviso').isVisible(), 'avisa que lo escrito a mano se saca al guardar');
    // Una localidad, sin tildes: aparece con su provincia; Enter la agrega.
    const buscar = page.getByRole('combobox', { name: 'Agregar provincia o localidad' });
    await buscar.fill('rio cuarto');
    const opcion = page.getByRole('option', { name: /Río Cuarto\s*Córdoba/ });
    // Río Cuarto está en Córdoba, que ya va entera: se ve apagada, dice por qué y no se agrega.
    assert.equal(await opcion.getAttribute('aria-disabled'), 'true');
    assert.match(await opcion.innerText(), /Ya va con toda la provincia/);
    await buscar.press('Enter');
    assert.equal(await chips.count(), 3);
    await buscar.fill('santa ro');
    await page.getByRole('option', { name: /Santa Rosa\s*La Pampa/ }).first().waitFor();
    await page.getByRole('option', { name: /Santa Rosa\s*La Pampa/ }).first().click();
    assert.match(await chips.last().innerText(), /Santa Rosa\s*La Pampa/);
    // Una provincia entera.
    await buscar.fill('mendo');
    assert.match(await page.getByRole('option').first().innerText(), /Mendoza\s*Toda la provincia/);
    await buscar.press('Enter');
    assert.match(await chips.last().innerText(), /Mendoza\s*toda la provincia/);
    if (process.env.CAPTURAS) {
      await page.locator('.dx').scrollIntoViewIfNeeded();
      await page.locator('.modal, [role="dialog"]').first().screenshot({ path: `${process.env.CAPTURAS}/destinos-expreso.png` });
      await buscar.fill('villa mar');
      await page.getByRole('option').first().waitFor();
      await page.waitForTimeout(400);
      await page.locator('.modal, [role="dialog"]').first().screenshot({ path: `${process.env.CAPTURAS}/destinos-expreso-buscar.png` });
      await buscar.fill('');
    }
    // La marca «Sin probar» se saca con la casilla.
    const marca = page.getByRole('checkbox', { name: /^Sin probar/ });
    assert.ok(await marca.isChecked());
    await marca.uncheck();
    // La × saca un chip.
    await page.getByRole('button', { name: 'Sacar Gualeguaychú' }).click();
    assert.equal(await page.getByRole('button', { name: 'Sacar Gualeguaychú' }).count(), 0);
    await page.getByRole('button', { name: /^Guardar/ }).last().click();
    await page.waitForTimeout(400);
    assert.equal(guardados.length, 1, 'se guardó una vez');
    assert.equal(guardados[0].sin_probar, false, 'sacar la marca «Sin probar» viaja como false');
    assert.deepEqual(guardados[0].destinos, [
      { provincia: 'Córdoba', localidad: null }, { provincia: 'La Pampa', localidad: 'Santa Rosa' }, { provincia: 'Mendoza', localidad: null },
    ], 'sin lo que no está en el listado');
  } finally { await page.close(); }
});

test('pantalla: los destinos de un expreso entran en el celular', opciones, async () => {
  const { page } = await abrir(390, 844);
  try {
    const ancho = await page.evaluate(() => document.documentElement.clientWidth);
    for (const caja of await page.locator('.dx-chip, .dx input').all()) {
      const b = await caja.boundingBox();
      assert.ok(b && b.x >= 0 && b.x + b.width <= ancho + 1, `se sale a lo ancho: ${JSON.stringify(b)}`);
    }
  } finally { await page.close(); }
});

test.after(() => navegador?.close());
