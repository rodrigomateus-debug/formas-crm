// Campañas, documentos y sesión simulados. La navegación y la pantalla son las del Hub compilado.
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
  let subido = false;
  const doc = { id: 73, nombre: 'Catálogo de verano', categoria: 'catalogo', paginas: 1, tiene_tapa: 1, tiene_mini: 1,
    enlaces: 0, visitas: 0, visitantes: 0, created_at: '2026-11-01', owner_name: 'Eros Presa' };
  await p.route('**/api/**', async r => {
    const req = r.request(), path = new URL(req.url()).pathname;
    const ok = json => r.fulfill({ json });
    if (path === '/api/meta') {
      const me = { id, name: 'Eros Presa', email: 'eros@ejemplo.test', role: 'member', active: 1, profile: 'comercial', perfiles: '["marketing"]' };
      return ok({ me, users: [me], properties: [], pipelines: [], teams: [], tags: [], superadmin: verComo,
        real_user: verComo ? { id: 1, name: 'Administrador' } : undefined });
    }
    if (path === '/api/documentos') {
      if (req.method() === 'GET') return ok({ documentos: subido ? [doc] : [] });
      subido = true;
      return ok({ id: doc.id });
    }
    if (path === '/api/documentos/73/enlaces') return ok({ token: 'ejemplo' });
    if (path === '/api/documentos/73') return ok({ documento: doc, enlaces: [], visitas: [] });
    if (path === '/api/documentos/73/tapa') return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="90"/>' });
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
        puede: { editar: true, probar: true, borrar: true, pedir_revision: true, cancelar: true },
        envios: { salteados: {} }, eventos: [], envio_real: false, tope: 2 });
    }
    return req.method() === 'GET' ? r.continue() : ok({});
  });
}

async function nuevaCampana(p) {
  await p.goto('/marketing?t=campanas');
  await p.getByRole('button', { name: 'Nueva campaña' }).click();
  await p.getByPlaceholder('Ej.: Catálogo de fin de año').fill('Colección de verano');
  await p.getByRole('dialog').getByRole('combobox').click();
  await p.getByRole('option', { name: 'Novedades' }).click();
  return p.getByRole('dialog').getByRole('button', { name: 'Crear', exact: true });
}

async function nuevoDocumento(p) {
  await p.goto('/documentos');
  await p.getByRole('button', { name: 'Subir PDF' }).click();
  const modal = p.getByRole('dialog', { name: 'Subir PDF' });
  await modal.locator('input[type=file]').setInputFiles({ name: 'Catálogo de verano.pdf', mimeType: 'application/pdf', buffer: await p.pdf() });
  return modal.getByRole('button', { name: 'Subir', exact: true });
}

// Adelantar hasta el impacto y medir la punta en la pantalla, con todas las transformaciones del SVG.
async function verificarFlechazo(p, nombre) {
  const boton = p.getByRole('button', { name: nombre, exact: true });
  const distancia = await boton.evaluate(b => {
    const escena = document.querySelector('.eros-vuelo');
    for (const a of escena.getAnimations({ subtree: true })) {
      a.currentTime = a.effect.getTiming().duration * .56;
    }
    const punta = escena.querySelector('.eros-punta');
    const { x, y } = new DOMPoint().matrixTransform(punta.getScreenCTM());
    const r = b.getBoundingClientRect();
    return Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
  });
  assert.ok(distancia < 2, `La flecha erró el centro de «${nombre}» por ${distancia}px`);
  await p.locator('.eros-vuelo').waitFor({ state: 'detached', timeout: 4500 });
  assert.equal(await p.getByRole('dialog', { name: nombre === 'Mandar prueba' ? 'Mandar una prueba' : 'Crear enlace' }).count(), 0);
}

test('El arquero aparece una vez por campaña, después de crear o duplicar', { skip: motivo }, async t => {
  const p = await pagina(t);
  await preparar(p);
  const crear = await nuevaCampana(p);
  const vuelo = p.locator('.eros-vuelo');
  const nombre = p.getByPlaceholder('Ej.: Catálogo de fin de año');
  await nombre.fill('Error');
  await crear.click();
  await p.getByText('No se pudo crear').waitFor();
  assert.equal(await vuelo.count(), 0);
  await nombre.fill('Colección de verano');
  await crear.click();
  await vuelo.waitFor();
  assert.equal(await vuelo.getAttribute('aria-hidden'), 'true');
  assert.equal(await vuelo.evaluate(e => getComputedStyle(e).pointerEvents), 'none');
  assert.equal(await vuelo.textContent(), '');
  await p.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Verano');
  await verificarFlechazo(p, 'Mandar prueba');
  await p.getByRole('button', { name: 'Guardar', exact: true }).click();
  await p.getByText('Campaña guardada').waitFor();
  assert.equal(await vuelo.count(), 0);
  await p.getByRole('button', { name: 'Duplicar', exact: true }).click();
  await p.getByText('Campaña duplicada', { exact: true }).waitFor();
  await vuelo.waitFor();
  for (const [ir, titulo] of [['goBack', 'Colección de verano'], ['goForward', 'Copia de verano'], ['reload', 'Copia de verano']]) {
    await p[ir]();
    await p.getByRole('heading', { name: new RegExp(titulo) }).waitFor();
    assert.equal(await vuelo.count(), 0);
  }
});

test('En el celular, solo al subir el PDF y nunca al abrirlo o crear un enlace', { skip: motivo }, async t => {
  const p = await pagina(t, { viewport: { width: 375, height: 715 } });
  await preparar(p);
  const subir = await nuevoDocumento(p);
  const vuelo = p.locator('.eros-vuelo');
  await p.route('**/api/documentos', r => r.fulfill({ status: 400, json: { error: 'Falló la subida' } }), { times: 1 });
  await subir.click();
  await p.getByText('Falló la subida').waitFor();
  assert.equal(await vuelo.count(), 0);
  await subir.click();
  await vuelo.waitFor();
  const detalle = p.getByRole('dialog', { name: 'Catálogo de verano' });
  await detalle.waitFor();
  assert.ok(await vuelo.evaluate(e => e.clientWidth <= 100 && document.documentElement.scrollWidth <= innerWidth));
  await verificarFlechazo(p, 'Crear enlace');
  await detalle.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await vuelo.waitFor({ state: 'detached' });
  await p.getByText('Catálogo de verano', { exact: true }).click();
  await detalle.waitFor();
  assert.equal(await vuelo.count(), 0);
  await detalle.getByRole('button', { name: 'Crear enlace' }).click();
  await p.getByRole('button', { name: 'Crear y copiar' }).click();
  await p.getByRole('dialog', { name: 'Crear enlace' }).waitFor({ state: 'detached' });
  assert.equal(await vuelo.count(), 0);
});

for (const [quien, sesion, opciones] of [
  ['otra cuenta con el mismo nombre', { id: 99 }],
  ['«Ver como»', { verComo: true }],
  ['movimiento reducido', {}, { reducedMotion: 'reduce' }],
]) {
  test(`Sin vuelo con ${quien}`, { skip: motivo }, async t => {
    const p = await pagina(t, opciones);
    await preparar(p, sesion);
    const sinVuelo = async () => {
      assert.equal(await p.locator('.eros-vuelo').count(), 0);
      assert.equal(await p.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('VueloEros'))), false);
    };
    const crear = await nuevaCampana(p);
    await crear.click();
    await p.getByRole('heading', { name: /Colección de verano/ }).waitFor();
    await sinVuelo();
    await p.getByRole('button', { name: 'Duplicar', exact: true }).click();
    await p.getByRole('heading', { name: /Copia de verano/ }).waitFor();
    await sinVuelo();
    const subir = await nuevoDocumento(p);
    await subir.click();
    await p.getByRole('dialog', { name: 'Catálogo de verano' }).waitFor();
    await sinVuelo();
  });
}
