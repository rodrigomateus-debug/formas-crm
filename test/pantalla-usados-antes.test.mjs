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
