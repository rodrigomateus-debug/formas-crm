// Prueba de PANTALLA de la «Entrega real» calculada del PDV (22/12/2026): con varios artículos se ve como texto, no
// como botón, y cambia sola al cambiar la de un artículo; con un solo producto se sigue cambiando desde el PDV.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
if (chromium) try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());

test('Producción: la entrega real del PDV sale de sus artículos', navegador ? {} : { skip: motivo }, async (t) => {
  const RUN = Date.now().toString(36), N = 1360000 + Math.floor(Math.random() * 9000);
  const sql = (command) => enLaBase(command);
  // Siempre el año que viene: la pantalla escribe el año solo cuando no es el actual.
  const A = new Date().getFullYear() + 1, AA = String(A).slice(2);
  // Como en producción, con la réplica apagada: si no, solo se edita Formas Shop y ninguna fecha de Corporate es un botón.
  const config = async (method, body) => (await fetch(`${CRM}/api/produccion/config`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })).json();
  const antes = await config('GET');
  t.after(() => config('PUT', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  await config('PUT', { replica_clickup: false });
  const [a, b] = [`hub-pe-${RUN}-a`, `hub-pe-${RUN}-b`];
  t.after(() => sql(`DELETE FROM produccion WHERE pdv_task IN ('${a}', '${b}')`));
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, nombre, npdv, unidad, cliente, estado, entrega_real, talles_v, creado, cantidad, orden) VALUES
    ('${a}', '${a}', 1, 'PDV - ${N}', '${N}', 'CORPORATE', 'Varios ${RUN}', 'en revision', '${A}-01-25', 999, '2026-12-01', NULL, 0),
    ('${a}-1', '${a}', 0, 'Botella ${RUN}', NULL, 'CORPORATE', NULL, 'en revision', '${A}-01-17', 0, '2026-12-01', 10, 1),
    ('${a}-2', '${a}', 0, 'Mochila ${RUN}', NULL, 'CORPORATE', NULL, 'en revision', '${A}-01-25', 0, '2026-12-01', 10, 2),
    ('${b}', '${b}', 1, 'PDV - ${N + 1}', '${N + 1}', 'CORPORATE', 'Uno ${RUN}', 'en revision', '${A}-01-20', 999, '2026-12-01', NULL, 0),
    ('${b}-1', '${b}', 0, 'Cuaderno ${RUN}', NULL, 'CORPORATE', NULL, 'en revision', '${A}-01-20', 0, '2026-12-01', 10, 1)`);
  const p = await (await navegador.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' })).newPage();
  await p.goto(`${CRM}/produccion`);
  const fila = p.locator('tr', { hasText: String(N) }).first();
  await fila.waitFor();
  assert.match((await fila.locator('.fecha-calculada').innerText()).trim(), new RegExp(`^\\S+ 25/01/${AA}$`));
  assert.match(await fila.locator('.fecha-calculada').getAttribute('title'), /Se calcula sola/);
  assert.equal(await p.getByRole('button', { name: new RegExp(`Entrega real del PDV ${N}:`) }).count(), 0);
  assert.equal(await p.getByRole('button', { name: new RegExp(`Entrega real del PDV ${N + 1}:`) }).count(), 1, 'con un solo producto se cambia desde el PDV');
  // Cambiar la del artículo desde la pantalla: la del PDV la sigue sin recargar.
  await p.getByRole('button', { name: new RegExp(`Entrega real de Mochila ${RUN}:`) }).click();
  await p.locator('.popover').getByRole('button', { name: 'Quitar fecha' }).click();
  await p.waitForFunction(([n, f]) => [...document.querySelectorAll('tr')].find((r) => r.textContent.includes(n))?.querySelector('.fecha-calculada')?.textContent.includes(f), [String(N), `17/01/${AA}`], { timeout: 10_000 });
});
