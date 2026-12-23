// La ficha real y la versión celular, con renglones ficticios. Ninguna consulta a Finnegans ni a Drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }

test('Productos del pedido agrupa talles, separa servicios y conserva los permisos al cambiar de ancho', { skip: !browser }, async (t) => {
  t.after(() => browser.close());
  const nombre = 'Panel' + Date.now().toString(36);
  const pedido = await (await fetch(CRM + '/api/records/order', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ props: { hs_order_name: nombre } }),
  })).json();
  assert.ok(pedido.id);
  const p = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  p.setDefaultTimeout(12000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  const panel = p.locator('.productos-pedido');
  const prenda = ['S', 'M', 'L'].map((talle, i) => {
    const quantity = [12, 22, 16][i];
    return { grupo: 'negra', talle, code: 'POLO-' + talle, sku: 'POLO', name: 'Chomba ' + talle, quantity,
      unit_price: 30100, subtotal: quantity * 30100, currency: 'ARS', discount: 0, status: 'Pedido al proveedor', status_color: '#2989dc',
      asignados: [{ id: 100, nombre: 'Julia', foto: null, user_id: null }], oc: [{ nombre: 'Compra', numero: 'OC 1001', url: 'https://example.test/oc' }] };
  });
  let datos = { items: prenda, grupos: { negra: { nombre: 'Chomba negra de algodón' } }, total: 1505000, currency: 'ARS', source: 'finnegans' };
  let rol = 'admin', lecturas = 0;
  await p.addInitScript(() => localStorage.setItem('crm:preview-chat', '0'));
  await p.route('**/api/meta', async (r) => {
    const meta = await (await r.fetch()).json();
    meta.me = { ...meta.me, role: rol, profile: 'produccion', perfiles: '["produccion"]' };
    await r.fulfill({ json: meta });
  });
  const ruta = `**/api/records/order/${pedido.id}/`;
  await p.route(ruta + 'products', (r) => { lecturas++; return r.fulfill({ json: datos }); });
  await p.route(ruta + 'bocetos', (r) => r.fulfill({ json: { configurado: true, bocetos: [], de_negocios: [] } }));
  await p.route(ruta + 'np', (r) => r.fulfill({ json: { puede_cargar: rol !== 'viewer', general: null, productos: {} } }));
  await p.route(ruta + 'logos', (r) => r.fulfill({ json: { configurado: true, elegidos: [], logos: [{ id: 1, principal: 1, nombre: 'Marca de ejemplo.svg', curvas: 'ok', formato: 'svg' }] } }));
  const abrir = async (width, role) => {
    rol = role;
    await p.setViewportSize({ width, height: 920 });
    await p.goto(`${CRM}/orders/${pedido.id}`);
    await panel.locator('.product-name').first().waitFor();
    await panel.getByText('Logo sugerido').first().waitFor();
    if (width < 760) assert.ok(await p.locator('.m-ficha .productos-pedido').isVisible());
  };
  const entra = async () => assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= innerWidth + 1));
  for (const [width, role] of [[1440, 'admin'], [390, 'member'], [320, 'member']]) {
    await abrir(width, role);
    assert.equal(await panel.locator('.product-item').count(), 1);
    assert.equal(await panel.locator('.producto-subtotal').count(), 0);
    assert.match(await panel.locator('.product-total').innerText(), /1\.505\.000/);
    assert.equal(await panel.getByRole('link', { name: 'OC 1001' }).count(), 1);
    assert.equal(await panel.getByText('Julia').count(), 1);
    await entra();
    const n = lecturas;
    const talles = panel.locator('.producto-talles');
    await talles.click();
    assert.equal(await talles.getAttribute('aria-expanded'), 'true');
    assert.equal(await panel.locator('.product-talle-fila').count(), 3);
    await entra();
    await talles.click();
    assert.equal(lecturas, n);
    await panel.getByRole('button', { name: 'NP proveedor' }).click();
    const np = p.getByRole('dialog', { name: 'NP del proveedor' });
    await np.getByRole('button', { name: 'Cancelar' }).click();
  }
  datos.items = [...prenda,
    { name: 'Artículo personalizado con una descripción muy larga', code: 'OTROS', quantity: 1, subtotal: 500, currency: 'ARS' },
    { name: 'Segundo personalizado', code: 'OTROS', sku: 'SEG', quantity: 2, subtotal: 800, currency: 'ARS',
      oc: [{ nombre: 'Otra', numero: 'OC 1002', url: 'https://example.test/oc2' }], notas: { n: 1, gravedad: 'no', ultima: 'Se despega la tapa' } },
    { name: 'Ya entregado', code: 'BOLSA', status: 'Entregado', quantity: 1 },
    { name: 'Envío', code: 'ENV', tipo: 'servicio', quantity: 1 }];
  datos.total += 1300;
  await abrir(360, 'member');
  const productos = panel.locator('.product-item');
  assert.equal(await productos.count(), 5);
  assert.equal(await productos.first().locator('.producto-subtotal').count(), 1);
  // Plegados: la OC (o «Sin OC») y el aviso de las notas a la vista; los entregados, recién al abrirlos.
  assert.match(await productos.nth(1).innerText(), /Sin OC/);
  assert.ok(await productos.nth(2).getByRole('link', { name: 'OC 1002' }).isVisible());
  assert.ok(await productos.nth(2).locator('.nota-prod-chip').isVisible());
  assert.equal(await productos.last().locator('.producto-compra').count(), 0);
  assert.equal(await productos.nth(1).locator('.nota-prod-mas').count(), 0);
  const desplegar = (i) => productos.nth(i).locator('button.product-name');
  await desplegar(1).click();
  assert.equal(await desplegar(2).getAttribute('aria-expanded'), 'false');
  assert.equal(await desplegar(0).getAttribute('aria-expanded'), 'true');
  await desplegar(3).click();
  assert.equal(await productos.nth(3).locator('.producto-compra, .producto-acciones').count(), 0);
  assert.match(await productos.last().innerText(), /Entregado/);
  await desplegar(4).click();
  assert.equal(await desplegar(4).getAttribute('aria-expanded'), 'true');
  await entra();
  // Vista previa desde la lista. Al mostrar más se mantienen el importe y los entregados al final.
  rol = 'admin';
  await p.setViewportSize({ width: 1366, height: 850 });
  await p.goto(`${CRM}/orders?q=${nombre}`);
  await p.locator('tr', { hasText: nombre }).first().locator('button.peek').dispatchEvent('click');
  await p.locator('.drawer .productos-pedido .product-name').first().waitFor();
  assert.equal(await productos.count(), 4);
  const importe = await panel.locator('.product-total').innerText();
  await panel.getByRole('button', { name: /Ver más/ }).click();
  assert.equal(await productos.count(), 5);
  assert.equal(await panel.locator('.product-total').innerText(), importe);
  assert.match(await productos.last().innerText(), /Entregado/);
  await entra();
  datos = { items: [{ name: 'Artículo anterior', quantity: null }], source: 'clickup' };
  await abrir(390, 'viewer');
  assert.equal(await panel.locator('.product-total, .productos-cab button, .np-chip, .nota-prod-mas, .menu-mas-btn').count(), 0);
  assert.match(await panel.innerText(), /Cantidad sin cargar/);
  await entra();
  assert.deepEqual(errores, []);
});
