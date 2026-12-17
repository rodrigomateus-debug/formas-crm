// Campañas y sesión simuladas. La navegación y la pantalla son las del Hub compilado.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const baseURL = process.env.CRM_URL ?? 'http://localhost:8787';
let navegador, motivo;
try {
  const { chromium } = await import('playwright');
  navegador = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
} catch (e) {
  if (process.env.CI) throw e;
  motivo = e.message.split('\n')[0];
}
after(() => navegador?.close());

async function pagina(t, opciones = {}) {
  const p = await navegador.newPage({ baseURL, serviceWorkers: 'block', ...opciones });
  const errores = [];
  p.on('pageerror', e => errores.push(e.message));
  t.after(async () => { await p.close(); assert.deepEqual(errores, []); });
  p.setDefaultTimeout(10000);
  await p.route('**/*', r => new URL(r.request().url()).origin === new URL(baseURL).origin ? r.continue() : r.abort());
  return p;
}

async function preparar(p, { id = 84378462, verComo = false } = {}) {
  await p.addInitScript(() => {
    localStorage.setItem('chispin.hola', '1');
    localStorage.setItem('chispin.charla', new Date().toISOString().slice(0, 10));
  });
  await p.route('**/api/**', async r => {
    const req = r.request(), path = new URL(req.url()).pathname;
    const ok = json => r.fulfill({ json });
    if (path === '/api/meta') {
      const me = { id, name: 'Eros Presa', email: 'eros@ejemplo.test', role: 'member', active: 1, profile: 'comercial', perfiles: '["marketing"]' };
      return ok({ me, users: [me], properties: [], pipelines: [], teams: [], tags: [], superadmin: verComo,
        real_user: verComo ? { id: 1, name: 'Administrador' } : undefined });
    }
    if (path === '/api/ideas') return ok({ ideas: [] });
    if (path === '/api/pedidos/festejos') return ok({ pedidos: [] });
    if (path === '/api/marketing/plantillas') return ok({ plantillas: [{ id: 7, nombre: 'Novedades' }] });
    if (path === '/api/marketing/campanas') {
      if (req.method() === 'POST') {
        if (req.postDataJSON().nombre === 'Error') return r.fulfill({ status: 400, json: { error: 'No se pudo crear' } });
        return ok({ id: 37 });
      }
      return ok({ campanas: [], tope: 2, temas: [], envio_real: false });
    }
    if (path === '/api/marketing/segmentos') return ok({ segmentos: [] });
    if (path === '/api/marketing/opciones') return ok({ temas: [] });
    if (path.endsWith('/duplicar')) return ok({ id: 38 });
    if (path.endsWith('/vista-previa')) return ok({ html: '<p>¡Hola!</p>', texto: '', kb: 5, errores: [], avisos: [], conteo: null });
    if (/^\/api\/marketing\/campanas\/\d+$/.test(path)) {
      const numero = Number(path.split('/').pop());
      return ok({ id: numero, nombre: numero === 37 ? 'Colección de verano' : 'Copia de verano', estado: 'borrador', modo: 'prueba',
        asunto: 'Un verano a puro color', preheader: '', plantilla_id: 7, plantilla: 'Novedades', utm_campaign: 'verano',
        puede: { editar: true }, envios: { salteados: {} }, eventos: [], envio_real: false, tope: 2 });
    }
    return req.method() === 'GET' ? r.continue() : ok({});
  });
  await p.goto('/marketing?t=campanas');
  await p.getByRole('button', { name: 'Nueva campaña' }).click();
  await p.getByPlaceholder('Ej.: Catálogo de fin de año').fill('Colección de verano');
  await p.getByRole('dialog').getByRole('combobox').click();
  await p.getByRole('option', { name: 'Novedades' }).click();
  return p.getByRole('dialog').getByRole('button', { name: 'Crear', exact: true });
}

test('Eros festeja una vez al crear o duplicar, solo tras la confirmación', { skip: motivo }, async t => {
  const p = await pagina(t);
  const crear = await preparar(p);
  const festejo = p.locator('.eros-campana');
  const nombre = p.getByPlaceholder('Ej.: Catálogo de fin de año');
  await nombre.fill('Error');
  await crear.click();
  await p.getByText('No se pudo crear').waitFor();
  assert.equal(await festejo.count(), 0);
  await nombre.fill('Colección de verano');
  await crear.click();
  await festejo.getByText('Borrador creado').waitFor();
  assert.match(await festejo.innerText(), /Colección de verano/);
  assert.ok(await festejo.evaluate(e => e.getAnimations({ subtree: true }).length > 0));
  await p.keyboard.press('Escape');
  await festejo.waitFor({ state: 'detached' });
  await p.getByRole('button', { name: 'Duplicar', exact: true }).click();
  await festejo.getByText('Campaña duplicada').waitFor();
  assert.match(await festejo.innerText(), /Copia de verano/);
  await p.getByRole('button', { name: 'Cerrar festejo' }).click();
  await festejo.waitFor({ state: 'detached' });
  for (const [ir, titulo] of [['goBack', 'Colección de verano'], ['goForward', 'Copia de verano'], ['reload', 'Copia de verano']]) {
    await p[ir]();
    await p.getByRole('heading', { name: new RegExp(titulo) }).waitFor();
    assert.equal(await festejo.count(), 0);
  }
});

test('Eros respeta movimiento reducido en el celular y se va al editar', { skip: motivo }, async t => {
  const p = await pagina(t, { viewport: { width: 360, height: 690 }, reducedMotion: 'reduce' });
  const crear = await preparar(p);
  await crear.click();
  const festejo = p.locator('.eros-campana');
  await festejo.waitFor();
  assert.equal(await festejo.evaluate(e => e.getAnimations({ subtree: true }).length), 0);
  const { x, y, width, height } = await festejo.boundingBox();
  assert.ok(x >= 0 && y >= 0 && x + width <= 360 && y + height <= 690);
  await p.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Verano');
  await festejo.waitFor({ state: 'detached' });
  await p.getByRole('button', { name: 'Guardar', exact: true }).click();
  await p.getByText('Campaña guardada').waitFor();
  assert.equal(await festejo.count(), 0);
});

for (const [quien, sesion] of [['otra cuenta con el mismo nombre', { id: 99 }], ['«Ver como»', { verComo: true }]]) {
  test(`Sin festejo con ${quien}`, { skip: motivo }, async t => {
    const p = await pagina(t);
    const crear = await preparar(p, sesion);
    await crear.click();
    await p.getByRole('heading', { name: /Colección de verano/ }).waitFor();
    await p.getByRole('button', { name: 'Duplicar', exact: true }).click();
    await p.getByRole('heading', { name: /Copia de verano/ }).waitFor();
    await p.getByText('Campaña duplicada', { exact: true }).waitFor();
    assert.equal(await p.locator('.eros-campana').count(), 0);
    assert.equal(await p.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('FestejoEros'))), false);
  });
}
