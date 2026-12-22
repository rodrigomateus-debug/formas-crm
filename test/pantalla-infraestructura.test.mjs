import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
test('Salud del Hub muestra los tiempos y admite el informe anterior sin métricas', async t => {
  let navegador;
  try { navegador = await chromium.launch(); } catch (e) {
    if (process.env.CI) throw e;
    return t.skip('Sin Chromium');
  }
  t.after(() => navegador.close());
  const p = await navegador.newPage();
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', e => errores.push(e.message));
  const lecturas = { grupo: 'lecturas', n: 1000, ok: 900, rapidas: 864, ms: 80000, ocupada: 2, cargas: 100, aciertos: 87 };
  const acciones = { grupo: 'acciones', n: 1000, ok: 1000, rapidas: 970, ms: 130000, ocupada: 0, cargas: 0, aciertos: 0 };
  const informe = { at: '2026-12-21T08:00:00Z', base: {}, consultas: [], minutosOcupados: 0,
    tiemposApi: { grupos: [lecturas, acciones], rutas: [{ ...lecturas, ruta: 'GET /api/meta' }] } };
  await p.route('**/api/salud/base', r => r.fulfill({ json: { informe, semaforo: 'verde', alertas: [], tablas: [], corridas: [] } }));
  const abrir = async () => {
    await p.goto(CRM + '/settings');
    await p.getByRole('button', { name: 'Salud del Hub' }).click();
    await p.getByText(/Último informe/).first().waitFor();
  };
  await abrir();
  const panel = p.locator('.panel').filter({ has: p.getByRole('heading', { name: 'Solidez del Hub' }) });
  await panel.getByText('Tiempos de la API en 24 h').waitFor();
  const texto = await panel.innerText();
  assert.match(texto, /Lecturas · 96\s?% en menos de 1 s/);
  assert.match(texto, /Acciones · 97\s?% en menos de 500 ms/);
  assert.match(texto, /0,1\s?% de las solicitudes/);
  assert.match(texto, /87\s?% de 100 aperturas/);
  await panel.getByText('Rutas con más tiempo acumulado').click();
  await panel.getByText('GET /api/meta').waitFor();
  delete informe.tiemposApi;
  await abrir();
  await panel.getByText('Mostrar detalle').waitFor();
  assert.equal(await panel.getByText('Tiempos de la API en 24 h').count(), 0);
  assert.deepEqual(errores, []);
});
