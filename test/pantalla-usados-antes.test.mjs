// Pantalla de «Usados antes» (Ro, 21/12/2026): en la conversación de un pedido nuevo se ven los últimos logos y bocetos de la
// empresa como sugeridos; se elige uno, queda en el chat y se abre «Cargar en un producto». Con CAPTURAS=<carpeta> guarda las
// imágenes. Datos inventados; Drive simulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CAPTURAS = process.env.CAPTURAS;
let browser, g;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
before(async () => { g = await googleFalso(); });
after(async () => { await browser?.close(); await g.cerrar(); });
const api = async (method, path, body) => {
  const fd = body instanceof FormData;
  const r = await fetch(`${CRM}/api${path}`, { method, headers: fd || !body ? {} : { 'content-type': 'application/json' }, body: fd || !body ? body : JSON.stringify(body) });
  return r.json();
};
const form = (nombre, contenido, campos, type) => {
  const fd = new FormData();
  fd.append('archivo', new File([contenido], nombre, { type }));
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  return fd;
};
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      // La base local está ocupada por el servidor (SQLITE_BUSY): se reintenta.
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const marca = (fondo, tinta, texto) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><rect width="240" height="120" rx="12" fill="${fondo}"/><circle cx="60" cy="60" r="32" fill="${tinta}"/>`
  + `<path d="M110 40h100v14H110zM110 66h${texto}v14H110z" fill="${tinta}"/></svg>`;

test('usados antes en la conversación del pedido', browser ? {} : { skip: 'sin Chromium' }, async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const emp = await api('POST', '/records/company', { props: { name: 'Café del Puerto' } });
  const crear = (n) => api('POST', '/records/order', { props: { hs_order_name: n }, associations: [emp.id] });
  const viejo = await crear('PDV 90210 · Café del Puerto');
  for (const [n, etiqueta, ...c] of [['cafe-color.svg', 'Color', '#0f5132', '#f6e7c1', 60], ['cafe-negativo.svg', 'Negativo', '#111827', '#ffffff', 80]]) {
    await api('POST', `/records/order/${viejo.id}/logos`, form(n, marca(...c), { etiqueta, producto: `TAZ-${n}` }, 'image/svg+xml'));
  }
  const p = await browser.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  // Un boceto de verdad (una imagen), hecho con el mismo navegador.
  await p.setContent(`<div style="width:600px;height:400px;background:#eef2ee;display:grid;place-items:center">${marca('#0f5132', '#f6e7c1', 60).replace('<svg', '<svg width="300"')}</div>`);
  const png = await p.locator('div').first().screenshot();
  await api('POST', `/records/order/${viejo.id}/bocetos`, form('Boceto taza.png', png, { producto: 'TAZ-1', producto_nombre: 'Taza de cerámica' }, 'image/png'));

  const nuevo = await crear('PDV 90455 · Café del Puerto');
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${nuevo.id}, 0, 'BOT${RUN}', 'Botella térmica 500 ml', 80), (${nuevo.id}, 1, 'CUA${RUN}', 'Cuaderno A5', 80);
     INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${nuevo.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`);
  const foto = async (n) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };

  await p.goto(`${CRM}/orders/${nuevo.id}`);
  const tira = p.getByRole('group', { name: 'Logos y bocetos usados antes' });
  if (!(await tira.waitFor({ timeout: 6000 }).then(() => true, () => false))) {
    await p.getByRole('button', { name: /conversaci/i }).first().click();
    await tira.waitFor();
  }
  assert.equal(await tira.locator('.usados-mini').count(), 3);
  await foto('1-sugeridos');

  await tira.getByRole('button', { name: /Ver todos/ }).click();
  const cuadro = p.getByRole('dialog').filter({ hasText: 'Usados antes' });
  const usar = cuadro.getByRole('button', { name: 'Usar en este pedido' });
  assert.equal(await usar.isDisabled(), true, 'nada elegido de entrada');
  await cuadro.getByRole('button', { name: /^Color/ }).click();
  await foto('2-elegir');
  await usar.click();

  // Queda en el chat y pregunta a qué producto va, como logo.
  const cargar = p.getByRole('dialog').filter({ hasText: 'Cargar en un producto' });
  await cargar.getByRole('radio', { name: /Botella/ }).click();
  assert.equal(await cargar.getByRole('button', { name: 'Logo', exact: true }).getAttribute('aria-pressed'), 'true');
  await foto('3-producto');
  await cargar.getByRole('button', { name: 'Cargar', exact: true }).click();
  await cargar.waitFor({ state: 'hidden' });
  await p.locator('.msg-archivo', { hasText: 'cafe-color.svg' }).getByText(/Botella/).waitFor();
  await tira.waitFor({ state: 'hidden' });
  await p.waitForTimeout(CAPTURAS ? 3500 : 0);
  await foto('4-cargado');
  const { elegidos } = await api('GET', `/records/order/${nuevo.id}/logos`);
  assert.deepEqual(elegidos.map((e) => e.producto), [`BOT${RUN}`]);
  assert.deepEqual(errores, []);
  await p.close();
});

// 24/12/2026: «¿por qué no aparecen los bocetos en este pedido?». Están los del mismo pedido, con su producto, y de cada uno la última versión.
test('usados antes: los bocetos del mismo pedido, con el aviso de dónde están en uso', browser ? {} : { skip: 'sin Chromium' }, async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const emp = await api('POST', '/records/company', { props: { name: 'Vivero Los Aromos' } });
  const crear = (n) => api('POST', '/records/order', { props: { hs_order_name: n }, associations: [emp.id] });
  const viejo = await crear('PDV 90211 · Vivero Los Aromos'), ped = await crear('PDV 90456 · Vivero Los Aromos');
  const prods = [['CHB', 'Chomba piqué blanca'], ['CHA', 'Chomba piqué azul'], ['MOC', 'Mochila urbana'], ['JAR', 'Jarro térmico']].map(([c, n]) => [`${c}${RUN}`, n]);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${prods.map(([c, n], i) => `(${ped.id}, ${i}, '${c}', '${n}', 60)`).join(', ')};
     INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`);
  const p = await browser.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  const dibujo = async (fondo, texto) => {
    await p.setContent(`<div style="width:600px;height:400px;background:${fondo};display:grid;place-items:center;font:600 34px sans-serif;color:#1f2937"><div style="text-align:center">${marca('#2f6f4f', '#f3f7ee', 60).replace('<svg', '<svg width="260"')}<p>${texto}</p></div></div>`);
    return p.locator('div').first().screenshot();
  };
  const subir = async (rec, nombre, texto, fondo, [producto, producto_nombre]) => api('POST', `/records/order/${rec.id}/bocetos`, form(nombre, await dibujo(fondo, texto), { producto, producto_nombre }, 'image/png'));
  await subir(viejo, 'Boceto - 90211 - botella.png', 'Botella 500 ml', '#e8eef6', ['BOT', 'Botella 500 ml']);
  await subir(ped, 'Boceto - 90456 - blanca frente.png', 'Frente', '#f4f4f1', prods[0]);
  const blanca = await subir(ped, 'Boceto - 90456 - blanca manga.png', 'Manga derecha', '#f4f4f1', prods[0]);
  await api('POST', `/bocetos/${blanca.id}/usar`, { order_id: ped.id, producto: prods[1][0], producto_nombre: prods[1][1] });
  const mochila = await subir(ped, 'Boceto - 90456 - mochila.png', 'Mochila', '#ecebf5', prods[2]);
  await api('PATCH', `/bocetos/${mochila.id}`, { estado: 'para_aprobar' });
  const jarro = await subir(ped, 'Boceto - 90456 - jarro.png', 'Jarro', '#f5eee6', prods[3]);
  sql(`UPDATE bocetos SET cliente = 'espera' WHERE id = ${jarro.id}`);

  await p.goto(`${CRM}/orders/${ped.id}`);
  const reloj = p.getByRole('button', { name: /usados antes/i }).first();
  if (!(await reloj.waitFor({ timeout: 6000 }).then(() => true, () => false))) await p.getByRole('button', { name: /conversaci/i }).first().click();
  await reloj.click();
  const cuadro = p.getByRole('dialog').filter({ hasText: 'Usados antes' });
  await cuadro.getByRole('button', { name: 'Bocetos', exact: true }).click();
  const tarjeta = (n) => cuadro.locator('.logo-op', { hasText: n });
  await tarjeta('Botella').waitFor();
  assert.equal(await cuadro.locator('.logo-op').count(), 4, 'el frente (v1) ya tiene una versión más nueva');
  const chomba = await tarjeta('En uso en este pedido').filter({ hasText: 'Chomba' }).innerText();
  assert.match(chomba, /Chomba piqué blanca y Chomba piqué azul|Chomba piqué azul y Chomba piqué blanca/);
  assert.match(await tarjeta('Mochila urbana').innerText(), /Para aprobar/);
  assert.match(await tarjeta('Jarro térmico').innerText(), /Esperando al cliente/);
  assert.doesNotMatch(await tarjeta('Botella').innerText(), /En uso|Para aprobar|Esperando/);
  await tarjeta('Botella').locator('.logo-op-btn').click();
  await cuadro.getByRole('button', { name: 'Usar en este pedido' }).waitFor();
  await tarjeta('Chomba').locator('.logo-op-btn').click();
  await cuadro.getByRole('button', { name: 'Usar en otro producto' }).waitFor();
  const foto = async (n) => { if (CAPTURAS) { await p.waitForTimeout(700); await p.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  await foto('5-mismo-pedido');
  await p.setViewportSize({ width: 390, height: 844 });
  await foto('6-mismo-pedido-celular');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'entra en el celular');
  assert.deepEqual(errores, []);
  await p.close();
});
