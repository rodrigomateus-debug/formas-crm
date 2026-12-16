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
  page.setDefaultTimeout(8000);
  await page.route('**/api/pedidos/festejos', (r) => r.fulfill({ json: { pedidos: [] } }));
  return page;
}

const boton = (page, name) => page.getByRole('button', { name, exact: true });
const ver = (page, text) => page.getByText(text, { exact: true }).first().waitFor();
const tieneFoco = (el) => el.evaluate((n) => document.activeElement === n);

const idea = { id: 42, texto: 'Guardar los filtros', votos: 3, votada: false, votantes: [], estado: 'pendiente', user_id: 17, created_at: new Date().toISOString() };
const hoy = { today_start: '2026-06-20T03:00:00Z', today_end: '2026-06-21T03:00:00Z' };
const tarea = { id: 91, subject: 'Revisar un boceto', due_at: '2026-06-20T02:59:00Z', status: 'NOT_STARTED', links: [], meta: {}, occurred_at: hoy.today_start };

test('Chispín conserva la esquina y el borrador, respeta movimiento reducido y recupera el foco', async (t) => {
  const page = await pagina(t);
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [idea] } }));
  const consultas = [];
  await page.route('**/api/tasks?**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('limit') !== '5') return r.fallback();
    consultas.push(q);
    const results = q.get('due') === 'today' ? [tarea] : [];
    return r.fulfill({ json: { ...hoy, results, total: results.length } });
  });
  await page.goto('/contacts');
  const abrir = page.locator('button.chispin');
  const pos = await abrir.boundingBox();
  assert(pos.y > 600 && pos.x > 1100);
  await abrir.click();
  const area = page.getByLabel('Tu idea para mejorar el Hub');
  await area.fill('Guardar filtros por cliente');
  assert.equal(consultas.length, 0);
  await boton(page, 'Mi día').click();
  await ver(page, tarea.subject);
  assert.equal(consultas[0].get('participa'), '1');
  assert.equal(consultas[0].get('status'), 'open');
  assert.match(await page.locator('.chispin-dia').innerText(), /Vencida/);
  await boton(page, 'Próximas').click();
  await ver(page, 'No tenés tareas próximas.');
  assert.equal(await page.locator('.chispin-tareas a').count(), 0);
  await boton(page, 'Buzón de ideas').click();
  assert.equal(await area.inputValue(), 'Guardar filtros por cliente');
  await boton(page, 'Ponerle los anteojos a Chispín').click();
  await page.locator('.chispin-retrato .anteojos').waitFor();
  assert.equal(await page.locator('.chispin-panel').evaluate((n) => n.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press('Escape');
  await abrir.waitFor();
  assert(await tieneFoco(abrir));
});

test('Mi día permite abrir una tarea aunque ya estés en Tareas en el celular', async (t) => {
  const page = await pagina(t, 390);
  await page.route('**/api/meta', async (r) => {
    const meta = await (await r.fetch()).json();
    meta.me = { ...meta.me, profile: 'comercial', perfiles: '["comercial"]', role: 'member' };
    return r.fulfill({ json: meta });
  });
  await page.route('**/api/ideas', (r) => r.fulfill({ status: 503, json: { error: 'Sin buzón' } }));
  await page.route('**/api/tasks?**', (r) => r.fulfill({ json: { ...hoy, total: 1, results: [tarea] } }));
  await page.route('**/api/tasks/91', (r) => r.fulfill({ json: tarea }));
  await page.route('**/api/tasks/91/comentarios*', (r) => r.fulfill({ json: { comentarios: [], at: hoy.today_start } }));
  await page.goto('/tasks');
  await page.locator('body.movil button.chispin').click();
  await page.getByRole('alert').filter({ hasText: 'Sin buzón' }).waitFor();
  await boton(page, 'Mi día').click();
  await page.locator('.chispin-dia a[href="/tasks?tarea=91"]').click();
  const titulo = page.getByLabel('Título', { exact: true });
  await titulo.waitFor();
  assert.equal(await titulo.inputValue(), tarea.subject);
  assert.equal(await page.locator('.chispin-panel').count(), 0);
});

test('Los anteojos festejan el voto y al guardar una propuesta pide votos con las manos juntas', async (t) => {
  const page = await pagina(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let fallo = true;
  await page.route('**/api/ideas', (r) => r.fulfill({ json: r.request().method() === 'POST'
    ? { ...idea, id: 43, votos: 1, votada: true, texto: r.request().postDataJSON().texto } : { ideas: [idea] } }));
  await page.route('**/api/ideas/42/voto', (r) => fallo
    ? r.fulfill({ status: 403, json: { error: 'Voto rechazado' } })
    : r.fulfill({ json: { ...idea, votada: true, votos: 4 } }));
  await page.goto('/contacts');
  await page.locator('button.chispin').click();
  const votar = boton(page, 'Votar (3 votos)');
  await votar.click();
  await ver(page, 'Voto rechazado');
  await votar.waitFor();
  assert.equal(await page.locator('.chispin-retrato .anteojos, .chispin-retrato .acomoda').count(), 0);
  fallo = false;
  await votar.click();
  await page.locator('.chispin-retrato .anteojos').waitFor();
  await page.getByLabel('Tu idea para mejorar el Hub').fill('Avísenme al aprobar un boceto');
  await boton(page, 'Proponer').click();
  await page.locator('.chispin-avion').waitFor({ state: 'attached' });
  await page.locator('.chispin-avion').waitFor({ state: 'detached' });
  await ver(page, 'Avísenme al aprobar un boceto');
  const pide = page.locator('.chispin-retrato .pide');
  await pide.waitFor();
  await ver(page, '¿Juntamos votos?');
  assert.equal(await pide.locator('.chispin-carino svg').count(), 3);
  assert.equal(await page.locator('.chispin-retrato .anteojos').count(), 0);
  await page.waitForFunction(() => {
    const manos = document.querySelectorAll('.chispin-retrato .pide .chispin-mano');
    return manos.length === 2 && manos[0].getBoundingClientRect().right >= manos[1].getBoundingClientRect().left;
  });
  await boton(page, 'Ponerle los anteojos a Chispín').click();
  await page.locator('.chispin-retrato .anteojos').waitFor();
  assert.equal(await pide.count(), 0);
});

test('Solo pide votos al confirmar la idea, sin vuelo ni movimiento si está reducido', async (t) => {
  const page = await pagina(t);
  let fallo = true;
  await page.route('**/api/ideas', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { ideas: [] } });
    return fallo ? r.fulfill({ status: 409, json: { error: 'Idea repetida' } })
      : r.fulfill({ json: { ...idea, votada: true } });
  });
  await page.goto('/contacts');
  await page.locator('button.chispin').click();
  const area = page.getByLabel('Tu idea para mejorar el Hub');
  await area.fill(idea.texto);
  await area.press('Control+Enter');
  await ver(page, 'Idea repetida');
  assert.equal(await page.locator('.chispin-bicho.pide').count(), 0);
  fallo = false;
  await area.press('Control+Enter');
  const pide = page.locator('.chispin-retrato .pide');
  await pide.waitFor();
  assert.equal(await page.locator('.chispin-avion').count(), 0);
  assert.equal(await pide.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press('Escape');
  await page.locator('button.chispin').waitFor();
  assert.equal(await page.locator('.chispin-bicho.pide').count(), 0);
});

test('El aviso de una idea nueva pide votos desde la esquina hasta abrir el buzón', async (t) => {
  const page = await pagina(t);
  await page.addInitScript(() => localStorage.setItem('chispin.hola', '1'));
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [{ ...idea, user_id: 9001 }] } }));
  await page.goto('/contacts');
  const aviso = page.locator('.chispin-globo.nuevas');
  await aviso.waitFor();
  await page.locator('button.chispin .pide').waitFor();
  await aviso.locator('.chispin-globo-texto').click();
  await page.locator('.chispin-panel').waitFor();
  assert.equal(await page.locator('.chispin-bicho.pide').count(), 0);
});

test('Solo el cierre confirmado dispara el viaje espacial y se puede saltear sin dejar efectos', async (t) => {
  const page = await pagina(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [] } }));
  await page.route('**/api/meta', async (r) => {
    const meta = await (await r.fetch()).json();
    meta.pipelines = [{ id: 'ventas', label: 'Ventas', config: {}, stages: [
      { id: 'abierto', label: 'En curso', probability: .5, is_closed: 0, is_won: 0, config: {} },
      { id: 'ganado', label: 'Cierre ganado', probability: 1, is_closed: 1, is_won: 1, config: { required_props: ['amount'] } },
    ] }];
    return r.fulfill({ json: meta });
  });
  let fallo = true;
  const record = { id: 90, name: 'Kit de bienvenida', type: 'deal', tags: [],
    props: { pipeline: 'ventas', dealstage: 'abierto', deal_currency_code: 'ARS' } };
  await page.route('**/api/records/deal/90', (r) => {
    if (r.request().method() === 'PATCH') {
      if (fallo) return r.fulfill({ status: 409, json: { error: 'Cierre rechazado' } });
      Object.assign(record.props, r.request().postDataJSON().props);
      return r.fulfill({ json: record });
    }
    return r.fulfill({ json: { record, associations: { company: [], contact: [], order: [] } } });
  });
  await page.goto('/deals/90');
  const cerrar = async () => {
    await boton(page.locator('.stagebar'), 'Cierre ganado').click();
    const modal = page.getByRole('dialog', { name: /Cierre ganado/ });
    await modal.locator('input').fill('87900000');
    await boton(modal, 'Guardar').click();
  };
  await cerrar();
  await ver(page, 'Cierre rechazado');
  assert.equal(await page.locator('.chispin-zona.festejando').count(), 0);
  fallo = false;
  await cerrar();
  await page.locator('[data-victoria="cohete"] .victoria-grito').waitFor();
  const aviso = page.locator('.victoria-datos');
  assert.match(await aviso.locator('b').textContent(), /87\.900\.000/);
  await ver(aviso, record.name);
  await boton(page, 'Saltear').waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains('victoria-saltear'));
  assert.equal(await page.locator('button.chispin .viaje-cohete').count(), 1);
  assert.equal(await page.locator('.victoria-escena .viaje-luna').count(), 1);
  assert.equal(await page.locator('.victoria-escena .viaje-planeta').count(), 1);
  await boton(page, 'Saltear').click();
  await page.locator('.chispin-zona.festejando').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.chispin-lluvia,.chispin-papelitos,.victoria-escena,.viaje-cohete').count(), 0);
});

test('Desde una ficha se ven solo sus tareas y el cambio de filtro descarta los resultados previos', async (t) => {
  const page = await pagina(t);
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [] } }));
  await page.route('**/api/records/contact/76', (r) => r.fulfill({ json: {
    record: { id: 76, name: 'Ana Prueba', type: 'contact', props: {}, tags: [] },
    associations: { company: [], deal: [], order: [] },
  } }));
  const consultas = [];
  let fallo = true;
  await page.route('**/api/tasks?**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('limit') !== '5') return r.fallback();
    consultas.push(q);
    if (q.get('due') === 'none' && fallo) return r.fulfill({ status: 503, json: { error: 'Sin agenda' } });
    const results = q.get('record') === '76' ? [tarea] : [];
    return r.fulfill({ json: { ...hoy, results, total: results.length } });
  });
  await page.goto('/contacts/76');
  await page.locator('button.chispin').click();
  await boton(page, 'Mi día').click();
  await ver(page.locator('.chispin-dia'), tarea.subject);
  assert.equal(consultas[0].get('due'), 'all');
  assert.equal(consultas[0].get('record'), '76');
  await boton(page, 'Sin fecha').click();
  const aviso = page.locator('.chispin-dia [role=alert]');
  await aviso.waitFor();
  assert.equal(await page.locator('.chispin-tareas a').count(), 0);
  assert(!consultas.at(-1).has('record'));
  fallo = false;
  await boton(aviso, 'Reintentar').click();
  await ver(page, 'No tenés tareas sin fecha.');
});

test('Saltear el embalaje cancela la reacción y permite que siga la entrega', async (t) => {
  const page = await pagina(t, 320);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  const articulos = ['Mochila', 'Botella', 'Gorra', 'Remera', 'Bolsa', 'Paraguas'].map((nombre) => ({ nombre, cantidad: 1200 }));
  const pedido = { id: 88, name: 'Kit de bienvenida', articulos, hizo: [], duenio_id: null };
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [] } }));
  await page.route('**/api/pedidos/festejos', (r) => r.fulfill({ json: { pedidos: [
    { ...pedido, etapa: 'listo', at: hoy.today_start }, { ...pedido, etapa: 'entregado', at: hoy.today_end },
  ] } }));
  await page.goto('/contacts');
  await page.locator('button.chispin').waitFor();
  await page.clock.fastForward(6100);
  const caja = await page.locator('.chispin-embalar').boundingBox();
  const aviso = await page.locator('.chispin-globo.festejo').boundingBox();
  assert(caja.y + caja.height <= aviso.y);
  await boton(page, 'Saltear').click();
  assert.equal(await page.locator('.chispin-embalar').count(), 0);
  await page.clock.fastForward(13200);
  await page.locator('.chispin-camion').waitFor();
  await page.locator('.chispin-bicho.despide').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.chispin-camion, .chispin-zona.festejando, .chispin-papelitos').count(), 0);
});


test('El foco permanece en Chispín al moderar, paginar o usar el atajo del buscador', async (t) => {
  const page = await pagina(t);
  await page.route('**/api/ideas', (r) => r.fulfill({ json: { ideas: [idea], admin: true } }));
  await page.route('**/api/tasks?**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('limit') !== '5') return r.fallback();
    const offset = Number(q.get('offset'));
    const results = Array.from({ length: offset ? 1 : 5 }, (_, i) => ({ ...tarea, id: offset + i, subject: 'Pedido ' + (offset + i + 1) }));
    return r.fulfill({ json: { ...hoy, results, total: 6 } });
  });
  await page.goto('/contacts');
  await page.locator('button.chispin').click();
  const panel = page.getByRole('dialog', { name: 'Chispín' });
  const area = page.getByLabel('Tu idea para mejorar el Hub');
  await area.press('Control+k');
  assert(await tieneFoco(area));
  const menu = boton(panel, 'Acciones de la idea');
  await menu.press('Enter');
  const items = page.getByRole('menuitem');
  await items.first().waitFor();
  assert(await tieneFoco(items.first()));
  await page.keyboard.press('ArrowDown');
  assert(await tieneFoco(items.nth(1)));
  await page.keyboard.press('Tab');
  assert(await tieneFoco(menu));
  await menu.press('Enter');
  await page.getByRole('menuitem', { name: 'Responder' }).click();
  await boton(panel, 'Cancelar').click();
  assert(await tieneFoco(menu));
  await boton(panel, 'Mi día').click();
  await boton(panel, 'Siguiente').press('Enter');
  await ver(panel, 'Pedido 6');
  assert(await panel.evaluate((el) => el.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
});

test('Cerrar el buzón interrumpe el vuelo y no deja un festejo en la esquina', async (t) => {
  const page = await pagina(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.route('**/api/ideas', (r) => r.fulfill({ json: r.request().method() === 'POST'
    ? { ...idea, texto: r.request().postDataJSON().texto } : { ideas: [] } }));
  await page.goto('/contacts');
  await page.locator('button.chispin').click();
  await page.getByLabel('Tu idea para mejorar el Hub').fill('Avisarme al cargar un pedido');
  await boton(page, 'Proponer').press('Enter');
  await page.locator('.chispin-avion').waitFor({ state: 'attached' });
  await page.keyboard.press('Escape');
  await page.locator('.chispin-panel').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.chispin-avion').count(), 0);
  await page.clock.fastForward(1400);
  assert.equal(await page.locator('.chispin-bicho:is(.traga,.pide,.anteojos,.acomoda)').count(), 0);
});
