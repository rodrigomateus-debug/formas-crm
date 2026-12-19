// Prueba de pantalla de la app Prioridades (web/prioridades) en un celular: orden, «Ya la hice» y «Posponer» cambian la
// tarea en el Hub, nada se sale a lo ancho y el manifest es el suyo. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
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
const dias = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

test('Prioridades en el celular: semáforo, «Ya la hice» y «Posponer» resuelven en el Hub', opciones, async (t) => {
  t.after(() => navegador?.close());
  const vera = await api('POST', '/users', { email: `vera-app.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' });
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
  assert.equal((await primera.locator('.btn.primary').textContent()).trim(), 'Ya la hice');
  const anchoDoc = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(anchoDoc <= 390, `nada se sale a lo ancho (${anchoDoc}px)`);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/app-lista.png` });

  await primera.locator('.btn.primary').click();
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
