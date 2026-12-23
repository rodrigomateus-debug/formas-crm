// Prueba de pantalla de la app Prioridades (web/prioridades) en un celular: orden, «Ya la hice» y «Posponer» cambian la
// tarea en el Hub, nada se sale a lo ancho y el manifest es el suyo. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CAPTURAS = process.env.CAPTURAS;   // carpeta opcional para guardar capturas

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const traer = (url, init) => fetch(url, init).catch(() => fetch(url, init));
async function api(method, path, body, headers = {}) {
  const res = await traer(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
after(() => navegador?.close());
// Su Claude pasando por Prioridades (lo que hace la tarea programada): sin eso, «Que lo haga Claude» no se ofrece.
async function pasaSuClaude(u) {
  const { token } = await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id });
  const r = await (await traer(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'bandeja', arguments: {} } }) })).json();
  assert.ok(!r.result?.isError, JSON.stringify(r));
}
const dias = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

test('Prioridades en el celular: semáforo, «Ya la hice» y «Posponer» resuelven en el Hub', opciones, async (t) => {
  const vera = await api('POST', '/users', { email: `vera-app.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' });
  await pasaSuClaude(vera);
  const como = { 'x-dev-user': vera.email };
  const tarea = async (subject, due_at) => api('POST', '/activities', { type: 'task', subject, owner_id: vera.id, due_at }, como);
  const vencida = await tarea('Mandarle la cotización a Panadería Los Álamos', dias(-3));
  const otra = await tarea('Confirmar la muestra de gorras con Club Atlético Norte', dias(-1));
  await tarea('Preparar la propuesta de fin de año para Ferretería Sur', dias(2));

  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('heading', { name: 'Prioridades' }).waitFor();
  const tarjetas = page.locator('article.item');
  await tarjetas.first().waitFor();
  const primera = tarjetas.first();
  assert.match(await primera.locator('h2').textContent(), /Panadería Los Álamos/);
  assert.equal((await primera.locator('.tag').textContent()).trim(), 'Urgente');
  assert.equal((await primera.locator('.btn.primary').textContent()).trim(), 'Que lo haga Claude');
  const anchoDoc = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(anchoDoc <= 390, `nada se sale a lo ancho (${anchoDoc}px)`);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/app-lista.png` });

  await primera.getByRole('button', { name: 'Ya la hice' }).click();
  await page.getByRole('status').filter({ hasText: 'Tarea hecha' }).waitFor();
  await page.locator('article.item h2', { hasText: 'Panadería Los Álamos' }).waitFor({ state: 'detached' });
  assert.equal((await api('GET', `/activities/${vencida.id}`, undefined, como)).status, 'COMPLETED');

  const club = page.locator('article.item', { hasText: 'Club Atlético Norte' });
  await club.getByRole('button', { name: 'Posponer' }).click();
  await page.getByRole('dialog', { name: 'Posponer hasta' }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/app-posponer.png` });
  await page.getByRole('button', { name: 'Mañana' }).click();
  await page.getByRole('status').filter({ hasText: 'Pospuesta para el' }).waitFor();
  await page.locator('article.item', { hasText: 'Club Atlético Norte' }).locator('.tag.warn').waitFor();
  const movida = await api('GET', `/activities/${otra.id}`, undefined, como);
  assert.ok(Date.parse(movida.due_at) > Date.now(), 'la fecha quedó para adelante');

  // «Que lo haga Claude»: la tarjeta queda como renglón de Claude en su lugar.
  await page.locator('article.item', { hasText: 'Ferretería Sur' }).locator('.btn.primary').click();
  await page.locator('article.pasado', { hasText: 'Ferretería Sur' }).waitFor();
  await page.locator('article.item', { hasText: 'Ferretería Sur' }).waitFor({ state: 'detached' });

  // Se puede instalar: manifest propio con su alcance.
  const manifest = await (await traer(`${CRM}/prioridades/manifest.webmanifest`)).json();
  assert.equal(manifest.scope, '/prioridades/');
  assert.equal(manifest.short_name, 'Prioridades');
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'), '/prioridades/manifest.webmanifest');

  if (CAPTURAS) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await page.locator('article.item').first().waitFor();
    await page.screenshot({ path: `${CAPTURAS}/app-oscuro.png` });
  }
  await ctx.close();
});

test('Decisiones en el iPhone: nada se corre de costado con opciones largas, y los avisos ofrecen «Que lo haga Claude»', opciones, async () => {
  const ana = await api('POST', '/users', { email: `ana-dec.${RUN}@formas.ar`, name: `Ana ${RUN}`, role: 'member', profile: 'comercial' });
  await pasaSuClaude(ana);
  const como = { 'x-dev-user': ana.email };
  await api('POST', '/bandeja/cargar', { items: [
    { origen: 'mail', clave: `adm-${RUN}`, titulo: 'Confirmar el administrador de las licencias de diseño', deduccion: 'Parece prospección del proveedor.',
      opciones: ['Contestarle que el admin sos vos y que está todo bien', 'Ignorarlo y archivar el mail en la carpeta de proveedores'] },
    { origen: 'mail', clave: `inv-${RUN}`, titulo: 'Aceptar la invitación al repositorio del evento', link: 'https://mail.google.com/x' },
  ] }, como);
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR', colorScheme: 'dark', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: /Decisiones/ }).click();
  await page.locator('article.item', { hasText: 'licencias de diseño' }).waitFor();
  const ancho = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vista: window.innerWidth,
    fuera: [...document.querySelectorAll('.panel, .btn, h1')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 || e.getBoundingClientRect().left < -1).length }));
  let a = await ancho();
  assert.ok(a.doc <= a.vista, `Decisiones no se va de ancho (${a.doc} > ${a.vista})`);
  assert.equal(a.fuera, 0, 'ningún botón ni tarjeta se sale');
  // Cada botón lleva el ícono de lo que hace: el de Claude si lo hace su Claude, una pausa si es dejarlo como está.
  const adm = page.locator('article.item', { hasText: 'licencias de diseño' });
  assert.equal(await adm.getByRole('button', { name: /Contestarle/ }).locator('svg').getAttribute('data-icono'), 'claude');
  assert.equal(await adm.getByRole('button', { name: /Ignorarlo/ }).locator('svg').getAttribute('data-icono'), 'pausa');
  assert.equal(await adm.getByRole('button', { name: 'Posponer' }).locator('svg').getAttribute('data-icono'), 'reloj');
  assert.equal(await page.locator('article.item .btn:not(:has(svg.icono))').count(), 0, 'ningún botón sin ícono');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/decisiones-iphone.png`, fullPage: true });
  await page.getByRole('tab', { name: /Tareas/ }).click();
  const inv = page.locator('article.item', { hasText: 'invitación al repositorio' });
  assert.equal((await inv.locator('.btn.primary').textContent()).trim(), 'Que lo haga Claude');
  assert.equal(await inv.locator('.btn.primary svg').getAttribute('data-icono'), 'claude');
  assert.equal(await inv.getByRole('button', { name: 'Abrir' }).locator('svg').getAttribute('data-icono'), 'external');
  a = await ancho();
  assert.ok(a.doc <= a.vista && a.fuera === 0, 'Tareas tampoco se va de ancho');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tareas-iphone.png`, fullPage: true });
  // Al tocar, la tarjeta no desaparece: el destello sale del botón y queda un renglón en su lugar con quién lo hace y
  // «Deshacer» (opción A que eligió Ro el 21/12/2026).
  await inv.locator('.btn.primary').click();
  const renglon = page.locator('article.pasado', { hasText: 'invitación al repositorio' });
  await renglon.waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/delegar-animacion.png` });
  assert.match(await renglon.textContent(), /Claude lo hace en su (próxima )?pasada/);
  await renglon.getByRole('button', { name: 'Deshacer' }).waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator('article.pasado.vuela').count(), 0, 'la animación termina');
  a = await ancho();
  assert.ok(a.doc <= a.vista && a.fuera === 0, 'el renglón tampoco se va de ancho');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/delegar-renglon.png` });
  // «Deshacer» la vuelve a la lista como estaba.
  await renglon.getByRole('button', { name: 'Deshacer' }).click();
  await page.getByRole('status').filter({ hasText: 'volvió a tu lista' }).waitFor();
  await page.locator('article.item', { hasText: 'invitación al repositorio' }).locator('.btn.primary').waitFor();
  // Delegada otra vez y con la app abierta de nuevo: queda abajo, en «En manos de Claude».
  await page.locator('article.item', { hasText: 'invitación al repositorio' }).locator('.btn.primary').click();
  await page.locator('article.pasado').getByRole('button', { name: 'Deshacer' }).waitFor();
  await page.reload();
  await page.getByRole('tab', { name: /Tareas/ }).click();
  const manos = page.getByRole('region', { name: 'En manos de Claude' });
  await manos.waitFor();
  assert.match(await manos.textContent(), /invitación al repositorio.*Lo hace en su (próxima )?pasada/s);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/en-manos.png`, fullPage: true });
  await ctx.close();
});

test('Lo que no se deshace: el botón dice qué hace Claude («Facturar») y pregunta una vez antes', opciones, async () => {
  const ana = await api('POST', '/users', { email: `ana-fac.${RUN}@formas.ar`, name: `Ana ${RUN}`, role: 'member', profile: 'comercial' });
  await pasaSuClaude(ana);
  const como = { 'x-dev-user': ana.email };
  await api('POST', '/bandeja/cargar', { items: [
    { origen: 'otro', clave: `fac-${RUN}`, titulo: 'Facturar lo que pidió Elena para Vivero Las Lilas', sensible: true, boton: 'Facturar',
      detalle: 'Tarea de Finnegans: «Listo para facturar»', recomendacion: 'Armo la factura en Finnegans con los datos de la tarea y la mando por mail.' },
  ] }, como);
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR', colorScheme: 'dark', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: /Tareas/ }).click();
  const card = page.locator('article.item', { hasText: 'Vivero Las Lilas' });
  await card.waitFor();
  const principal = card.locator('.btn.primary');
  assert.equal((await principal.textContent()).trim(), 'Facturar');
  assert.equal(await principal.locator('svg').getAttribute('data-icono'), 'claude');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/facturar-tarjeta.png` });
  await principal.click();
  const hoja = page.getByRole('dialog', { name: 'Facturar' });
  await hoja.waitFor();
  assert.match(await hoja.textContent(), /No se deshace/);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/facturar-confirmar.png` });
  // «Cancelar» no hace nada.
  await hoja.getByRole('button', { name: 'Cancelar' }).click();
  await card.waitFor();
  await principal.click();
  await hoja.getByRole('button', { name: 'Sí, que lo haga' }).click();
  const renglon = page.locator('article.pasado', { hasText: 'Vivero Las Lilas' });
  await renglon.waitFor();
  assert.match(await renglon.textContent(), /Facturar\. Claude lo hace/);
  await page.waitForTimeout(800);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/facturar-renglon.png` });
  await ctx.close();
});

test('«Otra cosa…»: escribís a mano qué tiene que hacer Claude y queda en su lugar, sin salirse de ancho', opciones, async () => {
  const ana = await api('POST', '/users', { email: `ana-otra.${RUN}@formas.ar`, name: `Ana ${RUN}`, role: 'member', profile: 'comercial' });
  await pasaSuClaude(ana);
  const como = { 'x-dev-user': ana.email };
  await api('POST', '/bandeja/cargar', { items: [
    { origen: 'mail', clave: `otra-${RUN}`, titulo: 'Confirmar el administrador de las licencias de diseño', deduccion: 'Parece prospección del proveedor.',
      opciones: ['Contestarle que el admin sos vos', 'Dejarlo así'] },
  ] }, como);
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR', colorScheme: 'dark', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: /Decisiones/ }).click();
  const card = page.locator('article.item', { hasText: 'licencias de diseño' });
  await card.waitFor();
  const boton = card.getByRole('button', { name: 'Otra cosa…' });
  assert.equal(await boton.locator('svg').getAttribute('data-icono'), 'lapiz');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/otra-cosa-boton.png` });
  await boton.click();
  const caja = card.getByLabel('¿Qué querés que haga Claude?');
  await caja.waitFor();
  const enviar = card.getByRole('button', { name: 'Que lo haga Claude' });
  assert.ok(await enviar.isDisabled(), 'sin texto no se manda');
  // «Cancelar» vuelve a las opciones.
  await card.getByRole('button', { name: 'Cancelar' }).click();
  await card.getByRole('button', { name: /Contestarle/ }).waitFor();
  await card.getByRole('button', { name: 'Otra cosa…' }).click();
  await caja.fill('Reenviáselo a Martín y preguntale quién quedó como admin.');
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vista: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.vista, 'escribiendo no se va de ancho');
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/otra-cosa-escribiendo.png` });
  await enviar.click();
  const renglon = page.locator('article.pasado', { hasText: 'licencias de diseño' });
  await renglon.waitFor();
  assert.match(await renglon.textContent(), /«Reenviáselo a Martín y preguntale quién quedó como admin»\. Claude lo hace/);
  await page.waitForTimeout(800);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/otra-cosa-renglon.png` });
  const b = await api('GET', '/bandeja', undefined, como);
  assert.equal(b.decididos.find((d) => d.titulo.includes('licencias de diseño')).eleccion, 'Reenviáselo a Martín y preguntale quién quedó como admin.');
  await ctx.close();
});

test('Plata en el celular: nada se sale a lo ancho, el selector de unidades queda fijo arriba y la venta de hoy se ve', opciones, async () => {
  // Un administrador ve las tres unidades y el total. Nombres y montos largos, como los de verdad.
  const ro = await api('POST', '/users', { email: `ro-plata.${RUN}@formas.ar`, name: `Ro ${RUN}`, role: 'admin' });
  const como = { 'x-dev-user': ro.email };
  for (let i = 0; i < 6; i++) {
    await api('POST', '/records/order', { props: { hs_order_name: `PDV 9${i}123 · DISTRIBUIDORA DE ARTÍCULOS PROMOCIONALES DEL NOROESTE ${RUN}`, owner_id: ro.id, hs_total_price: 168624950 + i, unidad_de_negocio: 'FORMAS SHOP' } });
  }
  const ctx = await navegador.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, locale: 'es-AR', colorScheme: 'dark', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: 'Plata' }).click();
  await page.getByRole('region', { name: 'Venta de hoy' }).waitFor();
  const unidades = page.getByRole('tablist', { name: 'Unidad de negocio' });
  for (const n of ['Shop', 'Corporate', 'NoEstrés', 'Total']) assert.ok(await unidades.getByRole('tab', { name: n, exact: true }).isVisible(), `está ${n}`);
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vista: window.innerWidth,
    mas: [...document.querySelectorAll('.panel, .pestanas')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).length }));
  assert.ok(ancho.doc <= ancho.vista, `la página no se va de ancho (${ancho.doc} > ${ancho.vista})`);
  assert.equal(ancho.mas, 0, 'ninguna tarjeta se sale por la derecha');
  // Al bajar, el selector sigue a la vista (va en la barra fija).
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(200);
  const caja = await unidades.boundingBox();
  assert.ok(caja && caja.y >= 0 && caja.y < 200, 'el selector queda arriba al bajar');
  // Los números van abreviados; al tocarlos se ven enteros.
  const grande = page.locator('.plata .num.grande').nth(1);
  assert.match(await grande.textContent(), /^\$\s[\d.,]+ M$/, 'abreviado en millones');
  await grande.click();
  assert.match(await grande.textContent(), /^\$\s\d{1,3}(\.\d{3})+$/, 'entero al tocarlo');
  await unidades.getByRole('tab', { name: 'Total', exact: true }).click();
  await page.getByRole('region', { name: /^[A-Z][a-z]+ por unidad$/ }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plata-celular.png`, fullPage: true });
  await ctx.close();
});

test('Plata en Corporate: cada vendedora contra su objetivo, con su barra y su semáforo', opciones, async () => {
  const ro = await api('POST', '/users', { email: `ro-corp.${RUN}@formas.ar`, name: `Ro Corp ${RUN}`, role: 'admin' });
  const como = { 'x-dev-user': ro.email };
  const nombres = ['Paula Ríos', 'Lucía Benítez', 'Marta Quiroga'];
  const vend = [];
  for (const [i, n] of nombres.entries()) vend.push(await api('POST', '/users', { email: `corp${i}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial' }));
  const mes = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
  const tok = (await api('POST', '/tokens', { name: `Corp pantalla ${RUN}`, source: 'api' })).token;
  const objetivos = [90_000_000, 60_000_000, 25_000_000];
  const r = await traer(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: {}, objetivos: { corporate: { [mes]: objetivos.reduce((s, x) => s + x, 0) },
      vendedoras: { corporate: Object.fromEntries(vend.map((v, i) => [v.name, { [mes]: objetivos[i] }])) } } }) });
  assert.ok(r.ok, `objetivos: ${r.status}`);
  for (const [i, monto] of [52_000_000, 21_500_000].entries()) {
    await api('POST', '/records/order', { props: { hs_order_name: `Pedido corporate ${i} ${RUN}`, owner_id: vend[i].id, hs_total_price: monto, unidad_de_negocio: 'CORPORATE' } });
  }
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR', extraHTTPHeaders: como });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: 'Plata' }).click();
  await page.getByRole('tablist', { name: 'Unidad de negocio' }).getByRole('tab', { name: 'Corporate', exact: true }).click();
  const lista = page.getByRole('region', { name: /^Vendedoras en / });
  await lista.waitFor();
  for (const n of nombres) assert.ok(await lista.getByText(`${n} ${RUN}`).isVisible(), `está ${n}, aunque no haya vendido`);
  assert.ok(await lista.locator('.bullet').count() >= 3, 'cada una con su barra contra el objetivo');
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(ancho <= 390, `nada se sale a lo ancho (${ancho}px)`);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plata-corporate.png`, fullPage: true });
  await ctx.close();
});

test('Prioridades al volver agrupa refrescos, conserva las tarjetas y respeta Retry-After', opciones, async t => {
  const p = await navegador.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, serviceWorkers: 'block' });
  t.after(() => p.close());
  p.setDefaultTimeout(10000);
  await p.clock.install();
  let lecturas = 0, cambios = 0;
  const ocupada = { status: 429, headers: { 'retry-after': '60' }, json: { error: 'Base ocupada', reintentar: true } };
  const tarjeta = (titulo) => ({ titulo, tipo: 'tarea', clave: 'tarea:1', semaforo: 'rojo', detalle: 'Prueba',
    recomendada: 'hecho', acciones: [{ clave: 'hecho', etiqueta: 'Ya la hice' }] });
  await p.route('**/api/bandeja', r => {
    lecturas++;
    if (lecturas === 2) return r.fulfill(ocupada);
    const item = tarjeta(lecturas === 1 ? 'Primera versión' : 'Actualizada');
    return r.fulfill({ json: { hoy: '2026-12-21', items: [item] } });
  });
  await p.route('**/api/bandeja/resolver', r => { cambios++; return r.fulfill(ocupada); });
  const volver = () => p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    for (let i = 0; i < 5; i++) document.dispatchEvent(new Event('visibilitychange'));
  });
  await p.goto(CRM + '/prioridades/');
  await p.getByText('Primera versión').waitFor();
  await volver();
  await p.clock.fastForward(5000);
  assert.equal(lecturas, 1);
  await p.clock.fastForward(11000);
  const aviso = p.getByRole('status').filter({ hasText: 'última actualización' });
  await aviso.waitFor();
  assert.ok(await p.getByText('Primera versión').isVisible());
  assert.equal(await p.getByRole('button', { name: 'Probar de nuevo' }).count(), 0);
  await volver();
  await p.clock.fastForward(55000);
  assert.equal(lecturas, 2);
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await p.clock.fastForward(15000);
  assert.equal(lecturas, 2, 'no reintenta con la app oculta');
  await volver();
  await p.getByText('Actualizada').waitFor();
  assert.equal(lecturas, 3);
  assert.equal(await aviso.count(), 0);
  await p.getByRole('button', { name: 'Ya la hice' }).click();
  await p.getByText('Base ocupada', { exact: true }).waitFor();
  await p.getByText('Actualizada').waitFor();
  await p.clock.fastForward(90000);
  assert.equal(cambios, 1, 'no se reenvían acciones');
  assert.equal(lecturas, 3, 'si falla la acción no se relee toda la bandeja');
});

test('si abre en Plata con D1 ocupada recupera esa pestaña sola, sin pedir tareas de fondo', opciones, async t => {
  const p = await navegador.newPage({ serviceWorkers: 'block' });
  t.after(() => p.close());
  p.setDefaultTimeout(10000);
  await p.clock.install();
  await p.addInitScript(() => localStorage.setItem('prioridades-pestana', 'plata'));
  let bandeja = 0, plata = 0;
  await p.route('**/api/bandeja', r => { bandeja++; return r.fulfill({ json: { items: [], hoy: '2026-12-21' } }); });
  await p.route('**/api/bandeja/plata', r => ++plata === 1
    ? r.fulfill({ status: 429, headers: { 'retry-after': '5' }, json: { reintentar: true } })
    : r.fulfill({ json: { unidades: [] } }));
  await p.goto(CRM + '/prioridades/');
  await p.getByText(/reintentar automáticamente/).waitFor();
  await p.clock.fastForward(6500);
  await p.getByText(/No tenés unidades/).waitFor();
  assert.deepEqual([plata,bandeja], [2,0]);
  await p.getByRole('tab', { name: 'Tareas' }).click();
  await p.getByText('Nada pendiente.').waitFor();
  assert.equal(bandeja, 1);
});

test('Producción no ve Plata: si la tenía abierta, cae en Decisiones', opciones, async () => {
  const sole = await api('POST', '/users', { email: `sole-prio.${RUN}@formas.ar`, name: `Sole ${RUN}`, role: 'member', profile: 'produccion' });
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': sole.email } });
  await ctx.addInitScript(() => localStorage.setItem('prioridades-pestana', 'plata'));
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('tab', { name: /Decisiones/, selected: true }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Plata' }).count(), 0, 'sin la pestaña Plata');
  assert.equal(await page.getByText('no está en tu perfil').count(), 0, 'sin el error');
  await ctx.close();
});

// «Activar» (pedido de Ro del 22/12/2026): quien no tiene nada en el Hub ni su Claude pasando ve qué hace el Hub por él y
// lo prende con un toque; después, abajo, cuándo vuelve a mirar y «Apagar».
test('Sin Claude ni pendientes: «Activar» prende las pasadas del Hub y se puede apagar', opciones, async () => {
  const martin = await api('POST', '/users', { email: `martin-prio.${RUN}@formas.ar`, name: `Martín ${RUN}`, role: 'admin', profile: 'admin' });
  for (const tema of ['light', 'dark']) {
    const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURAS ? 2 : 1, isMobile: true, hasTouch: true, locale: 'es-AR',
      colorScheme: tema, extraHTTPHeaders: { 'x-dev-user': martin.email } });
    await ctx.addInitScript(() => localStorage.setItem('prioridades-pestana', 'decisiones'));
    const page = await ctx.newPage();
    await page.goto(`${CRM}/prioridades/`);
    const card = page.getByRole('region', { name: 'Activá tus prioridades' });
    await card.waitFor();
    assert.equal(await page.getByText('Nada para decidir.').count(), 0, 'en vez de la pantalla vacía, qué falta');
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/activar-${tema}.png` });
    await ctx.close();
  }
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': martin.email } });
  const page = await ctx.newPage();
  await page.goto(`${CRM}/prioridades/`);
  await page.getByRole('button', { name: 'Activar' }).click();
  await page.getByText(/El Hub está mirando tu mail y tu agenda/).waitFor();
  await page.getByRole('button', { name: 'Apagar' }).waitFor();
  assert.equal(await page.getByRole('region', { name: 'Activá tus prioridades' }).count(), 0);
  assert.equal((await api('GET', '/bandeja/hub', undefined, { 'x-dev-user': martin.email })).activo, true);
  await page.getByRole('button', { name: 'Apagar' }).click();
  await page.getByRole('region', { name: 'Activá tus prioridades' }).waitFor();
  assert.equal((await api('GET', '/bandeja/hub', undefined, { 'x-dev-user': martin.email })).activo, false);
  await ctx.close();
});
