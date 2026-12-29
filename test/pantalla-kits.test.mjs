// Prueba de PANTALLA de un artículo desglosado en piezas (29/12/2026): se escriben todas juntas (dos como mínimo), el original
// queda en gris como resumen, dice «Varios» si no coinciden y lo que se elige en él va a todas.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase as sql } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); navegador = await chromium.launch(); } catch (e) { motivo = e.message.split('\n')[0]; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}

test('Producción: desglosar en piezas y cargar desde el original', navegador ? {} : { skip: motivo }, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });
  const k = `pk-${RUN}`;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido ${k}`, unidad_de_negocio: 'CORPORATE', hs_pipeline_stage: CONFIRMADO } })).data;
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'a-${k}', 'Norte ${RUN}', 91), ('impresor', 'b-${k}', 'Sur ${RUN}', 92);
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado, entrega_real) VALUES ('${k}', ${ped.id}, '${k}', 1, 'PDV', '${k}', 'Cliente ${k}', 'CORPORATE', 'pedido al proveedor', '2090-03-10');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, cantidad, orden, entrega_real, impresor) VALUES
      ('${k}-k', ${ped.id}, '${k}', 0, 'Boligrafo ${RUN}', 'CORPORATE', 'pedido al proveedor', 100, 0, '2090-03-10', 'a-${k}'),
      ('${k}-t', ${ped.id}, '${k}', 0, 'Taza ${RUN}', 'CORPORATE', 'pedido al proveedor', 50, 1, '2090-03-10', 'b-${k}')`);
  const c = await navegador.newContext({ viewport: { width: 1600, height: 800 } });
  t.after(() => c.close());
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/produccion`);
  await p.getByLabel('Buscar', { exact: true }).fill(k);
  const fila = (n) => p.locator('tr.prod-art', { hasText: n }).first();
  const kit = fila(`Boligrafo ${RUN}`);
  await kit.waitFor();
  await p.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 1);

  await kit.locator('.prod-art-txt > .ellipsis').hover();
  await kit.getByRole('button', { name: /^Desglosar / }).click();
  const d = p.getByRole('dialog', { name: /^Desglosar / });
  const listo = d.getByRole('button', { name: 'Desglosar', exact: true });
  await d.getByLabel('Pieza 1').fill('Cuerpo');
  assert.equal(await listo.isDisabled(), true, 'con una sola no alcanza');
  await d.getByLabel('Pieza 2').fill('cuerpo');
  await d.getByText('Hay dos piezas con el mismo nombre.').waitFor();
  await d.getByLabel('Pieza 2').fill('Caja');
  await listo.click();
  await d.waitFor({ state: 'detached' });
  await p.locator('tr.prod-art-sub').nth(1).waitFor();

  // En gris, y el PDV sigue teniendo dos productos.
  assert.equal(await p.locator('tr.prod-art-resumen').count(), 1);
  const color = (f) => f.locator('.prod-art-txt > .ellipsis').first().evaluate((x) => getComputedStyle(x).color);
  assert.notEqual(await color(kit), await color(fila(`Taza ${RUN}`)));
  await p.locator('tr.prod-pdv').getByText('2 art.').waitFor();

  // No coinciden: «Varios». Elegido en el original, va a las dos.
  const piezas = (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.task_id === k).articulos.filter((a) => a.de);
  assert.equal((await call('PATCH', `/produccion/${piezas[0].task_id}`, { campo: 'impresor', valor: `b-${k}` })).status, 200);
  await p.reload();
  await p.getByLabel('Buscar', { exact: true }).fill(k);
  await kit.getByText(/Varios/).first().waitFor();
  assert.equal((await call('PATCH', `/produccion/${k}-k`, { campo: 'impresor', valor: `b-${k}` })).status, 200);
  await p.reload();
  await p.getByLabel('Buscar', { exact: true }).fill(k);
  await p.locator('tr.prod-art-sub').nth(1).waitFor();
  assert.equal(await kit.getByText(/Varios/).count(), 0);
  assert.deepEqual(errores, []);
});
