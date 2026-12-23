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
    else if (m.tipo === 'hub-guardar') ok({ nombre: 'Boceto ' + c.f_pdv + '.pdf', pdf: new TextEncoder().encode('%PDF-1.4 ' + JSON.stringify(c)).buffer, datos: JSON.stringify(c), resumen: res() });
  });
  addEventListener('load', () => parent.postMessage({ tipo: 'hub-abierto' }, '*'));
</script>`;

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
  await p.route('https://formas-bocetos-con-logo.pages.dev/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: BOCETEADOR_HTML ? readFileSync(BOCETEADOR_HTML, 'utf8') : FALSO }));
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
  await p.locator('.boceto-chip').first().waitFor();

  // El link que arma el conector abre la misma pantalla cargada, una sola vez.
  p.on('dialog', (d) => d.accept());
  await p.goto(`${CRM}/orders/${nuevo.id}?boceteador=1&repetir=boceto:${b.id}&cantidad=30%20unidades&obs_logo=Centrado`);
  await corta.getByText('Queda igual').waitFor();
  assert.equal(await cantidad.inputValue(), '30 unidades');
  assert.equal(await corta.getByLabel('Observaciones del logo').inputValue(), 'Centrado');
  assert.equal(new URL(p.url()).search, '');
  // «Cambió algo de esto» lleva lo escrito al Boceteador entero.
  await corta.getByRole('button', { name: /abrir el Boceteador/ }).click();
  const entero = p.getByRole('dialog', { name: 'Cambiar en el Boceteador' });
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
    // Recién guardado se abre para revisar; «Cambiar» lo vuelve a abrir.
    await p.getByRole('button', { name: 'Cambiar', exact: true }).click();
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
