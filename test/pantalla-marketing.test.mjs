import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.CRM_URL ?? 'http://localhost:8787';
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); }
catch (e) { if (process.env.CI) throw e; }
after(() => browser?.close());
const opciones = browser ? {} : { skip: 'Sin Chromium' };
async function pagina(t, width = 1366) {
  const p = await browser.newPage({ baseURL, serviceWorkers: 'block', viewport: { width, height: 820 } });
  const errores = [];
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => errores.push(e.message));
  t.after(async () => { await p.close(); assert.deepEqual(errores, []); });
  return p;
}

test('Marketing agrupa los conteos, los renueva al actualizar y un 429 no se guarda como cambio', opciones, async t => {
  const p = await pagina(t);
  const segmentos = Array.from({ length: 24 }, (_, i) => ({
    id: i + 1, nombre: 'Lista ' + (i + 1), tipo: 'fijo', miembros: 5, regla: { groups: [] }, exclusiones: {},
  }));
  let total = 2, llamadas = 0;
  await p.route('**/api/marketing/segmentos', r => r.fulfill({ json: { segmentos } }));
  await p.route('**/api/marketing/segmentos/conteos', r => {
    llamadas++;
    const { ids } = r.request().postDataJSON();
    assert.equal(r.request().headers()['x-clave-cambio'], undefined);
    if (!total) return r.fulfill({ status: 429, json: { error: 'Base ocupada', reintentar: true } });
    return r.fulfill({ json: { conteos: Object.fromEntries(ids.map(id => [id, total])) } });
  });
  const ver = n => p.waitForFunction(n => {
    const filas = [...document.querySelectorAll('.content tbody td.numcell')];
    return filas.length === 24 && filas.every(f => f.textContent === String(n));
  }, n);
  const actualizar = p.locator('.bv-acciones button[title="Actualizar"]').last();
  await p.goto('/marketing');
  await ver(2);
  assert.equal(llamadas, 4);
  total = 3;
  await actualizar.click();
  await ver(3);
  assert.equal(llamadas, 8);
  total = 0;
  await actualizar.click();
  await p.getByText(/Faltan conteos/).waitFor();
  await p.getByRole('tab', { name: 'Plantillas', exact: true }).click();
  await p.waitForTimeout(1400);
  assert.equal(llamadas, 9);
  assert.equal(await p.locator('.aviso-guardando').count(), 0);
  assert.equal(await p.evaluate(() => localStorage.getItem('crm:fila-cambios')), null);
});

test('Los cambios sin guardar impiden probar, revisar, aprobar o programar la versión anterior', opciones, async t => {
  const p = await pagina(t);
  await p.route('**/api/marketing/campanas/*', r => {
    const id = Number(r.request().url().split('/').pop());
    const estado = ['borrador', 'en_revision', 'aprobada'][id - 1];
    return r.fulfill({ json: { id, nombre: 'Campaña de prueba', estado, modo: 'prueba', asunto: 'Inicial', preheader: '',
      puede: { editar: true, probar: true, pedir_revision: id === 1, aprobar: id === 2, programar: id === 3 },
      envios: { salteados: {} }, eventos: [], envio_real: false, tope: 2 } });
  });
  await p.route('**/api/marketing/campanas/*/vista-previa', r => r.fulfill({ json: { html: '', texto: '', errores: [], avisos: [], kb: 1 } }));
  for (const [i, name] of ['Pedir revisión', 'Aprobar', 'Programar'].entries()) {
    await p.goto('/marketing/campanas/' + (i + 1));
    const boton = p.getByRole('button', { name, exact: true });
    const asunto = p.getByLabel('Asunto', { exact: true });
    assert.ok(await boton.isEnabled());
    await asunto.fill('Cambio pendiente');
    assert.ok(await boton.isDisabled());
    assert.ok(await p.getByRole('button', { name: 'Mandar prueba' }).isDisabled());
    await p.getByRole('button', { name: 'Descartar cambios' }).click();
    await p.waitForFunction(() => [...document.querySelectorAll('input')].some(x => x.value === 'Inicial'));
    assert.ok(await boton.isEnabled());
  }
});

test('En celular se ve Guardar y se puede seguir editando al intentar salir de Plantillas', opciones, async t => {
  const p = await pagina(t, 360);
  await p.goto('/marketing/plantillas/nueva');
  const guardar = p.locator('.mkc .page-head').getByRole('button', { name: 'Guardar', exact: true });
  await guardar.waitFor();
  const b = await guardar.boundingBox();
  assert.ok(b && b.x + b.width <= 360, 'Guardar tiene que quedar dentro de la pantalla');
  const nombre = p.getByLabel('Nombre de la plantilla');
  await nombre.fill('Edición sin guardar');
  let aviso = false;
  p.once('dialog', d => { aviso = true; return d.dismiss(); });
  await p.getByRole('link', { name: '← Plantillas' }).click();
  assert.ok(aviso);
  assert.equal(await nombre.inputValue(), 'Edición sin guardar');
});
