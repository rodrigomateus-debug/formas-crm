// Prueba de PANTALLA de la barra lateral achicada a solo los íconos (web/src/menuIconos.css, 31/12/2026), con usuarios inventados:
// - la flechita del encabezado, sin texto, la achica y la agranda, y queda así al recargar y en otra compu (se guarda en el servidor);
// - cada sección tiene un ícono distinto, su nombre sale al pasar el mouse y con el teclado, y los números se siguen viendo;
// - el ⋯ de cada grupo, el menú del usuario y lo oculto andan igual;
// - en una notebook se vuelve al menú que tenía, y en el celular no cambia nada.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = e.message.split('\n')[0]; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

const api = async (metodo, ruta, body, u) => {
  const r = await fetch(`${CRM}/api${ruta}`, { method: metodo, headers: { 'content-type': 'application/json', ...(u ? { 'x-dev-user': u.email } : {}) }, body: body && JSON.stringify(body) });
  assert.ok(r.ok, `${metodo} ${ruta}: ${r.status}`);
  return r.json();
};
const usuario = (nombre, extra) => api('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra });
async function abrir(t, u, [width, height], ruta = '/contacts') {
  const p = await navegador.newPage({ viewport: { width, height }, extraHTTPHeaders: { 'x-dev-user': u.email } });
  t.after(() => p.close());
  p.setDefaultTimeout(15000);
  await p.goto(`${CRM}${ruta}`);
  await p.locator('.sidebar .nav-link').first().waitFor({ state: 'attached' });
  return p;
}
const ancho = (p) => p.locator('.sidebar').evaluate((e) => Math.round(e.getBoundingClientRect().width));
const achicar = (p) => p.getByRole('button', { name: 'Dejar solo los íconos del menú' });
const agrandar = (p) => p.getByRole('button', { name: 'Mostrar los nombres del menú' });
const guardado = (p) => p.waitForResponse((r) => r.url().endsWith('/api/menu') && r.request().method() === 'PUT' && r.ok());

test('se achica con un botón, queda guardada y cada ícono dice su nombre', opciones, async (t) => {
  const u = await usuario('ada-iconos', { role: 'admin' });
  await api('POST', '/activities', { type: 'task', subject: `Tarea de prueba ${RUN}`, due_at: new Date().toISOString(), owner_id: u.id }, u);
  const p = await abrir(t, u, [1920, 950]);
  assert.equal(await ancho(p), 248);
  assert.equal(await p.locator('.sidebar .brand img:visible').count(), 1, 'un solo logo');
  // La flechita: arriba, a la derecha de «Hub» y a su altura, sin texto.
  const medio = (l) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { izq: r.left, der: r.right, y: r.top + r.height / 2 }; });
  const hub = await medio(p.locator('.sidebar .brand span')), flecha = await medio(achicar(p));
  assert.ok(flecha.izq >= hub.der && flecha.der <= 248 && Math.abs(flecha.y - hub.y) <= 1, JSON.stringify({ hub, flecha }));
  assert.equal(await achicar(p).textContent(), '');
  await Promise.all([guardado(p), achicar(p).click()]);
  assert.equal(await ancho(p), 60);
  // Otra ventana, sin nada guardado en el navegador: igual.
  const q = await abrir(t, u, [1920, 950]);
  assert.equal(await ancho(q), 60);
  assert.equal(await q.locator('.sidebar .brand img:visible').count(), 1, 'un solo logo');
  assert.ok(await q.locator('.sidebar-nav').evaluate((e) => e.scrollHeight <= e.clientHeight), 'en un monitor grande entran todas sin desplazar');

  const links = q.locator('.sidebar-nav > a');
  const r = await links.evaluateAll((els) => els.map((e) => {
    const c = e.getBoundingClientRect(), s = e.querySelector('svg').getBoundingClientRect();
    return { nombre: e.textContent.trim(), dibujo: e.querySelector('path').getAttribute('d'), centrado: Math.abs((c.left + c.right) / 2 - 30) < 1 && Math.abs((s.left + s.right) / 2 - 30) < 1, ancho: s.width };
  }));
  assert.ok(r.length >= 17, `${r.length} secciones`);
  assert.equal(new Set(r.map((x) => x.dibujo)).size, r.length, 'dos secciones con el mismo ícono');
  assert.deepEqual(r.filter((x) => !x.centrado || x.ancho !== 20 || !x.nombre), [], 'íconos parejos y con nombre para el lector de pantalla');

  const cartel = q.locator('.menu-nombre');
  for (const nombre of ['Inicio', 'Proveedores', 'Analíticas']) {
    await q.locator('.sidebar-nav > a', { hasText: nombre }).hover();
    await cartel.getByText(nombre, { exact: true }).waitFor();
  }
  await q.locator('.sidebar a[href="/tasks"] .count').waitFor();
  await q.locator('.sidebar a[href="/tasks"]').hover();
  assert.equal(await cartel.textContent(), 'Tareas1');
  await q.mouse.move(900, 500);
  await cartel.waitFor({ state: 'detached' });
  await q.locator('.sidebar .brand').focus();
  await q.keyboard.press('Tab');
  assert.ok(await agrandar(q).evaluate((e) => e === document.activeElement), 'la flechita va después del logo');
  await q.keyboard.press('Tab');
  await cartel.getByText('Inicio', { exact: true }).waitFor();

  // El menú del usuario entra entero aunque la barra sea angosta.
  await q.locator('.sidebar .me').click();
  await q.locator('.me-menu').getByText('Cerrar sesión').click({ trial: true });
  await q.keyboard.press('Escape');

  await Promise.all([guardado(q), agrandar(q).click()]);
  assert.equal(await ancho(q), 248);
  await cartel.waitFor({ state: 'detached' });
  await q.reload();
  await achicar(q).waitFor();
  assert.equal(await ancho(q), 248);
});

test('achicada, cada grupo se sigue ordenando y ocultando', opciones, async (t) => {
  const u = await usuario('vera-iconos-p', { profile: 'comercial' });
  await api('PUT', '/menu', { solo_iconos: true }, u);
  await api('PUT', '/menu/crm', { orden: ['orders', 'deals'], ocultos: ['companies'] }, u);
  const p = await abrir(t, u, [1920, 950]);
  const crm = () => p.locator('.sidebar-nav > a').evaluateAll((els) => els.map((e) => e.getAttribute('href')).filter((h) => ['/orders', '/deals', '/contacts', '/companies'].includes(h)));
  assert.deepEqual(await crm(), ['/orders', '/deals', '/contacts']);
  await p.getByRole('button', { name: 'Personalizar CRM' }).click();
  await p.getByRole('dialog', { name: 'Secciones de CRM' }).getByRole('button', { name: 'Volver a como viene' }).click();
  await p.locator('.sidebar a[href="/companies"]').waitFor();
  assert.deepEqual(await crm(), ['/contacts', '/companies', '/deals', '/orders']);
  assert.equal(await ancho(p), 60);
});

test('en una notebook vuelve al menú que tenía; en el celular no cambia', opciones, async (t) => {
  const u = await usuario('noa-iconos', { profile: 'produccion' });
  const p = await abrir(t, u, [1280, 600], '/produccion');
  assert.equal(await ancho(p), 92);
  await Promise.all([guardado(p), achicar(p).click()]);
  assert.equal(await ancho(p), 60);
  assert.ok(!(await p.locator('.menu-btn').isVisible()), 'un solo botón para agrandar');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'la página se sale a lo ancho');
  // Se llega a la última sección aunque no entren todas.
  await p.locator('.sidebar-nav > a').last().click({ trial: true });
  await p.setViewportSize({ width: 800, height: 900 });
  await p.getByRole('button', { name: 'Abrir menú' }).click();
  assert.equal(await ancho(p), 260);
  assert.ok(!(await agrandar(p).isVisible()));
  assert.ok(await p.locator('.sidebar a[href="/produccion"]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize) > 10), 'con los nombres');
  await p.setViewportSize({ width: 1280, height: 600 });
  await Promise.all([guardado(p), agrandar(p).click()]);
  assert.equal(await ancho(p), 92);
});
