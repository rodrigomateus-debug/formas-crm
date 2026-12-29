// Prueba de PANTALLA de la carga de bultos de Depósito con conexión lenta (Rodrigo 29/12/2026: «escribí y lo quise borrar y se
// empezó a flickear»; docs/BUGS.md #25). Los campos solo pueden mostrar lo que se escribió. Datos inventados (repositorio público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), DIA = '2026-11-25';
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());
const api = async (method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const t = await res.text(); assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`); return JSON.parse(t);
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Una tarjeta nueva con un producto, abierta en la pantalla. `lento`: cuánto tarda cada respuesta.
async function abrir(i, cantidad = 5000, lento = 700) {
  const dep = await api('POST', '/users', { name: `Bultos ${RUN}${i}`, role: 'member', perfiles: ['deposito'] });
  const D = { 'x-dev-user': dep.email }, n = String(5000000 + ((Date.now() + i) % 900000)), t = `bul${RUN}${i}`;
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Bultos` } });
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', 'Bultos ${RUN}${i}', 'en produccion');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES ('${t}a', ${id}, '${t}', 0, 'Llavero ${RUN}${i}', ${cantidad}, 'listo para entregar', '${DIA}')`);
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 800 }, extraHTTPHeaders: D }), p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  const red = { guardar: lento, leer: lento, falla: false };
  await p.route('**/api/deposito/dia', async (r) => { const x = await r.fetch({ url: `${CRM}/api/deposito/dia?fecha=${DIA}` }); await espera(red.leer); await r.fulfill({ response: x }).catch(() => {}); });
  await p.route('**/api/deposito/bultos', async (r) => { await espera(red.guardar); if (red.falla) return r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"De prueba"}' }); await r.continue(); });
  await p.goto(`${CRM}/`);
  await p.locator('.dep-sentido', { hasText: /sale/i }).click();
  await p.locator('.dep-fila', { hasText: n }).first().click();
  const g = p.locator('.dep-producto').first();
  await g.waitFor();
  const entran = g.getByLabel(/^Entran por bulto/).first(), bultos = g.getByLabel(/^Bultos/).first();
  // Cada cuadro, lo que muestran los campos.
  await p.evaluate(() => { window.vistos = []; let antes = ''; const mirar = () => { const v = [...document.querySelectorAll('.dep-producto .dep-renglon')].map((r) => [...r.querySelectorAll('.dep-num input')].map((x) => x.value || '-').join('/')).join(' | ');
    if (v !== antes) { antes = v; window.vistos.push(v); } requestAnimationFrame(mirar); }; mirar(); });
  const vistos = () => p.evaluate(() => window.vistos.splice(0));
  const guardado = async () => (await api('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).tarjetas.find((x) => x.pdv === n).renglones?.map((r) => [r.cantidad, r.por_caja ?? null]) ?? null;
  const quieto = async () => { await p.locator('.dep-bultos-estado', { hasText: 'Guardado' }).waitFor(); await espera(red.leer + 300); };
  return { ctx, p, g, n, red, entran, bultos, vistos, guardado, quieto };
}

test('bultos con conexión lenta: escribir, borrar y volver a escribir no muestra nada que no se escribió', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(1);
  await b.vistos();
  await b.entran.fill('1788'); await espera(1200);       // el primero está viajando
  await b.entran.fill(''); await espera(1300);
  await b.bultos.fill(''); await espera(1300);
  await b.bultos.fill('4'); await b.quieto();
  assert.deepEqual(await b.vistos(), ['1788/3', '-/3', '-/-', '-/4']);
  assert.deepEqual(await b.guardado(), [[4, null]]);
  await b.ctx.close();
});

test('bultos: si no se pudo guardar, lo escrito queda y sale con el próximo cambio', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(2, 5000, 100);
  b.red.falla = true;
  await b.entran.fill('300');
  await b.p.getByText(/No se guardaron los bultos/).first().waitFor();
  assert.deepEqual([await b.entran.inputValue(), await b.bultos.inputValue()], ['300', '17']);
  b.red.falla = false;
  await b.entran.fill('250'); await b.quieto();
  assert.deepEqual(await b.guardado(), [[20, 250]]);
  await b.ctx.close();
});

test('bultos: volver a la tarjeta con el guardado en camino muestra lo último', { skip: navegador ? false : motivo }, async () => {
  const b = await abrir(3);
  await b.p.setViewportSize({ width: 390, height: 844 });
  await b.p.locator('.dep-volver').waitFor();
  await b.g.getByLabel(/^Entran por bulto/).first().fill('300');
  await b.p.locator('.dep-volver').click();
  await b.p.locator('.dep-fila', { hasText: b.n }).first().click();
  await b.g.waitFor();
  assert.equal(await b.entran.inputValue(), '300');
  await espera(2500);
  assert.equal(await b.entran.inputValue(), '300');
  assert.deepEqual(await b.guardado(), [[17, 300]]);
  await b.ctx.close();
});
