// Prueba de PANTALLA: nadie sigue trabajando con una versión vieja del Hub, y nadie pierde lo que estaba escribiendo (pedido del
// 28/12/2026; web/src/versionNueva.ts, sinGuardar.ts, VersionNueva.tsx; docs/VERSION.md). La página se sirve la primera vez con la marca
// de una versión anterior, como una pestaña abierta desde antes de publicar; al recargar llega la de verdad. El reloj es simulado.
// Necesita `npm run build` y `npm run dev` corriendo. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CAPTURAS = process.env.CAPTURAS;   // carpeta opcional para guardar capturas
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
after(() => navegador?.close());

async function api(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const usuario = (n, extra = {}) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const MIN = 60_000;

// `viejas`: cuántas veces seguidas la página llega con la marca vieja.
async function abrir(u, ruta, { viejas = 1, celular = false, fecha = 1, demora = null } = {}) {
  const ctx = await navegador.newContext({ viewport: celular ? { width: 390, height: 844 } : { width: 1366, height: 820 }, isMobile: celular, hasTouch: celular,
    deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.cargas = 0;
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  await p.clock.install();
  await p.route((url) => url.origin === new URL(CRM).origin, async (r) => {
    if (r.request().resourceType() !== 'document') return r.fallback();
    p.cargas++;
    if (p.cargas > 1) await demora;   // la conexión lenta: la página nueva tarda en llegar
    const res = await r.fetch();
    const html = await res.text();
    assert.match(html, /<meta name="hub-version" content="[0-9a-f]{12}"/);
    return r.fulfill({ response: res, body: p.cargas <= viejas ? html.replace(/(<meta name="hub-version" content=")[^"]*(" data-fecha=")[^"]*/, `$1aaaaaaaaaaaa$2${fecha}`) : html });
  });
  await p.goto(`${CRM}${ruta}`);
  p.pasar = async (min) => { for (let i = 0; i < min * 2; i++) { await p.clock.runFor(MIN / 2); await p.waitForTimeout(15); } };
  p.aviso = p.locator('.version-aviso');
  p.tapa = p.locator('dialog.version-obliga[open]');
  p.esconder = (si) => p.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, si);
  p.recargo = async (n) => { for (let i = 0; i < 100 && p.cargas < n; i++) await p.waitForTimeout(50); assert.equal(p.cargas, n, 'cuántas veces se abrió la página'); };
  p.foto = (n) => (CAPTURAS ? p.screenshot({ path: `${CAPTURAS}/${n}.png` }) : null);
  return p;
}
const negocio = (u) => api('POST', '/records/deal', { props: { dealname: `Remeras ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', hubspot_owner_id: u.id } });
const conversacion = (p) => p.locator('.content, main').getByText('Conversación', { exact: true }).first().click();
// Lo que estaba respondiéndose al cerrar no es una falla de la prueba.
const cerrar = async (p) => { await p.unrouteAll({ behavior: 'ignoreErrors' }); await p.context().close(); };
const TITULO = 'Estás usando una versión desactualizada del Hub';

test('trabajando: avisa, a los 10 minutos tapa la pantalla y no deja seguir hasta actualizar', opciones, async () => {
  const p = await abrir(await usuario('ana-ver'), '/tasks');
  await p.aviso.getByText('Hay una versión nueva. Se actualiza en 10 min.').waitFor();
  await p.locator('.sidebar').waitFor();
  await p.foto('1-aviso-compu');
  for (let i = 0; i < 5; i++) { await p.mouse.click(700, 790); await p.pasar(2); }   // sigue usando el Hub
  await p.mouse.click(700, 790);
  await p.pasar(0.5);
  await p.tapa.getByRole('heading', { name: TITULO }).waitFor();
  await p.foto('2-obliga-compu');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await p.pasar(1);
  assert.ok(await p.tapa.isVisible(), 'Escape no la cierra');
  assert.equal(await p.evaluate(() => document.elementFromPoint(120, 300)?.closest('dialog')?.className), 'version-obliga', 'nada de atrás se puede tocar');
  assert.equal(p.cargas, 1);
  await p.tapa.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.recargo(2);
  await p.locator('.sidebar').waitFor();
  assert.equal(new URL(p.url()).pathname, '/tasks', 'vuelve a la misma pantalla');
  await p.pasar(12);
  assert.equal(await p.aviso.count() + await p.tapa.count(), 0, 'actualizado, no dice más nada');
  assert.equal(p.cargas, 2);
  assert.deepEqual(p.errores, []);
  await cerrar(p);
});

test('con algo escrito: no recarga sola, deja volver a guardarlo tal cual y después lo vuelve a pedir', opciones, async () => {
  const u = await usuario('bea-ver');
  const c = await negocio(u);
  const p = await abrir(u, `/deals/${c.id}`);
  await conversacion(p);
  const caja = p.getByPlaceholder('Escribí un comentario').first();
  await caja.click();
  await caja.pressSequentially('Un mensaje a medio escribir');
  await p.esconder(true);
  await p.pasar(9);
  assert.equal(p.cargas, 1, 'ni en segundo plano recarga con algo escrito');
  await p.esconder(false);
  await p.pasar(2);
  await p.tapa.getByText('Puede que tengas algo sin guardar').waitFor();
  await p.foto('3-sin-guardar-compu');
  await p.tapa.getByRole('button', { name: 'Volver a guardar' }).click();
  await p.tapa.waitFor({ state: 'detached' });
  await p.aviso.getByText('Guardá lo que estabas haciendo. Se actualiza en 5 min.').waitFor();
  await p.foto('4-volver-a-guardar-compu');
  assert.equal(await caja.evaluate((e) => e.value ?? e.textContent), 'Un mensaje a medio escribir');
  // El botón del aviso tampoco recarga de una con algo escrito: primero lo dice.
  await p.aviso.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.tapa.getByText('Puede que tengas algo sin guardar').waitFor();
  assert.equal(p.cargas, 1);
  await p.tapa.getByRole('button', { name: 'Volver a guardar' }).click();
  await p.tapa.waitFor({ state: 'detached' });
  await p.pasar(5.5);
  await p.tapa.waitFor();   // no se puede patear para siempre
  await p.tapa.getByRole('button', { name: 'Volver a guardar' }).click();
  // Lo manda: el campo queda vacío y ya no hay nada que cuidar.
  await caja.click();
  await caja.press('Enter');
  await p.waitForFunction((e) => !(e.value ?? e.textContent), await caja.elementHandle());
  await p.pasar(0.5);
  await p.tapa.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.recargo(2);
  await conversacion(p);
  await p.getByText('Un mensaje a medio escribir').first().waitFor();
  await cerrar(p);
});

test('mientras algo se está guardando no recarga: espera a que termine', opciones, async () => {
  const u = await usuario('caro-ver');
  const c = await negocio(u);
  const p = await abrir(u, `/deals/${c.id}`);
  let soltar;
  const espera = new Promise((r) => { soltar = r; });
  await p.route('**/conversacion', async (r) => { if (r.request().method() === 'POST') await espera; await r.continue(); });
  await conversacion(p);
  const caja = p.getByPlaceholder('Escribí un comentario').first();
  await caja.click();
  await caja.pressSequentially('Un mensaje que tarda');
  await caja.press('Enter');
  await p.aviso.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.tapa.getByText('Terminando de guardar lo último').waitFor();
  await p.pasar(1);
  assert.equal(p.cargas, 1);
  soltar();
  await p.waitForTimeout(300);
  await p.pasar(0.5);
  await p.recargo(2);
  await conversacion(p);
  await p.getByText('Un mensaje que tarda').first().waitFor();
  await cerrar(p);
});

test('sin uso se actualiza sola: en segundo plano, y al volver a una pestaña que quedó de ayer', opciones, async () => {
  const u = await usuario('dora-ver');
  const p = await abrir(u, '/tasks');
  await p.aviso.waitFor();
  await p.esconder(true);
  await p.pasar(4);
  assert.equal(p.cargas, 1, 'recién la dejó: todavía no');
  // De a poco y hasta que recargue: un salto largo junta la recarga con el reintento de los 15 segundos (docs/BUGS.md, 16).
  for (let i = 0; i < 60 && p.cargas < 2; i++) { await p.clock.runFor(5000); await p.waitForTimeout(100); }
  await p.recargo(2);
  await cerrar(p);

  // La compu durmió toda la noche: al volver se recarga antes de que empiece nada, sin aviso.
  const q = await abrir(u, '/tasks');
  await q.aviso.waitFor();
  await q.clock.setSystemTime(new Date(Date.now() + 12 * 60 * MIN));
  await q.evaluate(() => window.dispatchEvent(new Event('focus')));
  await q.recargo(2);
  await cerrar(q);
});

test('con la conexión lenta espera a que la página llegue: no recarga encima de la recarga', opciones, async () => {
  let llegar;
  const p = await abrir(await usuario('gina-ver'), '/tasks', { demora: new Promise((r) => { llegar = r; }) });
  await p.aviso.waitFor();
  await p.esconder(true);
  await p.pasar(4);
  // De un tirón: la pide cerca del minuto 5 a 8 y la vieja sigue corriendo un rato más, mientras la nueva no llega.
  await p.clock.runFor(6 * MIN);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(p.cargas, 2, 'una sola recarga en camino');
  llegar();
  await p.locator('.sidebar').waitFor();
  await p.pasar(1);
  assert.equal(await p.aviso.count() + await p.tapa.count(), 0);
  assert.equal(p.cargas, 2);
  await cerrar(p);
});

test('si el navegador insiste con la vieja, prueba dos veces, avisa y deja trabajar: nunca un círculo', opciones, async () => {
  const u = await usuario('eva-ver');
  const p = await abrir(u, '/tasks', { viejas: 99 });
  const avisos = [];
  await p.route('**/api/errores', (r) => { avisos.push(r.request().postDataJSON().mensaje); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await p.aviso.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.recargo(3);   // la del botón, y otra pidiéndole al navegador que no use la guardada
  await p.aviso.getByText('No se pudo actualizar').waitFor();
  await p.foto('5-no-pudo-compu');
  await p.pasar(20);
  assert.equal(p.cargas, 3);
  assert.equal(await p.tapa.count(), 0, 'no le tapa el Hub a quien no puede actualizar');
  assert.equal(avisos.filter((m) => /No se pudo actualizar/.test(m)).length, 1, 'queda en Salud del Hub');
  await cerrar(p);
});

test('una respuesta suelta de la versión anterior (recién publicado) no le pide nada a nadie', opciones, async () => {
  // La pestaña tiene la más nueva y version.json contesta una anterior, como en los segundos en que conviven las dos.
  const p = await abrir(await usuario('flor-ver'), '/tasks', { fecha: Date.now() + 86_400_000 });
  await p.locator('.sidebar').waitFor();
  await p.pasar(4);
  assert.equal(await p.aviso.count(), 0);
  await p.pasar(12);   // si se sostiene, es «Volver a la versión anterior»: sí
  await p.aviso.waitFor();
  await cerrar(p);
});

test('el celular, el Depósito y Prioridades también lo piden, y entra en la pantalla', opciones, async () => {
  const casos = [['movil', { profile: 'comercial' }, '/', TITULO], ['deposito', { profile: 'deposito' }, '/', TITULO], ['prioridades', { profile: 'comercial' }, '/prioridades/', 'Estás usando una versión desactualizada de Prioridades']];
  for (const [n, perfil, ruta, titulo] of casos) {
    const p = await abrir(await usuario(`${n}-ver`, perfil), ruta, { celular: true });
    await p.aviso.waitFor();
    await p.locator('.carga-pantalla, .formas-loader').first().waitFor({ state: 'detached' }).catch(() => undefined);
    await p.foto(`6-${n}-aviso`);
    for (let i = 0; i < 6; i++) { await p.evaluate(() => window.dispatchEvent(new Event('touchstart'))); await p.pasar(2); }
    await p.tapa.getByRole('heading', { name: titulo }).waitFor();
    assert.ok(await p.evaluate(() => document.querySelector('.version-obliga').scrollWidth <= innerWidth), `${n}: no se sale a lo ancho`);
    await p.foto(`7-${n}-obliga`);
    await p.tapa.getByRole('button', { name: 'Actualizar ahora' }).tap();
    await p.recargo(2);
    await cerrar(p);
  }
});

test('Claude sabe quién tiene una versión vieja', async () => {
  const { version } = await (await fetch(`${CRM}/version.json`)).json();
  assert.match(version, /^[0-9a-f]{12}$/);
  const [alDia, vieja, sinDecir] = await Promise.all(['gabi-ver', 'hugo-ver', 'ines-ver'].map((n) => usuario(n)));
  const conexiones = await Promise.all([[alDia, `?v=${version}`], [vieja, '?v=aaaaaaaaaaaa'], [sinDecir, '']].map(async ([u, v]) => {
    const { pase } = (await api('GET', '/meta', undefined, { 'x-dev-user': u.email })).presencia;
    const ws = new WebSocket(`${CRM.replace(/^http/, 'ws')}/api/presencia/vivo${v}`, ['presencia', pase]);
    await new Promise((ok, mal) => { ws.onmessage = ok; ws.onerror = mal; });
    return ws;
  }));
  const { personas } = await api('GET', '/presencia');
  const de = (u) => personas.find((x) => x.id === u.id);
  assert.deepEqual([de(alDia), de(vieja), de(sinDecir)].map((x) => x.version_vieja), [undefined, true, true]);
  conexiones.forEach((ws) => ws.close());
});

test('todo lo que se manda al Hub se cuenta, así no se recarga en el medio (contarEnvio)', () => {
  const raiz = fileURLToPath(new URL('../web/', import.meta.url));
  const archivos = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? archivos(join(d, f)) : [join(d, f)]));
  const malos = [];
  for (const f of ['src', 'prioridades/src', 'rotulador/src'].flatMap((d) => archivos(join(raiz, d))).filter((x) => /\.tsx?$/.test(x) && !x.endsWith('errores.ts'))) {
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (/\bfetch\(.*method: '(POST|PUT|PATCH|DELETE)'/.test(l) && !/contarEnvio\(fetch\(/.test(l)) malos.push(`${f.slice(raiz.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(malos, [], 'usar contarEnvio(fetch(…)) de web/src/sinGuardar.ts');
});
