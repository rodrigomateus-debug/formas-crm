// La fecha de creación de los pedidos, clara (Rodrigo 18/12/2026: «es importante que esté bien clara la fecha de creación de
// los pedidos, tanto en Producción como en Pedidos»). En Pedidos, «Fecha de creación» es la del pedido en Finnegans
// (fecha_pedido), está entre las columnas de siempre y se ordena; el alta en el Hub (createdate) pasa a llamarse «Alta en el
// Hub», y las columnas guardadas de antes con el alta muestran la fecha de creación en su lugar.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const RUN = Date.now().toString(36);

test('las etiquetas: «Fecha de creación» es la de Finnegans y createdate es el alta en el Hub', async () => {
  const lista = (await api('GET', '/meta')).properties.filter((p) => p.object_type === 'order');
  assert.equal(lista.find((p) => p.name === 'fecha_pedido')?.label, 'Fecha de creación');
  assert.equal(lista.find((p) => p.name === 'createdate')?.label, 'Alta en el Hub');
});

test('pantalla Pedidos: columna «Fecha de creación» con la fecha de Finnegans, también en columnas guardadas de antes', opciones, async () => {
  const nombres = [`Fecha creación A ${RUN}`, `Fecha creación B ${RUN}`];
  const ids = [];
  for (const n of nombres) ids.push((await api('POST', '/records/order', { props: { hs_order_name: n } })).id);
  sql(`UPDATE records SET props = json_set(props, '$.fecha_pedido', '2026-03-05') WHERE id = ${Number(ids[0])}`);
  sql(`UPDATE records SET props = json_set(props, '$.fecha_pedido', '2026-11-20') WHERE id = ${Number(ids[1])}`);
  const ctx = await navegador.newContext({ viewport: { width: 1500, height: 900 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  try {
    const abrir = async () => {
      await p.goto(`${CRM}/orders`);
      await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill(RUN);
      await p.waitForFunction((n) => [...document.querySelectorAll('table tbody tr')].filter((tr) => tr.textContent.includes(n)).length === 2, RUN);
    };
    // Sin nada guardado: la columna está y muestra la fecha del pedido, con el mes en letras.
    await abrir();
    const encabezados = async () => (await p.locator('table thead th').allInnerTexts()).map((s) => s.trim().toLowerCase());
    assert.ok((await encabezados()).some((h) => h.startsWith('fecha de creación')), (await encabezados()).join(' | '));
    assert.ok(!(await encabezados()).some((h) => h.startsWith('alta en el hub')));
    const fila = (n) => p.locator('table tbody tr', { hasText: n });
    assert.match(await fila(nombres[0]).innerText(), /05 (de )?mar\.? (de )?2026/);
    assert.match(await fila(nombres[1]).innerText(), /20 (de )?nov\.? (de )?2026/);

    // Se ordena por ella: el clic en el encabezado pone primero la más vieja o la más nueva.
    await p.locator('table thead th', { hasText: 'Fecha de creación' }).first().click();
    await p.waitForTimeout(800);
    const orden1 = (await p.locator('table tbody tr').allInnerTexts()).filter((t) => t.includes(RUN)).map((t) => (t.includes(nombres[0]) ? 'A' : 'B')).join('');
    await p.locator('table thead th', { hasText: 'Fecha de creación' }).first().click();
    await p.waitForTimeout(800);
    const orden2 = (await p.locator('table tbody tr').allInnerTexts()).filter((t) => t.includes(RUN)).map((t) => (t.includes(nombres[0]) ? 'A' : 'B')).join('');
    assert.deepEqual([orden1, orden2].sort(), ['AB', 'BA']);

    // Columnas guardadas de antes (con el alta y sin la fecha de creación): se ve la fecha de creación en su lugar.
    await p.evaluate(() => {
      localStorage.setItem('crm.view.order', JSON.stringify({ groups: [], columns: ['hs_pipeline_stage', 'createdate'], sort: 'hs_lastmodifieddate', dir: 'desc' }));
      localStorage.setItem('crm.view.order.fecha-creacion', '1');
    });
    await abrir();
    const h = await encabezados();
    assert.ok(h.some((x) => x.startsWith('fecha de creación')), h.join(' | '));
    assert.ok(!h.some((x) => x.startsWith('alta en el hub')), h.join(' | '));
  } finally {
    await ctx.close();
    for (const id of ids) await api('DELETE', `/records/order/${id}`).catch(() => {});
  }
});

test.after(async () => { await navegador?.close(); });
