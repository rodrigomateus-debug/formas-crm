// Cómo suena el Hub cuando llega un mensaje (web/src/AvisoMensajes.ts, sonidoMensajes.ts; docs/CONVERSACION.md): una sola vez aunque haya
// varias pestañas, una sola vez por ráfaga, también en segundo plano, y se apaga desde la campanita.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
after(() => navegador?.close());
const opciones = navegador ? {} : { skip: motivo };

async function ok(method, ruta, body, headers = {}) {
  const res = await fetch(`${CRM}/api${ruta}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${ruta}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });
const hasta = async (f, que) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`no pasó: ${que}`); };

const contexto = async (u) => {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: como(u) });
  await ctx.addInitScript(() => {
    window.sonidos = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { window.sonidos++; return start.apply(this, a); };
    window.ocultar = (si) => {
      for (const [k, v] of [['visibilityState', si ? 'hidden' : 'visible'], ['hidden', si]]) Object.defineProperty(document, k, { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  return ctx;
};
// Una pestaña conectada; `tocar`: la persona ya hizo clic en ella (sin eso, el navegador no la deja sonar).
const pestana = async (ctx, ruta = '/tasks', tocar = true) => {
  const p = await ctx.newPage();
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  await p.goto(CRM + ruta);
  await p.locator('.presencia-btn').waitFor();
  if (tocar) await p.locator('.topbar').click({ position: { x: 600, y: 5 } });
  return p;
};
const sonidos = (p) => p.evaluate(() => window.sonidos);
const preparar = async (n) => {
  const [ana, beto] = await Promise.all([usuario(`ana-${n}`), usuario(`beto-${n}`, { profile: 'logistica' })]);
  const pedido = await ok('POST', '/records/order', { props: { hs_order_name: `Pedido ${n} ${RUN}`, owner_id: ana.id } });
  return { ana, beto, pedido, escribir: (body) => ok('POST', `/records/order/${pedido.id}/conversacion`, { body }, como(beto)) };
};

test('suena una sola vez con varias pestañas y con una ráfaga, y el globito se actualiza en el momento', opciones, async () => {
  const { ana, escribir } = await preparar('varias');
  await escribir('de antes de abrir el Hub');
  const ctx = await contexto(ana);
  const [a, b] = [await pestana(ctx), await pestana(ctx)];
  const total = async () => (await sonidos(a)) + (await sonidos(b));
  await a.waitForTimeout(1500);
  assert.equal(await total(), 0, 'lo que ya estaba sin leer no suena');
  await Promise.all([escribir('uno'), escribir('dos'), escribir('tres')]);
  await hasta(async () => (await total()) > 0, 'suena');
  await a.locator('.nav-link .count', { hasText: '4' }).waitFor({ timeout: 8000 });
  await a.waitForTimeout(1200);
  assert.equal(await total(), 1);
  // Pasada la ráfaga, otro mensaje vuelve a sonar.
  await a.waitForTimeout(4500);
  await escribir('cuatro');
  await hasta(async () => (await total()) === 2, 'suena de nuevo');
  assert.deepEqual([...a.errores, ...b.errores], []);
  await ctx.close();
});

test('en segundo plano suena igual y lo dice el nombre de la pestaña; sin tocar la página no suena ni molesta', opciones, async () => {
  const { ana, escribir } = await preparar('fondo');
  const ctx = await contexto(ana);
  const sinTocar = await pestana(ctx, '/tasks', false);
  await escribir('nadie tocó');
  await sinTocar.locator('.nav-link .count').waitFor({ timeout: 8000 });
  assert.equal(await sonidos(sinTocar), 0);
  // Otra pestaña que sí se tocó: suena ahí, aunque no se vea.
  const p = await pestana(ctx);
  const titulo = await p.title();
  await p.evaluate(() => window.ocultar(true));
  await escribir('en segundo plano');
  await hasta(async () => (await sonidos(p)) === 1, 'suena oculta');
  assert.equal(await p.title(), `(1) ${titulo}`);
  await p.evaluate(() => window.ocultar(false));
  assert.equal(await p.title(), titulo);
  assert.equal(await sonidos(sinTocar), 0);
  assert.deepEqual([...p.errores, ...sinTocar.errores], []);
  await ctx.close();
});

test('con la conversación abierta a la vista no suena', opciones, async () => {
  const { ana, pedido, escribir } = await preparar('abierta');
  const ctx = await contexto(ana);
  const p = await pestana(ctx, `/orders/${pedido.id}?conversacion=1`);
  const otra = await pestana(ctx);
  await p.locator('.msg-lista, .conv-lista, textarea, [contenteditable]').first().waitFor();
  await escribir('la está mirando');
  await p.waitForTimeout(2500);
  assert.deepEqual([await sonidos(p), await sonidos(otra)], [0, 0]);
  await ctx.close();
});

test('sin la conexión en vivo, suena con la lectura de siempre', opciones, async () => {
  const { ana, escribir } = await preparar('lectura');
  const ctx = await contexto(ana);
  const p = await ctx.newPage();
  await p.clock.install();
  await p.routeWebSocket('**/api/presencia/vivo', (ws) => ws.close({ code: 1011 }));
  await p.goto(CRM + '/tasks');
  await p.locator('.campanita-btn').click();
  await p.locator('.notif-lista > *').first().waitFor();
  await p.waitForTimeout(500);   // la primera lectura de las conversaciones, vacía
  await escribir('por la lectura');
  await p.waitForTimeout(500);
  assert.equal(await sonidos(p), 0);
  await p.clock.runFor(46_000);
  for (let i = 0; i < 30 && !(await sonidos(p)); i++) { await p.waitForTimeout(100); await p.clock.runFor(200); }
  assert.equal(await sonidos(p), 1);
  await ctx.close();
});

test('se apaga desde la campanita, queda guardado, y prenderlo lo hace escuchar', opciones, async () => {
  const { ana, escribir } = await preparar('apagar');
  const ctx = await contexto(ana);
  const p = await pestana(ctx);
  await p.locator('.campanita-btn').click();
  const casilla = p.getByLabel('Sonido con cada mensaje');
  assert.equal(await casilla.isChecked(), true);
  const guardar = () => p.waitForResponse((r) => r.url().endsWith('/api/meta'));
  await Promise.all([guardar(), casilla.click()]);
  assert.equal((await ok('GET', '/me/sonido', undefined, como(ana))).activo, false);
  await escribir('en silencio');
  await p.locator('.nav-link .count').waitFor({ timeout: 8000 });
  await p.waitForTimeout(800);
  assert.equal(await sonidos(p), 0);
  await p.getByRole('button', { name: 'Escuchar' }).click();
  await hasta(async () => (await sonidos(p)) === 1, 'escuchar');
  await Promise.all([guardar(), casilla.click()]);
  await hasta(async () => (await sonidos(p)) === 2, 'al prenderlo se escucha');
  await p.reload();
  await p.locator('.campanita-btn').click();
  assert.equal(await casilla.isChecked(), true);
  assert.deepEqual(p.errores, []);
  await ctx.close();
});
