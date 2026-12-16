// Regresiones de interfaz. Requiere el Hub local con la sesión de desarrollo de administrador.
// Playwright queda fuera de npm test. Las escrituras se interceptan en el navegador.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = new URL(process.env.CRM_URL || 'http://localhost:8787');
assert(['localhost', '127.0.0.1'].includes(base.hostname), 'Usá el Hub local para estas pruebas.');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => { await browser?.close(); });

async function pagina(t, width = 1212) {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errores, []); });
  await page.route('**/*', (r) => {
    const req = r.request();
    if (new URL(req.url()).origin !== base.origin) return r.abort();
    return req.method() === 'GET' ? r.continue() : r.fulfill({ json: { ok: true } });
  });
  return page;
}

const boton = (page, name) => page.getByRole('button', { name, exact: true });
const ver = (page, text) => page.getByText(text, { exact: true }).first().waitFor();
const tieneFoco = (el) => el.evaluate((n) => document.activeElement === n);

test('Tareas permite llegar al último registro y oculta la página anterior si falla el filtro', async (t) => {
  const page = await pagina(t);
  let fallo = false;
  await page.route('**/api/tasks?**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (!q.has('offset')) return r.fallback();
    if (fallo) return r.fulfill({ status: 503, json: { error: 'Servicio interrumpido' } });
    const inicio = Number(q.get('offset')), cantidad = Number(q.get('limit'));
    const total = cantidad + 1;
    const results = Array.from({ length: Math.min(total - inicio, cantidad) }, (_, i) => ({
      id: inicio + i + 1, subject: 'Llamar ' + (inicio + i + 1), status: 'NOT_STARTED', links: [], meta: {},
    }));
    return r.fulfill({ json: { total, results } });
  });
  await page.goto('/tasks');
  await ver(page, '1–500 de 501');
  await boton(page, 'Siguiente').click();
  await ver(page, '501–501 de 501');
  await boton(page, 'Tabla').click();
  await ver(page, '1–200 de 201');
  await boton(page, 'Siguiente').click();
  await ver(page, '201–201 de 201');
  fallo = true;
  await boton(page, 'Vencidas').click();
  const aviso = page.getByRole('alert').filter({ hasText: 'Servicio interrumpido' });
  await aviso.waitFor();
  assert.equal(await page.locator('.grid-tasks tbody tr').count(), 0);
  fallo = false;
  await boton(aviso, 'Reintentar').click();
  await ver(page, '1–200 de 201');
});

test('Atrás y Escape protegen la tarea y devuelven el foco al cerrar', async (t) => {
  const page = await pagina(t);
  await page.goto('/contacts');
  await page.locator('a.nav-link[href="/tasks"]').click();
  const nueva = boton(page, 'Nueva tarea');
  await nueva.click();
  const titulo = page.getByPlaceholder('Título de la tarea');
  await titulo.fill('Conservar este borrador');
  page.once('dialog', (d) => d.dismiss());
  await page.goBack();
  await page.waitForURL('**/tasks');
  assert.equal(await titulo.inputValue(), 'Conservar este borrador');
  page.once('dialog', (d) => d.accept());
  await page.keyboard.press('Escape');
  await titulo.waitFor({ state: 'hidden' });
  assert(await tieneFoco(nueva));
});

test('Usuarios mantiene el teclado dentro de Perfiles y revierte un número rechazado', async (t) => {
  const page = await pagina(t);
  const usuario = { id: 98765, name: 'Azul Parra', email: 'azul@example.com', profile: 'comercial', role: 'member', active: 1, whatsapp: '1112345678' };
  const cambios = [];
  await page.route('**/api/users', (r) => r.fulfill({ json: [usuario] }));
  await page.route('**/api/users/98765', (r) => {
    cambios.push(r.request().postDataJSON());
    return r.fulfill({ status: 400, json: { error: 'Número rechazado' } });
  });
  await page.goto('/settings');
  await boton(page, 'Editar permisos de Azul Parra').click();
  await boton(page, 'Perfiles de Azul Parra').click();
  assert(await tieneFoco(page.locator('.multipick-pop input').first()));
  await page.keyboard.press('Tab');
  await page.keyboard.press('s');
  await page.keyboard.press('Escape');
  await page.locator('.multipick-pop').waitFor({ state: 'hidden' });
  const telefono = page.getByLabel('WhatsApp de Azul Parra', { exact: true });
  await telefono.fill('000');
  await page.keyboard.press('Escape');
  await page.getByRole('alert').filter({ hasText: 'Número rechazado' }).waitFor();
  assert.deepEqual(cambios, [{ whatsapp: '000' }]);
  assert.equal(await telefono.inputValue(), usuario.whatsapp);
});

test('En móvil se puede llegar al último contacto, incluso con más de 500', async (t) => {
  const page = await pagina(t, 390);
  await page.route('**/api/meta', async (r) => {
    const datos = await (await r.fetch()).json();
    datos.me = { ...datos.me, profile: 'comercial', perfiles: '["comercial"]', role: 'member' };
    return r.fulfill({ json: datos });
  });
  await page.route('**/api/records/contact?**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    const inicio = Number(q.get('offset')), limite = Number(q.get('limit'));
    const total = 605;
    const results = Array.from({ length: Math.min(limite, total - inicio) }, (_, i) => ({
      id: inicio + i + 1, name: 'Contacto ' + (inicio + i + 1), props: {},
    }));
    return r.fulfill({ json: { total, results } });
  });
  await page.goto('/contacts');
  await ver(page, 'Contacto 1');
  const siguiente = boton(page, 'Siguiente');
  for (let i = 1; i <= 20; i++) {
    await siguiente.click();
    await ver(page, 'Contacto ' + (i * 30 + 1));
  }
  await ver(page, 'Contacto 605');
  assert(await siguiente.isDisabled());
});
