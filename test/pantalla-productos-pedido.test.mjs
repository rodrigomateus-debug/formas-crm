// La ficha real y la versión celular, con renglones ficticios. Ninguna consulta a Finnegans ni a Drive.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const { CAPTURAS } = process.env;   // carpeta donde guardar las imágenes
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(() => browser?.close());

test('Productos del pedido agrupa talles, separa servicios y conserva los permisos al cambiar de ancho', { skip: !browser }, async () => {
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
  await p.route(ruta + 'logos', (r) => r.fulfill({ json: { configurado: true, marcas: [], sugerido_id: 1, elegidos: [], logos: [{ id: 1, principal: 1, nombre: 'Marca de ejemplo.svg', curvas: 'ok', formato: 'svg' }] } }));
  const abrir = async (width, role) => {
    rol = role;
    await p.setViewportSize({ width, height: 920 });
    await p.goto(`${CRM}/orders/${pedido.id}`);
    await panel.locator('.product-name').first().waitFor();
    await (role === 'viewer' ? panel.getByText('Sin cargar') : panel.getByRole('button', { name: /^Agregar logo a .*Sugerido: Marca de ejemplo/ })).first().waitFor();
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

// 23/12/2026: «Logo» y «Boceto» siempre a la vista, en verde y con un check si ya están; «+ Boceto» también abre el
// Boceteador con ese producto elegido.
test('Logo y Boceto de cada producto: siempre a la vista, con su estado, y «+ Boceto» también lo crea', { skip: !browser }, async () => {
  const pedido = await (await fetch(CRM + '/api/records/order', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ props: { hs_order_name: 'Botones' + Date.now().toString(36) } }),
  })).json();
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(12000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  const it = (code, name, x = {}) => ({ code, sku: code, name, quantity: 50, unit_price: 1000, subtotal: 50000, currency: 'ARS', discount: 0, status: 'Pedido al proveedor', status_color: '#2989dc', ...x });
  const bo = (id, producto, producto_nombre, x = {}) => ({ id, record_id: pedido.id, producto, producto_nombre, tipo: 'tecnico', estado: 'aprobado', version: 1, nombre: `Boceto ${id}.png`, mime: 'image/png', size: 9, drive_id: 'x', drive_link: null, origen_id: null, clickup_task: null, clickup_at: null, created_at: '2026-12-20T12:00:00Z', ...x });
  let items = [it('BOT', 'Botella térmica 500 ml', { status: 'boceto pendiente', status_color: '#d33d44', boceto: 'falta' }),
    it('TAZ', 'Taza de cerámica', { status: 'boceto pendiente', status_color: '#d33d44' }),
    it('LAP', 'Lapicera metálica', { boceto: 'para_aprobar' }),
    // Mismo SKU genérico, dos productos: el boceto es de uno solo.
    it('X_GE_1', 'Bolso reforzado'), it('X_GE_1', 'Mochila plegable'),
    it('REM-S', 'Remera S', { grupo: 'rem', talle: 'S' }), it('REM-M', 'Remera M', { grupo: 'rem', talle: 'M' }),
    it('CUA', 'Cuaderno A5', { quitado_fin: '2026-12-21T12:00:00Z', sin_renglon: true }),
    it('ENV', 'Envío', { tipo: 'servicio', status: null })];
  const bocetos = [bo(1, 'TAZ', 'Taza de cerámica'), bo(2, 'LAP', 'Lapicera metálica'), bo(3, 'LAP', 'Lapicera metálica', { version: 2, estado: 'para_aprobar' }),
    bo(4, 'X_GE_1', 'Mochila plegable', { nombre: 'Mochila.pdf', mime: 'application/pdf' }), bo(5, 'REM-M', 'Remera', { tipo: 'referencia', nombre: 'Remera.pdf', mime: 'application/pdf' })];
  const logos = [{ id: 1, principal: 1, nombre: 'Marca color.svg', etiqueta: null, curvas: 'ok', formato: 'svg', vista: 'svg' }, { id: 2, principal: 0, nombre: 'Marca foto.png', etiqueta: null, curvas: 'no_vectorial', formato: 'png', vista: 'imagen' }];
  let rol = 'admin', configurado = true;
  await p.addInitScript(() => localStorage.setItem('crm:preview-chat', '0'));
  await p.route('**/api/meta', async (r) => { const m = await (await r.fetch()).json(); m.me = { ...m.me, role: rol, profile: 'produccion', perfiles: '["produccion"]' }; await r.fulfill({ json: m }); });
  const ruta = `**/api/records/order/${pedido.id}/`;
  await p.route(ruta + 'products', (r) => r.fulfill({ json: { items, grupos: { rem: { nombre: 'Remera' } }, total: 450000, currency: 'ARS', source: 'finnegans', configured: true, pedido: '1' } }));
  await p.route(ruta + 'bocetos', (r) => r.fulfill({ json: { configurado, bocetos: items.length > 1 ? bocetos : [], de_negocios: [] } }));
  await p.route(ruta + 'np', (r) => r.fulfill({ json: { puede_cargar: rol !== 'viewer', general: null, productos: {} } }));
  await p.route(ruta + 'logos', (r) => r.fulfill({ json: { configurado, marcas: [], sugerido_id: 1, company_id: 1, empresa: 'Empresa de ejemplo', elegidos: items.length > 1 ? [{ producto: 'TAZ', logo_id: 1 }, { producto: 'LAP', logo_id: 2 }, { producto: 'REM-M', logo_id: 1 }] : [], logos } }));
  // Dibujos inventados para las miniaturas.
  const svg = (c) => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><circle cx="24" cy="30" r="16" fill="${c}"/><rect x="28" y="16" width="26" height="28" rx="5" fill="#12143a" opacity=".85"/></svg>` });
  const hoja = { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><rect x="8" y="3" width="44" height="54" fill="#fff" stroke="#aab"/><rect x="13" y="8" width="34" height="4" fill="#12143a"/><rect x="20" y="18" width="20" height="26" rx="4" fill="#cfd5e6"/><circle cx="30" cy="30" r="6" fill="#e4572e"/><path d="M13 49h34M13 53h22" stroke="#aab" stroke-width="2"/></svg>' };
  await p.route('**/api/logos/*/archivo*', (r) => r.fulfill({ ...svg(r.request().url().includes('/1/') ? '#e4572e' : '#2989dc'), headers: r.request().url().includes('descargar') ? { 'content-disposition': 'attachment; filename="Marca color.svg"' } : {} }));
  const otra = await browser.newPage();
  await otra.setContent('<h1 style="color:#e4572e">Boceto de ejemplo</h1><div style="width:300px;height:400px;background:#cfd5e6"></div>');
  const pdf = await otra.pdf();
  await otra.close();
  await p.route('**/api/bocetos/*/archivo*', (r) => r.fulfill(r.request().url().includes('/5/') ? { contentType: 'application/pdf', body: pdf } : hoja));
  await p.route('https://formas-bocetos-con-logo.pages.dev/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body>' }));
  const panel = p.locator('.productos-pedido');
  const fila = (nombre) => panel.locator('.product-item', { has: p.locator('.product-name', { hasText: nombre }) });
  const boton = (nombre, cual) => fila(nombre).locator('.producto-casillero', { hasText: cual });
  const abrir = async (width = 1440, role = 'admin') => {
    rol = role;
    await p.setViewportSize({ width, height: 1000 });
    await p.goto(`${CRM}/orders/${pedido.id}`);
    await panel.locator('.producto-acciones').first().waitFor();
    await panel.locator('.producto-acciones').getByText('Boceto').first().waitFor();
    const mas = panel.getByRole('button', { name: /Ver más/ });
    if (await mas.count()) await mas.click();
  };
  const foto = async (n) => { if (CAPTURAS) { await p.waitForTimeout(700); const v = p.viewportSize(); await p.setViewportSize({ ...v, height: 2400 }); await p.waitForTimeout(300); await panel.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  const clase = async (nombre, cual) => ((await boton(nombre, cual).getAttribute('class')).match(/esta|revisar/) ?? ['falta'])[0];

  for (const width of [1440, 390, 320]) {
    await abrir(width);
    assert.equal(await panel.locator('.producto-casillero').count(), 14, `los dos en los 7 productos, también plegados (${width})`);
    const estados = {};
    for (const n of ['Botella', 'Taza', 'Lapicera', 'Bolso', 'Mochila', 'Remera', 'Cuaderno']) estados[n] = [await clase(n, 'Logo'), await clase(n, 'Boceto')].join(' ');
    assert.deepEqual(estados, { Botella: 'falta falta', Taza: 'esta esta', Lapicera: 'revisar revisar', Bolso: 'falta falta', Mochila: 'falta esta', Remera: 'esta esta', Cuaderno: 'falta falta' });
    assert.equal(await fila('Envío').locator('.producto-casillero').count(), 0);
    // El estado va escrito en el casillero (no depende solo del color) y no se repite arriba.
    assert.match(await boton('Taza', 'Logo').innerText(), /En curvas/);
    assert.match(await boton('Taza', 'Boceto').innerText(), /Aprobado/);
    assert.match(await boton('Lapicera', 'Logo').innerText(), /No vectorial/);
    assert.match(await boton('Lapicera', 'Boceto').innerText(), /Para aprobar/);
    assert.match(await boton('Botella', 'Boceto').innerText(), /Agregar/);
    assert.equal(await panel.locator('.prod-boceto').count(), 0);
    // Los dos casilleros, del mismo tamaño, en la misma línea y con el texto entero.
    for (const n of ['Botella', 'Taza', 'Lapicera']) {
      const [l, b] = [await boton(n, 'Logo').boundingBox(), await boton(n, 'Boceto').boundingBox()];
      assert.ok(Math.abs(l.width - b.width) < 1 && Math.abs(l.y - b.y) < 1 && Math.abs(l.height - b.height) < 1, `${n} (${width})`);
    }
    assert.ok(await panel.locator('.producto-casillero').evaluateAll((e) => e.every((x) => x.scrollWidth <= x.clientWidth + 1)), `texto entero (${width})`);
    assert.equal(await boton('Taza', 'Boceto').getAttribute('aria-label'), 'Boceto de Taza de cerámica: v1 · Técnico · aprobado');
    assert.match(await boton('Lapicera', 'Logo').getAttribute('aria-label'), /No vectorial/);
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `sin correrse (${width})`);
    await foto(`panel-${width}`);
  }
  await abrir();
  // De un PDF, la miniatura es su primera hoja.
  await boton('Remera', 'Boceto').scrollIntoViewIfNeeded();
  await boton('Remera', 'Boceto').locator('img[src^="data:image/png"]').waitFor();
  // Con boceto: verlo, uno nuevo o subir otro. El último, primero.
  await boton('Lapicera', 'Boceto').click();
  const menu = p.getByRole('menu');
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Ver v2 · Técnico · para aprobar', 'Ver v1 · Técnico', 'Mandar al cliente', 'Descargar', 'Nuevo boceto', 'Subir otro']);
  if (CAPTURAS) await p.waitForTimeout(500), await p.screenshot({ path: `${CAPTURAS}/menu.png` });
  await menu.getByRole('menuitem', { name: 'Ver v2' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).waitFor();
  await p.keyboard.press('Escape');
  // Sin boceto: el Boceteador se abre con ese producto elegido, aunque comparta el código con otro.
  for (const [n, entero] of [['Bolso', 'Bolso reforzado'], ['Mochila', 'Mochila plegable'], ['Remera', 'Remera']]) {
    await boton(n, 'Boceto').click();
    await menu.getByRole('menuitem', { name: 'Nuevo boceto' }).click();
    const nb = p.getByRole('dialog', { name: 'Nuevo boceto' });
    await nb.locator('.boceteador-producto', { hasText: entero }).first().waitFor();
    await nb.getByRole('button', { name: 'Cancelar' }).click();
  }
  // Modificar: abre ese boceto en el Boceteador, con su producto. Uno que es una foto no se puede (arriba, el de la Lapicera).
  await boton('Mochila', 'Boceto').click();
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Ver v1 · Técnico', 'Modificar boceto', 'Mandar al cliente', 'Descargar', 'Nuevo boceto', 'Subir otro']);
  if (CAPTURAS) await p.waitForTimeout(500), await p.screenshot({ path: `${CAPTURAS}/menu-modificar.png` });
  const [pedida] = await Promise.all([p.waitForRequest(/\/boceteador\?repetir=/), menu.getByRole('menuitem', { name: 'Modificar boceto' }).click()]);
  assert.equal(new URL(pedida.url()).searchParams.get('repetir'), 'boceto:4');
  const cambio = p.getByRole('dialog', { name: 'Modificar en el Boceteador' });
  await cambio.getByRole('button', { name: /Cancelar|Cerrar/ }).last().click();
  await cambio.waitFor({ state: 'hidden' });
  // Subir uno a ese producto elige un archivo.
  await boton('Botella', 'Boceto').click();
  const [selector] = await Promise.all([p.waitForEvent('filechooser'), menu.getByRole('menuitem', { name: 'Subir boceto' }).click()]);
  assert.ok(!selector.isMultiple());
  await selector.setFiles([]);
  // El logo: verlo, bajar el original o cambiarlo, en su menú. Sin logo, va derecho a elegirlo.
  await boton('Taza', 'Logo').click();
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Ver logo', 'Descargar original', 'Cambiar o sacar']);
  if (CAPTURAS) await p.waitForTimeout(500), await p.screenshot({ path: `${CAPTURAS}/menu-logo.png` });
  const [bajada] = await Promise.all([p.waitForEvent('download'), menu.getByRole('menuitem', { name: 'Descargar original' }).click()]);
  assert.equal(bajada.suggestedFilename(), 'Marca color.svg');
  await boton('Botella', 'Logo').click();
  await p.getByRole('dialog', { name: 'Logo de Botella' }).getByRole('button', { name: 'Cerrar' }).last().click();
  await boton('Taza', 'Logo').click();
  await menu.getByRole('menuitem', { name: 'Cambiar o sacar' }).click();
  await p.getByRole('dialog', { name: 'Logo de Taza de cerámica' }).getByRole('button', { name: 'Sacar el logo elegido' }).waitFor();

  // «Solo mira»: ve lo que hay, sin agregar nada.
  await abrir(1440, 'viewer');
  assert.match(await fila('Botella').locator('.producto-acciones').innerText(), /Logo\s+Sin cargar\s+Boceto\s+Sin cargar/);
  await boton('Taza', 'Boceto').click();
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Ver v1 · Técnico', 'Descargar']);
  // Un pedido de un solo producto también los tiene; sin la carpeta de Drive, «+ Boceto» queda apagado y dice por qué.
  items = [items[0]];
  await abrir(390, 'member');
  assert.equal(await panel.locator('.producto-casillero').count(), 2);
  configurado = false;
  await abrir(390, 'member');
  assert.ok(await boton('Botella', 'Boceto').isDisabled());
  assert.deepEqual(errores, []);
});
