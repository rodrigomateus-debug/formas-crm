// Pantalla de los productos cotizados: la tarjeta del tablero de Negocios, la ficha, la vista previa y el celular, antes y
// después del pedido. Con CAPTURAS=<carpeta> guarda las imágenes. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const U = RUN.toUpperCase();
const CAPTURAS = process.env.CAPTURAS;
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(() => browser?.close());
const call = async (method, path, body, headers = {}) => (await fetch(`${CRM}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })).json();
const dibujo = (color, forma) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#fff"/><g fill="${color}">${forma}</g></svg>`)}`;

test('productos cotizados en la pantalla', browser ? {} : { skip: 'sin Chromium' }, async () => {
  const mail = `carla.cz.${RUN}@formas.ar`;
  const api = (m, p, b, u = mail) => call(m, `/api${p}`, b, u ? { 'x-dev-user': u } : {});
  await api('POST', '/users', { email: mail, name: 'Carla Ríos', profile: 'comercial', role: 'member' }, null);
  const { clave } = await api('POST', '/stp/claves', { nombre: 'formas.shop' }, null);
  const manda = (id, negocio, productos) => call('POST', '/hooks/stp/cotizaciones', { id: `${RUN}-${id}`, numero: id, comercial: mail, negocio, cliente: 'Café del Puerto', link: 'https://formas.shop/app/order-cotization/detail/1',
    productos: productos.map(([nombre, sku, ...cant]) => ({ nombre, sku, opciones: cant.map((cantidad) => ({ cantidad, precio_unitario: 9800 })) })) }, { authorization: `Bearer ${clave}` });
  const P = [['Botella térmica 500 ml', `BOT${U}`, 30, 100, 200], ['Cuaderno A5 tapa dura', `CUA${U}`, 50, 100], ['Mochila urbana gris', `MOC${U}`, 50], ['Bolso de lona a medida', null, 100], ['Taza enlozada', `TAZ${U}`, 100, 300], ['Lapicera metálica', `LAP${U}`, 500]];
  const F = [dibujo('#2563eb', '<rect x="30" y="8" width="20" height="10"/><rect x="25" y="20" width="30" height="52" rx="6"/>'), dibujo('#b45309', '<rect x="18" y="10" width="44" height="60" rx="3"/>'), dibujo('#64748b', '<rect x="16" y="18" width="48" height="54" rx="12"/><rect x="30" y="8" width="20" height="8"/>'), null,
    dibujo('#dc2626', '<rect x="16" y="24" width="40" height="40" rx="5"/><rect x="58" y="32" width="8" height="20" rx="4"/>'), dibujo('#111827', '<rect x="36" y="8" width="8" height="64" rx="4"/>')];
  enLaBase(`INSERT INTO stp_imagenes (pedido, sku, image_url) VALUES ${P.map(([, sku], i) => (sku ? `('', '${sku}', '${F[i]}')` : null)).filter(Boolean).join(', ')}`);
  const emp = await api('POST', '/records/company', { props: { name: 'Café del Puerto' } });
  const crear = async (n) => (await api('POST', '/records/deal', { props: { dealname: `${n}${CAPTURAS ? '' : ` ${RUN}`}`, amount: 1680000 }, associations: [emp.id] })).id;
  const abierto = await crear('Café del Puerto - Botellas'), vendido = await crear('Café del Puerto - Regalos');
  for (const id of [abierto, vendido]) await manda(`${id}`, id, P);
  const ped = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN}` }, associations: [vendido] }, null);
  enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, 0, 'BOT${U}', 'Botella térmica 500 ml', 100), (${ped.id}, 1, 'PICPS_GE_${U}', 'Bolso lona cruda', 100), (${ped.id}, 2, 'TAZ${U}', 'Taza enlozada', 100), (${ped.id}, 3, 'LLA${U}', 'Llavero', 100)`);

  const abrir = async (ancho = 1440, alto = 900, oscuro = false) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': mail }, colorScheme: oscuro ? 'dark' : 'light' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    p.errores = [];
    p.on('pageerror', (e) => p.errores.push(e.message));
    return p;
  };
  const foto = async (l, nombre) => { if (CAPTURAS) { await new Promise((r) => setTimeout(r, 400)); await l.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
  const entra = (l) => l.evaluate((e) => e.scrollWidth <= e.clientWidth);

  // El tablero: abiertas como en Pedidos, 4 y el resto con un botón; colapsadas, 3 fotos y «+N».
  const p = await abrir();
  await p.goto(`${CRM}/deals?view=board`);
  const card = (id) => p.locator('.card', { has: p.locator(`a[href$="/deals/${id}"]`) });
  await card(abierto).getByText('6 productos cotizados').waitFor();
  assert.equal(await card(abierto).locator('.prod-hijo').count(), 4);
  await foto(p, '1-tablero');
  await card(abierto).getByRole('button', { name: '+ 2 productos más' }).click();
  assert.equal(await card(abierto).locator('.prod-hijo').count(), 6);
  await p.getByRole('button', { name: 'Colapsar productos' }).click();
  assert.equal(await card(abierto).locator('.card-fotos img').count(), 3);
  await card(abierto).getByText('+3', { exact: true }).waitFor();
  assert.match(p.url(), /deals(\?|$)/, 'tocar los productos no abre el negocio');
  await foto(p, '2-tablero-colapsado');

  // La vista previa: 3 y el resto a pedido.
  await card(vendido).locator('a.t').click();
  const previa = p.locator('.drawer .assoc-card', { hasText: 'Productos cotizados' });
  await previa.getByText('Mostrar los 6 productos').waitFor();
  assert.equal(await previa.locator('.cotizado').count(), 3);
  await foto(p, '3-vista-previa');

  // La ficha: qué se vendió, y lo dudoso se contesta ahí.
  await p.goto(`${CRM}/deals/${vendido}`);
  const f = p.locator('aside .assoc-card', { hasText: 'Productos cotizados' });
  await f.getByText('En el pedido figura «Bolso lona cruda»').waitFor();
  assert.equal(await f.getByText('Vendido', { exact: true }).count(), 2);
  assert.match(await f.innerText(), /En el pedido, sin cotizar: Bolso lona cruda, Llavero/);
  await f.scrollIntoViewIfNeeded();
  await f.getByRole('button', { name: 'Mostrar los 6 productos' }).click();
  assert.equal(await f.getByText('No vendido', { exact: true }).count(), 3);
  assert.ok(await entra(f));
  await foto(f, '4-ficha');
  const o = await abrir(1440, 900, true);
  await o.goto(`${CRM}/deals/${vendido}`);
  await o.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const fo = o.locator('aside .assoc-card', { hasText: 'Productos cotizados' });
  await fo.getByText('En el pedido figura').waitFor();
  await foto(fo, '5-ficha-oscuro');
  await o.context().close();
  await f.getByRole('button', { name: 'Sí, se vendió' }).click();
  await f.getByText('En el pedido figura').waitFor({ state: 'detached' });
  assert.equal(await f.getByText('Vendido', { exact: true }).count(), 3);
  await f.getByRole('button', { name: 'Más de Bolso de lona a medida' }).click();
  await p.getByText('Volver a lo que dice el pedido').click();
  await f.getByText('En el pedido figura').waitFor();
  assert.deepEqual(p.errores, []);

  const m = await abrir(390, 844);
  await m.goto(`${CRM}/deals/${vendido}`);
  const fm = m.locator('.cot-movil', { hasText: 'Productos cotizados' });
  await fm.getByText('En el pedido figura').waitFor();
  assert.ok(await entra(fm), 'nada se sale en el celular');
  await foto(fm, '6-celular');
  assert.deepEqual(m.errores, []);
});
