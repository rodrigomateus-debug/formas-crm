// Pantalla del Boceteador adentro del Hub (Ro, 21/12/2026): «Repetir con cambios» desde «Usados antes», el link del conector y
// «Nuevo boceto». El Boceteador es otra página (repo boceteador-de-logos): acá va uno simulado que habla los mismos mensajes; con
// BOCETEADOR_HTML=<generador-bocetos.html> (y BOCETO_PDF=<una ficha>) corre con el de verdad, y con CAPTURAS=<carpeta> guarda
// las imágenes. Datos inventados; Drive simulado.
import { BETA } from '../src/worker/betaLista.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const { CAPTURAS, BOCETEADOR_HTML, BOCETO_PDF } = process.env;
let browser, g;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
before(async () => { g = await googleFalso(); });
after(async () => { await browser?.close(); await g.cerrar(); });
const api = async (method, path, body) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: fd || !body ? {} : { 'content-type': 'application/json' }, body: fd || !body ? body : JSON.stringify(body) });
  return r.json();
};

const FALSO = `<!doctype html><meta charset="utf-8"><body><pre id="v"></pre><script>
  let c = {}, h = [];
  const res = () => ({ pdv: c.f_pdv || '', fecha: c.f_fecha || '', cliente: c.f_cliente || '', ejecutivo: c.f_ejecutivo || '', producto: c.f_producto || '', cantidad: c.f_cantidad || '',
    color: 'Negro', obsprod: c.f_obsprod || '', hojas: h.map((x) => ({ medida: '8 cm × 4 cm', tecnica: 'Serigrafía', posicion: 'Frente', obslogo: x, logo: null, foto: true, fondo: '#111', colores: 'Blanco', nombres: false })) });
  const poner = (x) => { Object.assign(c, x || {}); if (c.obslogo) h = c.obslogo; v.textContent = JSON.stringify(res(), null, 1); };
  addEventListener('message', (e) => {
    const m = e.data, ok = (x) => parent.postMessage({ tipo: 'hub-listo', id: m.id, ...x }, '*');
    if (m.tipo === 'hub-cargar') {
      if (m.pdf && new TextDecoder().decode(m.pdf).includes('CURVAS')) { parent.postMessage({ tipo: 'hub-error', id: m.id, ilegible: true, error: 'Este PDF no tiene los datos como texto.' }, '*'); return; }
      h = ['']; poner(m.datos || (m.pdf ? { f_pdv: '90210', f_cantidad: '100 unidades', f_producto: 'Taza de cerámica' } : {})); ok({ resumen: res(), avisos: [] });
    } else if (m.tipo === 'hub-campos') { poner(m.campos); ok({ resumen: res() }); }
    else if (m.tipo === 'hub-producto') { c.producto = { claves: m.claves, foto: m.foto }; poner({ f_producto: m.nombre, ...m.campos }); ok({ resumen: res() }); }
    else if (m.tipo === 'hub-logo') { poner({ logo: m.archivo ? { nombre: m.nombre, bytes: m.archivo.byteLength, auto: m.auto } : null }); ok({ puesto: true }); }
    else if (m.tipo === 'hub-volver') editor(false);
    else if (m.tipo === 'hub-guardar') ok({ nombre: 'Boceto ' + c.f_pdv + '.pdf', pdf: new TextEncoder().encode('%PDF-1.4 ' + JSON.stringify(c)).buffer, datos: JSON.stringify(c), resumen: res() });
  });
  const editor = (abierto) => parent.postMessage({ tipo: 'hub-editor', abierto }, '*');
  addEventListener('load', () => parent.postMessage({ tipo: 'hub-abierto', sabe: SABE }, '*'));
</script><button id="openBoceto" onclick="editor(true)">Editar</button><button id="bocetoVolver" onclick="editor(false)">Volver</button>`;
const falso = (sabe) => FALSO.replace('SABE', JSON.stringify(sabe));
const TODO = ['producto', 'logo', 'editor'];
// El de verdad necesita su catálogo y las fotos: van inventados.
const FOTO = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect width="1000" height="1000" fill="#fff"/><rect x="330" y="90" width="340" height="820" rx="50" fill="${color}"/><rect x="390" y="40" width="220" height="90" rx="20" fill="#222"/></svg>`;
const CATALOGO = { productos: [{ id: 101, sku: 'DEMO_100-1', raiz: 'DEMO_100', nombre: 'Botella Demo 750 ml', color: 'Azul marino', material: 'Acero', fotos: ['/upload/azul.jpg', '/upload/azul2.jpg'],
  medidas: [9.4, 24], medidasTexto: 'Medidas: 9,4 × 24 cm.', areas: [{ nombre: 'Frente', w: 5, h: 8 }],
  areasProv: [{ n: 'Frente', cm: [5, 8], z: [0.4, 0.35, 0.2, 0.32], foto: '/upload/azul.jpg', tec: [['Grabado láser', null, null]], principal: 1 }] }] };
const servir = (p, sabe = TODO) => p.route('https://formas-bocetos-con-logo.pages.dev/**', (r) => {
  const u = new URL(r.request().url());
  if (BOCETEADOR_HTML && u.pathname === '/catalogo-shop.json') return r.fulfill({ json: CATALOGO });
  if (BOCETEADOR_HTML && u.pathname.startsWith('/api/')) return u.searchParams.has('img') ? r.fulfill({ contentType: 'image/svg+xml', body: FOTO(u.search.includes('cotization') ? '#8a6b45' : '#1B2A4A') }) : r.fulfill({ status: 404, json: {} });
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: BOCETEADOR_HTML ? readFileSync(BOCETEADOR_HTML, 'utf8') : falso(sabe) });
});

test('repetir con cambios y nuevo boceto', browser ? {} : { skip: 'sin Chromium' }, async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const emp = await api('POST', '/records/company', { props: { name: 'Café del Puerto' } });
  const crear = (pdv) => api('POST', '/records/order', { props: { hs_order_name: `PDV ${pdv} · Café del Puerto`, pdv_finnegans: pdv }, associations: [emp.id] });
  const viejo = await crear('90210');
  const subir = (nombre, contenido, type, producto) => {
    const fd = new FormData();
    fd.append('archivo', new File([contenido], nombre, { type }));
    fd.append('producto', producto); fd.append('producto_nombre', 'Taza de cerámica');
    return api('POST', `/records/order/${viejo.id}/bocetos`, fd);
  };
  const TAZ = `TAZ${RUN}`;
  await subir('Boceto en curvas.pdf', '%PDF-1.4 CURVAS', 'application/pdf', TAZ);
  await subir('Boceto foto.png', 'x', 'image/png', TAZ);
  const b0 = await subir('Boceto taza.pdf', BOCETO_PDF ? readFileSync(BOCETO_PDF) : '%PDF-1.4 ficha', 'application/pdf', TAZ);
  const nuevo = await crear('90455');
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command',
    `INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${nuevo.id}, 0, 'CUA${RUN}', 'Cuaderno A5', 80), (${nuevo.id}, 1, '${TAZ}', 'Taza de cerámica', 250);
     INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${nuevo.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`], { stdio: 'pipe' });

  const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(12000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await servir(p);
  const foto = async (n) => { if (CAPTURAS) { await p.waitForTimeout(1200); await p.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };

  await p.goto(`${CRM}/orders/${nuevo.id}`);
  const tira = p.getByRole('group', { name: 'Logos y bocetos usados antes' });
  if (!(await tira.waitFor({ timeout: 6000 }).then(() => true, () => false))) await p.getByRole('button', { name: /conversaci/i }).first().click();
  await tira.getByRole('button', { name: /Ver todos/ }).click();
  const usados = p.getByRole('dialog', { name: 'Usados antes' });
  const repetir = usados.getByRole('button', { name: 'Repetir con cambios' });
  // Una imagen no se puede repetir; uno en curvas lo dice y se vuelve a la lista.
  await usados.locator('.logo-op-btn', { hasText: 'Boceto foto' }).click();
  assert.equal(await repetir.count(), 0);
  await usados.locator('.logo-op-btn', { hasText: 'Boceto en curvas' }).click();
  await repetir.click();
  const corta = p.getByRole('dialog', { name: 'Repetir con cambios' });
  await corta.getByText('No se pudo abrir ese boceto.').waitFor();
  await corta.locator('.modal-foot').getByRole('button', { name: 'Cerrar' }).click();

  // El que sí: PDV y cantidad del pedido, producto propuesto, lo demás como estaba.
  await usados.locator('.logo-op-btn', { hasText: 'Boceto taza' }).click();
  await foto('1-usados-antes');
  await repetir.click();
  await corta.getByText('Queda igual').waitFor();
  await corta.getByText('90455', { exact: true }).waitFor();
  const cantidad = corta.getByLabel('Cantidad');
  assert.equal(await cantidad.inputValue(), BOCETO_PDF ? '250' : '250 unidades');
  await corta.getByText(BOCETO_PDF ? /^Antes: / : 'Antes: 100 unidades').waitFor();
  await corta.getByLabel('Observaciones del producto').fill('Entregar en cajas de 25');
  await foto('2-repetir');
  await corta.getByRole('button', { name: 'Guardar en el pedido' }).click();
  await corta.waitFor({ state: 'hidden', timeout: 60000 });
  const [b] = (await api('GET', `/records/order/${nuevo.id}/bocetos`)).bocetos;
  assert.deepEqual([b.producto, b.estado, b.tipo, b.origen_id, b.tiene_datos], [TAZ, 'aprobado', 'tecnico', b0.id, 1]);
  if (!BOCETO_PDF) assert.equal(b.nota, 'Repite el de PDV 90210 · Café del Puerto. Cambia: cantidad 100 unidades → 250 unidades, observaciones del producto. Logo, medida y boceto iguales.');
  const datos = await api('GET', `/bocetos/${b.id}/datos`);
  assert.deepEqual([datos.f_pdv, datos.f_cantidad, datos.f_obsprod], ['90455', BOCETO_PDF ? '250' : '250 unidades', 'Entregar en cajas de 25']);
  await p.locator('.producto-casillero.esta', { hasText: 'Boceto' }).first().waitFor();

  // El link que arma el conector abre la misma pantalla cargada, una sola vez.
  p.on('dialog', (d) => d.accept());
  await p.goto(`${CRM}/orders/${nuevo.id}?boceteador=1&repetir=boceto:${b.id}&cantidad=30%20unidades&obs_logo=Centrado`);
  await corta.getByText('Queda igual').waitFor();
  assert.equal(await cantidad.inputValue(), '30 unidades');
  assert.equal(await corta.getByLabel('Observaciones del logo').inputValue(), 'Centrado');
  assert.equal(new URL(p.url()).search, '');
  // «Cambió algo de esto» lleva lo escrito al Boceteador entero.
  await corta.getByRole('button', { name: /abrir el Boceteador/ }).click();
  const entero = p.getByRole('dialog', { name: 'Modificar en el Boceteador' });
  await entero.getByRole('button', { name: 'Guardar en el pedido' }).and(p.locator(':enabled')).waitFor();
  await foto('3-entero');
  await entero.getByRole('button', { name: 'Cancelar' }).click();
  await entero.waitFor({ state: 'hidden' });

  // Uno nuevo, con los datos del pedido.
  const cab = p.locator('.productos-cab');
  const boton = cab.getByRole('button', { name: 'Boceto', exact: true });
  const menu = p.getByRole('menu', { name: 'Boceto' });
  await boton.click();
  await menu.getByRole('menuitem', { name: 'Nuevo boceto' }).click();
  const nb = p.getByRole('dialog', { name: 'Nuevo boceto' });
  await nb.getByRole('button', { name: 'Guardar en el pedido' }).and(p.locator(':enabled')).waitFor();
  if (BETA.some((f) => f.clave === 'boceteador')) assert.equal(await nb.locator('.modal-head .beta').innerText(), 'Beta');
  await nb.getByRole('button', { name: 'Producto del pedido' }).or(nb.getByLabel('Producto del pedido')).first().click();
  await p.getByRole('option', { name: 'Cuaderno A5' }).click();
  await foto('4-nuevo');
  if (!BOCETEADOR_HTML) {
    await nb.getByRole('button', { name: 'Guardar en el pedido' }).click();
    await nb.waitFor({ state: 'hidden' });
    const n = (await api('GET', `/records/order/${nuevo.id}/bocetos`)).bocetos.find((x) => x.producto === `CUA${RUN}`);
    const d = await api('GET', `/bocetos/${n.id}/datos`);
    assert.deepEqual([d.f_pdv, d.f_producto, d.f_cantidad, d.f_cliente], ['90455', 'Cuaderno A5', '80 unidades', 'Café del Puerto']);
    // Recién guardado se abre para revisar; «Modificar» lo vuelve a abrir.
    await p.getByRole('button', { name: 'Modificar', exact: true }).click();
    await entero.getByRole('button', { name: 'Guardar en el pedido' }).and(p.locator(':enabled')).waitFor();
    await entero.getByRole('button', { name: 'Cancelar' }).click();
  } else await nb.getByRole('button', { name: 'Cancelar' }).click();

  // La NP va junto a la OC del producto. El menú de bocetos queda dentro de la pantalla incluso en la tarjeta angosta.
  const panel = p.locator('.productos-pedido');
  for (const [ancho, tema] of [[1920, 'light'], [1360, 'light'], [1360, 'dark'], [1100, 'light'], [820, 'light'], [390, 'light'], [390, 'dark'], [340, 'light']]) {
    await p.setViewportSize({ width: ancho, height: 900 });
    await p.emulateMedia({ colorScheme: tema });
    await p.evaluate((x) => localStorage.setItem('crm-tema', x), tema);
    await p.goto(`${CRM}/orders/${nuevo.id}`);
    await panel.getByRole('button', { name: 'NP proveedor' }).first().waitFor();
    await boton.click();
    await menu.getByRole('menuitem', { name: 'Subir bocetos' }).waitFor();
    await menu.getByRole('menuitem', { name: 'Nuevo boceto' }).waitFor();
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `Panel de ${ancho}`);
    const caja = await menu.boundingBox();
    assert.ok(caja && caja.x >= 0 && caja.x + caja.width <= ancho + 1, `Menú de ${ancho}`);
    if (ancho === 1360 && tema === 'light') {
      const [selector] = await Promise.all([p.waitForEvent('filechooser'), menu.getByRole('menuitem', { name: 'Subir bocetos' }).click()]);
      assert.ok(selector.isMultiple());
      assert.ok(await selector.element().evaluate((e) => e.isConnected));
      await selector.setFiles([]);
    } else {
      await p.keyboard.press('Escape');
      assert.ok(await boton.evaluate((e) => document.activeElement === e));
    }
    await menu.waitFor({ state: 'hidden' });
    if (CAPTURAS) { await p.waitForTimeout(500); await p.locator('.panel', { has: cab }).last().screenshot({ path: `${CAPTURAS}/botones-${ancho}-${tema}.png` }); }
  }
  await p.emulateMedia({ colorScheme: 'light' });

  // En el celular entra sin correrse de costado.
  await p.setViewportSize({ width: 390, height: 800 });
  await p.goto(`${CRM}/orders/${nuevo.id}?boceteador=1&repetir=boceto:${b.id}`);
  await corta.getByText('Queda igual').waitFor();
  await foto('5-celular');
  assert.ok(await corta.evaluate((e) => e.querySelector('.modal-body').scrollWidth <= e.clientWidth + 1));
  assert.deepEqual(errores, []);
  await p.close();
});

// Ro, 23/12/2026: el producto elegido y su logo se cargan solos, y el editor ocupa todo el cuadro.
test('nuevo boceto: viene cargado con el producto y su logo, y el editor usa todo el cuadro', browser ? {} : { skip: 'sin Chromium' }, async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const emp = await api('POST', '/records/company', { props: { name: 'Café del Puerto' } });
  const pedido = async (pdv, renglones) => {
    const o = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${pdv} · Café del Puerto`, pdv_finnegans: pdv }, associations: [emp.id] });
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command',
      `INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${renglones.map(([c, n, q], i) => `(${o.id}, ${i}, '${c}', '${n}', ${q})`).join(', ')};
       INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${o.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`], { stdio: 'pipe' });
    return o;
  };
  const varios = await pedido('90501', [['DEMO_100-1', 'Botella 750 azul', 250], [`GE_${RUN}`, 'Bolso reforzado', 10], [`GE_${RUN}`, 'Mochila plegable', 25]]);
  const uno = await pedido('90502', [['DEMO_100-1', 'Botella 750 azul', 40]]);
  const fd = new FormData();
  fd.append('archivo', new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80"><rect x="10" y="10" width="60" height="60" rx="14" fill="#8EE021"/><path d="M90 20h90v14H90zM90 46h60v14H90z" fill="#8EE021"/></svg>'], 'Logo color.svg', { type: 'image/svg+xml' }));
  fd.append('producto', 'DEMO_100-1');
  const logo = await api('POST', `/records/order/${varios.id}/logos`, fd);

  const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(12000);
  const errores = [], preguntas = [];
  p.on('pageerror', (e) => errores.push(e.message));
  p.on('dialog', (d) => { preguntas.push(d.message()); d.accept(); });
  await servir(p);
  const foto = async (n) => { if (CAPTURAS) { await p.waitForTimeout(1200); await p.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  const nb = p.getByRole('dialog', { name: 'Nuevo boceto' });
  const marco = nb.frameLocator('iframe');
  const abrir = async (o, q = '') => { await p.goto(`${CRM}/orders/${o.id}?boceteador=1${q}`); await nb.getByRole('button', { name: 'Guardar en el pedido' }).and(p.locator(':enabled')).waitFor(); };
  // Lo que recibió el simulado sale en lo que devuelve al guardar; con el de verdad se miran los campos de la ficha.
  const datos = async (o) => {
    await nb.getByRole('button', { name: 'Guardar en el pedido' }).click();
    await nb.waitFor({ state: 'hidden', timeout: 60000 });
    return api('GET', `/bocetos/${(await api('GET', `/records/order/${o.id}/bocetos`)).bocetos.reduce((a, b) => (a.id > b.id ? a : b)).id}/datos`);
  };
  const elegir = async (nombre) => {
    await nb.getByRole('button', { name: 'Producto del pedido' }).or(nb.getByLabel('Producto del pedido')).first().click();
    await p.getByRole('option', { name: nombre }).click();
  };

  // Un solo producto: ya viene elegido y cargado. Sin logo elegido para ese pedido, el de la empresa solo se ofrece.
  await abrir(uno);
  if (BOCETEADOR_HTML) await marco.locator('#shopNote.ok').waitFor();
  await foto('6-precargado-sin-logo');
  if (!BOCETEADOR_HTML) {
    const d = await datos(uno);
    assert.deepEqual([d.producto.claves, d.f_producto, d.f_cantidad, d.f_pdv, d.logo], [['DEMO_100-1'], 'Botella 750 azul', '40 unidades', '90502', undefined]);
  }

  // Con varios se elige: el logo es el de ese producto.
  await abrir(varios);
  await elegir('Botella 750 azul');
  if (BOCETEADOR_HTML) {
    await marco.locator('#shopNote.ok').waitFor();
    await marco.locator('#box_logo img').waitFor();
    assert.deepEqual(await Promise.all(['#f_producto', '#f_cantidad', '#f_colorprod_nom', '#f_obsprod'].map((x) => marco.locator(x).inputValue())),
      ['Botella Demo 750 ml', '250 unidades', 'Azul marino', 'Material: Acero · Medidas: 9,4 × 24 cm.']);
    assert.ok(await marco.locator('.panel h1').isHidden());
  }
  await foto('7-precargado');

  // «Editar» ocupa todo el cuadro, y el cuadro casi toda la pantalla; volver no lo cierra ni pregunta nada.
  const caja = () => nb.locator('iframe').boundingBox();
  const antes = await caja();
  await marco.locator('#openBoceto').click();
  await nb.locator('.boceteador-marco.editando').waitFor();
  const [editor, cuadro] = [await caja(), await nb.boundingBox()];
  assert.ok(editor.width > antes.width && editor.height > 850 && Math.abs(editor.height - cuadro.height) <= 2 && Math.abs(editor.width - cuadro.width) <= 2, JSON.stringify([antes, editor, cuadro]));
  if (BOCETEADOR_HTML) await marco.locator('.logoItem:not(.selCtl)').waitFor();
  await foto('8-editor');
  await marco.locator('#bocetoVolver').click();
  await nb.locator('.boceteador-marco:not(.editando)').waitFor();
  assert.deepEqual(await caja(), antes);
  assert.deepEqual(preguntas, []);
  if (BOCETEADOR_HTML) {
    await marco.locator('#hubSeguir').click();
    await marco.locator('#applyBtn').click();
    await marco.locator('#openBoceto', { hasText: 'Editar el boceto' }).waitFor();
    await foto('9-aplicado');
  }

  // Dos genéricos con el mismo código son dos opciones, cada una con su nombre y su cantidad. El logo del otro producto se va.
  await elegir('Mochila plegable');
  if (BOCETEADOR_HTML) {
    await marco.locator('#shopNote', { hasText: 'no está en formas.shop' }).waitFor();
    assert.deepEqual([await marco.locator('#f_producto').inputValue(), await marco.locator('#f_cantidad').inputValue(), await marco.locator('#f_medida_w').inputValue()], ['Mochila plegable', '25 unidades', '']);
    await marco.locator('#box_logo img').waitFor({ state: 'detached' });   // tampoco el logo del otro
    await foto('10-generico');
    await nb.getByRole('button', { name: 'Cancelar' }).click();
  } else {
    // El archivo del logo tarda en bajar: guardar enseguida lo espera, no sale sin logo.
    await p.route(`**/api/logos/${logo.id}/archivo`, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    await nb.getByLabel('Logo del cliente').first().click();
    await p.getByRole('option', { name: /Logo color · en curvas/ }).click();
    const d = await datos(varios);
    assert.deepEqual([d.f_producto, d.f_cantidad, d.producto.claves, d.logo.nombre, d.logo.auto], ['Mochila plegable', '25 unidades', [`GE_${RUN}`], logo.nombre, false]);
    // Si el logo no baja, avisa y no guarda; al insistir, guarda sin logo.
    const camino = `**/api/logos/${logo.id}/archivo`;
    await p.unroute(camino);
    await p.route(camino, (r) => r.fulfill({ status: 502, json: { error: 'No se pudo bajar el logo.' } }));
    await abrir(varios);
    await elegir('Mochila plegable');
    await nb.getByLabel('Logo del cliente').first().click();
    await p.getByRole('option', { name: /Logo color · en curvas/ }).click();
    await nb.getByRole('button', { name: 'Guardar en el pedido' }).click();
    await p.getByText(/El logo no se cargó/).waitFor();
    assert.ok(await nb.isVisible());
    const sin = await datos(varios);
    assert.deepEqual([sin.f_producto, sin.logo ?? null], ['Mochila plegable', null]);
    await p.unroute(camino);
    // Con el código solo no se sabe cuál de los dos es: no elige.
    await abrir(varios, `&producto=GE_${RUN}`);
    await nb.getByText('Elegí el producto').waitFor();
    // Un Boceteador que todavía no entiende los mensajes nuevos: nombre y cantidad, como antes.
    await p.unroute('https://formas-bocetos-con-logo.pages.dev/**');
    await servir(p, []);
    await abrir(uno);
    const v = await datos(uno);
    assert.deepEqual([v.producto, v.f_producto, v.f_cantidad], [undefined, 'Botella 750 azul', '40 unidades']);
  }
  assert.deepEqual(errores, []);
  await p.close();
});
