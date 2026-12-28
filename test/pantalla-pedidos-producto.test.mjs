// Prueba de PANTALLA de buscar pedidos por producto (idea de Lara, 23/12/2026; web/src/productoBuscado.tsx), con datos inventados:
// - en el tablero y en la lista, buscar «mochila» deja los pedidos que llevan una y se ve cuál es: resaltada si los productos
//   están a la vista, o en un renglón «Lleva …» si están colapsados o si coincidió el SKU;
// - los totales de la barra de abajo son los de la búsqueda, y en el celular también anda.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase as sql } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

const COLORES = ['#2f5d8a', '#8a5a2f', '#3f7a4f', '#7a3f6b', '#44525e'];
const ETAPAS = ['4b27b500-f031-4927-9811-68a0b525cbae', '1237498996'];
const PEDIDOS = [
  { cliente: 'Lácteos del Sur', etapa: 0, prods: ['Botella térmica 750 ml', 'Mochila Urbana Negra', 'Cuaderno A5 tapa dura'] },
  { cliente: 'Andes Energía', etapa: 1, prods: ['Mochila Porta Notebook', 'Mochila Urbana Negra'] },
  { cliente: 'Café del Puerto', etapa: 1, prods: ['Vaso térmico', 'Posavasos', 'Bolsa de lienzo', 'Taza cerámica', 'Llavero', 'Mochila Plegable'] },
  { cliente: 'Estudio Norte', etapa: 0, prods: ['Taza cerámica', 'Llavero'] },
];

test('buscar un producto en Pedidos: tablero, lista y celular', opciones, async (t) => {
  const post = async (ruta, body) => { const res = await fetch(`${CRM}/api${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.equal(res.status, 201, ruta); return res.json(); };
  const vera = await post('/users', { email: `vera-busca.${RUN}@formas.ar`, name: 'Vera Busca', role: 'member', profile: 'comercial' });
  t.after(() => Promise.all(PEDIDOS.filter((x) => x.id).map((x) => fetch(`${CRM}/api/records/order/${x.id}`, { method: 'DELETE' }))));
  const base = 1400000 + Math.floor(Math.random() * 90000);
  for (const [i, x] of PEDIDOS.entries()) {
    x.nombre = `PDV ${base + i} · ${x.cliente}`;
    x.id = (await post('/records/order', { props: { hs_order_name: x.nombre, pdv_finnegans: String(base + i), owner_id: vera.id, unidad_de_negocio: 'FORMAS SHOP',
      hs_pipeline_stage: ETAPAS[x.etapa], hs_total_price: 1250000 * (i + 1) } })).id;
    // El SKU lleva la marca de esta corrida: buscarla deja solo estos pedidos.
    const cod = (j) => `SKU${RUN}${i}${j}`.toUpperCase();
    sql([`INSERT INTO products (code, name, image_url, checked_at) VALUES ${x.prods.map((n, j) => `('${cod(j)}', '${n}', 'https://fotos.invalid/${(i + j) % 5}.svg', '2999-01-01T00:00:00Z')`).join(', ')}`,
      `INSERT INTO line_items (record_id, position, code, quantity) VALUES ${x.prods.map((_, j) => `(${x.id}, ${j}, '${cod(j)}', ${(j + 1) * 50})`).join(', ')}`,
      `INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${x.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`].join('; '));
  }
  const [lacteos, andes, cafe, estudio] = PEDIDOS;
  const errores = [];
  const abrir = async (o) => {
    const p = await navegador.newPage({ deviceScaleFactor: process.env.CAPTURAS ? 2 : 1, ...o });
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errores.push(e.message));
    await p.route('https://fotos.invalid/**', (r) => r.fulfill({ contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#fff"/><rect x="11" y="7" width="18" height="26" rx="5" fill="${COLORES[Number(/(\d)\.svg/.exec(r.request().url())[1])]}"/></svg>` }));
    return p;
  };
  const foto = async (p, n) => { if (process.env.CAPTURAS) { await p.mouse.move(0, 0); await p.waitForTimeout(500); await p.screenshot({ path: `${process.env.CAPTURAS}/${n}.png` }); } };

  const p = await abrir({ viewport: { width: 1500, height: 900 } });
  const buscar = (q) => p.locator('.toolbar.vista .search input').fill(q);
  const marcas = (el) => el.locator('mark.busca-marca').allTextContents();
  await p.goto(`${CRM}/orders`);
  await p.getByRole('button', { name: 'Tablero', exact: true }).click();
  const tarjeta = (x) => p.locator('.board .card', { hasText: x.nombre });

  // Tablero, con los productos a la vista: resaltados, y el que no los lleva no está.
  await buscar('mochila');
  await tarjeta(andes).locator('mark.busca-marca').first().waitFor();
  assert.deepEqual(await marcas(tarjeta(andes)), ['Mochila', 'Mochila']);
  assert.equal(await tarjeta(andes).locator('.busca-lleva').count(), 0, 'si ya se ve, no se repite');
  assert.equal(await tarjeta(estudio).count(), 0);
  // El sexto producto queda en «+ 2 productos más»: lo dice el renglón.
  assert.match(await tarjeta(cafe).locator('.busca-lleva').textContent(), /Lleva Mochila Plegable/);
  await foto(p, '1-tablero');
  // Colapsados: el renglón, con cuántos más.
  await p.locator('.toolbar.vista').getByRole('button', { name: 'Colapsar productos', exact: true }).click();
  await tarjeta(andes).locator('.busca-lleva').waitFor();
  assert.match(await tarjeta(andes).locator('.busca-lleva').textContent(), /Lleva Mochila Porta Notebook\s*y 1 más/);
  await foto(p, '2-tablero-colapsado');

  // Lista: por SKU dice el SKU, y el total de abajo es el de la búsqueda.
  await p.getByRole('button', { name: 'Tabla', exact: true }).click();
  const fila = (x) => p.locator('table.grid tbody tr', { hasText: x.nombre }).first();
  await buscar(`sku${RUN}00`);
  await fila(andes).waitFor({ state: 'detached' });
  await fila(lacteos).locator('.busca-lleva').waitFor();
  assert.match(await fila(lacteos).locator('.busca-lleva').textContent(), new RegExp(`Lleva Botella térmica 750 ml · SKU${RUN}00`, 'i'));
  await p.locator('.barra-vista, .save-bar, footer').getByText('1 pedido').first().waitFor();
  await buscar('mochilas');
  await fila(andes).waitFor();
  await p.locator('tr.ped-art mark.busca-marca').first().waitFor();
  assert.equal(await fila(estudio).count(), 0);
  await foto(p, '3-lista');
  // Buscar un cliente no marca nada.
  await buscar(estudio.nombre);
  await fila(estudio).waitFor();
  await fila(andes).waitFor({ state: 'detached' });
  assert.equal(await p.locator('.busca-lleva, mark.busca-marca').count(), 0);

  const m = await abrir({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-dev-user': vera.email } });
  await m.goto(`${CRM}/orders?q=mochila`);
  await m.locator('.m-item', { hasText: lacteos.nombre }).locator('.busca-lleva').waitFor();
  assert.match(await m.locator('.m-item', { hasText: lacteos.nombre }).locator('.busca-lleva').textContent(), /Lleva Mochila Urbana Negra/);
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no se sale de costado');
  await foto(m, '4-celular');
  assert.deepEqual(errores, []);
});
