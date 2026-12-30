// Pantalla de «Marcas» en la ficha de la empresa (docs/MARCAS.md): confirmar las propuestas de una vez, los logos de cada marca y la imagen en
// lugar del nombre. Con CAPTURAS=<carpeta> guarda las imágenes. Datos inventados; Drive simulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', RUN = Date.now().toString(36), FOTOS = process.env.CAPTURAS;
const nom = (n) => (FOTOS ? n : `${n} ${RUN}`);
let browser, g;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
before(async () => { g = await googleFalso(); });
after(async () => { await browser?.close(); await g.cerrar(); });
const api = async (method, path, body) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: fd || !body ? {} : { 'content-type': 'application/json' }, body: fd || !body ? body : JSON.stringify(body) });
  const d = await r.json(); assert.ok(r.ok, `${method} ${path}: ${JSON.stringify(d)}`); return d;
};
const dibujo = (texto, color, forma) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100" width="600" height="200"><g fill="${color}">${forma}</g><text x="104" y="66" font-family="sans-serif" font-weight="800" font-size="44" fill="${color}">${texto}</text></svg>`;
const FORMA = { sol: '<circle cx="50" cy="50" r="30"/>', rombo: '<path d="M50 14l36 36-36 36-36-36z"/>', barras: '<path d="M18 20h16v60H18zM42 34h16v46H42zM66 48h16v32H66z"/>' };
const trazos = (color, forma) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><g fill="${color}">${forma}<path d="M110 34h150v12H110zM110 56h100v12H110z"/></g></svg>`;

test('marcas de la empresa', browser ? {} : { skip: 'sin Chromium' }, async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'drive@formas.ar' });
  const yo = await api('POST', '/users', { email: `mora.${RUN}@formas.ar`, name: 'Mora Inventada', role: 'member', profile: 'comercial' });
  const e = await api('POST', '/records/company', { props: { name: nom('Grupo Lunaria'), owner_id: yo.id } });
  const otra = await api('POST', '/records/company', { props: { name: nom('Alimentos del Faro'), owner_id: yo.id } });
  await api('POST', `/records/company/${e.id}/marcas`, { proponer: ['Solarix', 'Brumal', 'Ostral', 'Showroom'], origen: 'En 4 negocios, 1 logo' });
  await api('POST', `/records/company/${otra.id}/marcas`, { proponer: ['Tamboril', 'Ferrana'], origen: 'En 3 negocios' });
  const logo = (nombre, svg, extra = {}) => { const fd = new FormData(); fd.append('archivo', new File([svg], nombre)); for (const [k, v] of Object.entries(extra)) fd.append(k, v); return api('POST', `/records/company/${e.id}/logos`, fd); };
  await logo('Lunaria.svg', trazos('#33424f', FORMA.barras), { etiqueta: 'Lunaria color' });
  const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': yo.email } });
  p.setDefaultTimeout(15000);
  const errores = []; p.on('pageerror', (x) => errores.push(x.message));
  const png = async (texto, color, forma) => {
    await p.setContent(`<body style="margin:0;background:transparent"><div style="width:600px;height:200px">${dibujo(texto, color, forma)}</div>`);
    return p.locator('div').screenshot({ omitBackground: true });
  };
  const [pngSol, pngBru] = [await png('Solarix', '#d9540b', FORMA.sol), await png('Brumal', '#ffffff', FORMA.rombo)];
  const foto = async (n, o = {}) => { if (FOTOS) { await p.waitForTimeout(600); await p.screenshot({ path: `${FOTOS}/${n}.png`, ...o }); } };

  // La lista para confirmar de una vez, desde Empresas.
  await p.goto(`${CRM}/companies`);
  await p.getByRole('button', { name: /^Marcas para confirmar/ }).click();
  const cuadro = p.getByRole('dialog', { name: 'Marcas para confirmar' });
  await cuadro.getByRole('link', { name: otra.name }).waitFor();
  await foto('1-para-confirmar');
  const deLaOtra = cuadro.locator('.marcas-confirmar', { hasText: otra.name });
  await deLaOtra.getByRole('button', { name: 'Confirmar las 2' }).click();
  await deLaOtra.waitFor({ state: 'detached' });
  assert.equal((await api('GET', `/records/company/${otra.id}/marcas`)).marcas.length, 2);

  // En la ficha: se destilda la que no es y se confirman las demás.
  await p.goto(`${CRM}/companies/${e.id}`);
  await p.locator('.centro-tabs').getByRole('button', { name: 'Marcas' }).click();
  await foto('2-ficha-propuestas');
  await p.getByRole('checkbox', { name: /Showroom/ }).uncheck();
  await p.getByRole('button', { name: 'Confirmar las 3' }).click();
  await p.getByRole('region', { name: 'Solarix' }).waitFor();
  const d = await api('GET', `/records/company/${e.id}/marcas`), de = (n) => d.marcas.find((m) => m.nombre === n);
  assert.deepEqual([d.marcas.map((m) => m.nombre), d.propuestas], [['Brumal', 'Ostral', 'Solarix'], []]);

  // La imagen de la marca reemplaza al nombre; la blanca va sobre oscuro.
  const seccion = (n) => p.getByRole('region', { name: n, exact: true });
  for (const [n, b] of [['Solarix', pngSol], ['Brumal', pngBru]]) {
    await seccion(n).locator('.marca-cab input[type=file]').setInputFiles({ name: `${n}.png`, mimeType: 'image/png', buffer: b });
    await seccion(n).getByRole('img', { name: n }).waitFor();
    assert.equal(await seccion(n).locator('.marca-cab .marca-nombre').count(), 0, 'se ve la imagen y no el nombre');
  }
  await p.waitForFunction(() => document.querySelectorAll('.marcas .marca-img.oscura').length === 1);
  await seccion('Solarix').locator('.marca-subir ~ input, .logo-grilla input[type=file]').first().setInputFiles({ name: 'Solarix color.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(trazos('#d9540b', FORMA.sol)) });
  await seccion('Solarix').locator('.logo-op-nombre', { hasText: 'Solarix color' }).waitFor();
  await logo('Solarix negativo.svg', trazos('#222222', FORMA.sol), { marca_id: de('Solarix').id });
  await logo('Brumal color.svg', trazos('#2f5fa8', FORMA.rombo), { marca_id: de('Brumal').id });
  await p.reload();
  await seccion('Solarix').locator('.logo-op-nombre').nth(1).waitFor();
  await foto('3-ficha-marcas');
  // Un logo general pasa a una marca desde su cuadro.
  await seccion('Logos generales').locator('.logo-op-btn').click();
  await p.getByRole('dialog').locator('.field', { hasText: 'Marca' }).locator('button, select').first().waitFor();
  await foto('4-logo');
  await p.keyboard.press('Escape');

  // En un negocio: el cuadro para elegir va por marca, con la que nombra el negocio primero y sin nada aplicado.
  const neg = await api('POST', '/records/deal', { props: { dealname: nom('Gorras Solarix'), owner_id: yo.id }, associations: [e.id] });
  const r = await api('GET', `/records/deal/${neg.id}/logos`);
  assert.deepEqual([r.logos.find((l) => l.id === r.sugerido_id).marca_id, r.elegidos], [de('Solarix').id, []]);
  if (FOTOS) {
    await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.goto(`${CRM}/companies/${e.id}`); await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await seccion('Solarix').waitFor(); await foto('5-oscuro');
  }
  await p.close();
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': yo.email } });
  m.on('pageerror', (x) => errores.push(x.message));
  await m.goto(`${CRM}/companies/${e.id}`);
  const sec = m.getByRole('region', { name: 'Marcas', exact: true });
  await sec.getByRole('img', { name: 'Solarix' }).waitFor();
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no se desborda en el celular');
  if (FOTOS) { await sec.scrollIntoViewIfNeeded(); await m.waitForTimeout(600); await m.screenshot({ path: `${FOTOS}/6-celular.png` }); }
  assert.deepEqual(errores, []);
});
