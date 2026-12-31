// Pantalla de la marca en un negocio, un contacto y la empresa (docs/MARCAS.md, parte 2). Con CAPTURAS=<carpeta> guarda las imágenes. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', RUN = Date.now().toString(36), FOTOS = process.env.CAPTURAS;
const nom = (n) => (FOTOS ? n : `${n} ${RUN}`);
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(() => browser?.close());
const api = async (method, path, body) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: fd || !body ? {} : { 'content-type': 'application/json' }, body: fd || !body ? body : JSON.stringify(body) });
  const d = await r.json(); assert.ok(r.ok, `${method} ${path}: ${JSON.stringify(d)}`); return d;
};

test('la marca en negocios, contactos y empresa', browser ? {} : { skip: 'sin Chromium' }, async () => {
  const yo = await api('POST', '/users', { email: `mora2.${RUN}@formas.ar`, name: 'Mora Inventada', role: 'member', profile: 'comercial' });
  const crear = (t, props, ...con) => api('POST', `/records/${t}`, { props: { ...props, owner_id: yo.id }, associations: con.map((x) => x.id) });
  const e = await crear('company', { name: nom('Grupo Lunaria') });
  const { marcas } = await api('POST', `/records/company/${e.id}/marcas`, { agregar: ['Solarix', 'Brumal', 'Ostral'] });
  const de = (n) => marcas.find((m) => m.nombre === n);
  const caro = await crear('contact', { firstname: 'Carolina', lastname: 'Inventada', origen_del_contacto: 'Llamada entrante', jobtitle: 'Marketing Solarix', email: `caro.${RUN}@lunaria.example` }, e);
  const neg = await crear('deal', { dealname: nom('Gorras Solarix verano'), amount: 1850000 }, e, caro);
  for (const n of ['Tazas Brumal aniversario', 'Mochilas Brumal', 'Remeras Ostral evento', 'Lapiceras']) await crear('deal', { dealname: nom(n), amount: 640000 }, e);
  await crear('contact', { firstname: 'Tomás', lastname: 'Ficticio', origen_del_contacto: 'Llamada entrante', jobtitle: 'Compras Ostral' }, e);
  const errores = [];
  const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': yo.email } });
  p.setDefaultTimeout(15000); p.on('pageerror', (x) => errores.push(x.message));
  if (FOTOS) {
    await p.setContent('<body style="margin:0"><div style="width:600px;height:200px"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100" width="600" height="200"><circle cx="50" cy="50" r="30" fill="#d9540b"/><text x="104" y="66" font-family="sans-serif" font-weight="800" font-size="44" fill="#d9540b">Solarix</text></svg></div>');
    const fd = new FormData(); fd.append('foto', new File([await p.locator('div').screenshot({ omitBackground: true })], 'm.png', { type: 'image/png' })); await api('POST', `/marcas/${de('Solarix').id}/imagen`, fd);
  }
  const foto = async (n, x = p) => { if (FOTOS) { await x.waitForTimeout(700); await x.screenshot({ path: `${FOTOS}/${n}.png` }); } };
  const marca = (x) => x.getByRole('group', { name: 'Marca del cliente' });

  await p.goto(`${CRM}/deals/${neg.id}`);
  await marca(p).getByText('Por el nombre').waitFor();
  await foto('p2-1-negocio-sugerida');
  await marca(p).getByRole('button', { name: 'Sí' }).click();
  await marca(p).getByRole('button', { name: 'Sí' }).waitFor({ state: 'detached' });
  assert.equal((await api('GET', `/records/deal/${neg.id}`)).record.props.marcas, 'Solarix');
  await foto('p2-2-negocio-confirmada');
  // Otra marca más, desde el menú.
  await marca(p).getByTitle('De qué marca del cliente es').click();
  await p.getByRole('menuitem', { name: 'Ostral' }).click();
  await marca(p).getByText('Ostral').waitFor();
  await marca(p).getByTitle('De qué marca del cliente es').click();
  await p.getByRole('menuitem', { name: 'Quitar Ostral' }).click();
  await marca(p).getByText('Ostral').waitFor({ state: 'detached' });

  await p.goto(`${CRM}/contacts/${caro.id}`);
  await marca(p).getByText('Por su cargo').waitFor();
  await marca(p).getByRole('button', { name: 'Sí' }).click();
  await marca(p).getByRole('button', { name: 'Sí' }).waitFor({ state: 'detached' });

  // En la empresa: ordenar lo anterior y ver lo de cada marca.
  await p.goto(`${CRM}/companies/${e.id}`);
  await p.locator('.centro-tabs').getByRole('button', { name: 'Marcas' }).click();
  await p.getByRole('button', { name: 'Revisarlos' }).click();
  const cuadro = p.getByRole('dialog', { name: 'Ordenar lo anterior' });
  await cuadro.getByRole('checkbox', { name: /Mochilas Brumal/ }).uncheck();
  await foto('p2-3-ordenar');
  await cuadro.getByRole('button', { name: 'Confirmar los 3' }).click();
  await cuadro.waitFor({ state: 'detached' });
  const sec = p.getByRole('region', { name: 'Brumal', exact: true });
  await sec.getByRole('button', { name: /^Negocios 1/ }).click();
  await sec.getByRole('link', { name: /Tazas Brumal/ }).waitFor();
  assert.equal(await sec.getByRole('link', { name: /Mochilas/ }).count(), 0);
  await p.getByRole('region', { name: 'Solarix', exact: true }).getByRole('button', { name: /^Contactos 1/ }).click();
  await p.getByRole('region', { name: 'Solarix', exact: true }).getByRole('link', { name: /Carolina/ }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Revisarlos' }).count(), 0);
  await foto('p2-4-empresa');

  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': yo.email } });
  m.on('pageerror', (x) => errores.push(x.message));
  for (const [ruta, n] of [[`deals/${neg.id}`, 'p2-5-celular-negocio'], [`contacts/${caro.id}`, 'p2-6-celular-contacto'], [`companies/${e.id}`, null]]) {
    await m.goto(`${CRM}/${ruta}`);
    await (n ? marca(m) : m.getByRole('region', { name: 'Brumal', exact: true })).waitFor();
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${ruta} no se desborda`);
    if (n) await foto(n, m);
  }
  assert.deepEqual(errores, []);
});
