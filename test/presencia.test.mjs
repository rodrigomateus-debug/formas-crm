// Quién está usando el Hub ahora (src/worker/presencia.ts, web/src/presencia.ts, PresenciaBoton.tsx; docs/PRESENCIA.md; pedido de
// Rodrigo del 24/12/2026). Lo que más importa: conectarse no toca la base, y si falla el Hub sigue igual.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { enLaBase } from './enLaBase.mjs';
import { build } from 'esbuild';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);

async function call(method, ruta, body, headers = {}) {
  const res = await fetch(`${CRM}/api${ruta}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });
const presenciaDe = async (u, extra = {}) => (await ok('GET', '/meta', undefined, { ...como(u), ...extra })).presencia;
const hasta = async (f, que) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`no pasó: ${que}`); };

const sql = (command) => enLaBase(command);

const abiertas = [];
// Una pantalla: lo último que le llegó y cómo se cerró.
function pantalla(pase) {
  const ws = new WebSocket(`${CRM.replace(/^http/, 'ws')}/api/presencia/vivo`, ['presencia', ...(pase ? [pase] : [])]);
  const p = { ws, listas: 0, personas: null, latidos: 0, cerrada: false, de: (u) => p.personas?.filter((x) => x.id === u.id) ?? [] };
  ws.onmessage = (e) => { if (e.data === ':') { p.latidos++; return; } p.listas++; p.personas = JSON.parse(e.data).personas; };
  ws.onclose = () => { p.cerrada = true; };
  ws.onerror = () => {};
  abiertas.push(p);
  return p;
}

let dir, hub, presencia;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presencia-'));
  const compilar = async (archivo) => {
    const outfile = path.join(dir, `${archivo}.mjs`);
    await build({ entryPoints: [fileURLToPath(new URL(`../src/worker/${archivo}.ts`, import.meta.url))], bundle: true, format: 'esm', platform: 'node', outfile, external: ['cloudflare:*'], logLevel: 'silent',
      banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(import.meta.url)});` } });
    return import(pathToFileURL(outfile).href);
  };
  [hub, presencia] = await Promise.all([compilar('index'), compilar('presencia')]);
});
after(async () => { abiertas.forEach((p) => p.ws.close()); await navegador?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('conectarse no toca la base: con D1 caída, la conexión entra igual', async () => {
  const usos = [];
  const base = new Proxy({}, { get: (_t, k) => { usos.push(k); throw new Error('D1 no se toca'); } });
  let pedido;
  const env = { SESSION_SECRET: 'x', DB: base, PRESENCIA: { idFromName: (n) => n, get: () => ({ fetch: async (url) => { pedido = url; return new Response('entró'); } }) } };
  const ana = { id: 7, email: 'ana@formas.ar', role: 'member' };
  const { pase } = await presencia.presenciaPara(env, { user: ana, source: 'crm' });
  const abrir = (protocolo) => hub.default.fetch(new Request('https://hub.ejemplo/api/presencia/vivo', { headers: { upgrade: 'websocket', 'sec-websocket-protocol': protocolo } }), env, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(await (await abrir(`presencia, ${pase}`)).text(), 'entró');
  assert.match(pedido, /id=7&/);
  assert.equal((await abrir('presencia')).status, 401);
  assert.equal((await abrir(`presencia, ${pase}x`)).status, 401);
  assert.deepEqual(usos, []);
  // Con un token no hay pase; sin el servicio, tampoco (y el Hub anda igual).
  assert.equal(await presencia.presenciaPara(env, { user: ana, source: 'mcp' }), null);
  assert.equal(await presencia.presenciaPara({ ...env, PRESENCIA: undefined }, { user: ana, source: 'crm' }), null);
});

test('quien se fue sin avisar y quien tiene el pase vencido salen en la revisión; sin cambios no se manda nada', async () => {
  globalThis.WebSocketRequestResponsePair ??= class {};
  const ya = Date.now(), min = 60_000;
  const ws = (ficha, latido) => ({ readyState: 1, ficha: { activo: true, desde: ya - 60 * min, hasta: ya + 60 * min, ...ficha }, latido, mandado: [], codigo: null,
    deserializeAttachment() { return this.ficha; }, serializeAttachment(f) { this.ficha = f; }, send(m) { this.mandado.push(m); }, close(c) { this.codigo = c; this.readyState = 2; } });
  const viva = ws({ id: 1 }, new Date(ya - min)), dormida = ws({ id: 2 }, new Date(ya - 10 * min)), vencida = ws({ id: 3, hasta: ya - 1 }, new Date(ya));
  let alarma = null, guardado = new Map([[1, ya - min], [9, ya - 6 * min]]);   // 9 usó Claude hace seis minutos: ya no cuenta
  const storage = { setAlarm: async (t) => { alarma = t; }, getAlarm: async () => alarma, get: async () => guardado, put: async (_k, v) => { guardado = v; }, delete: async () => { guardado = undefined; } };
  const p = new presencia.Presencia({ setWebSocketAutoResponse() {}, getWebSockets: () => [viva, dormida, vencida], getWebSocketAutoResponseTimestamp: (x) => x.latido, blockConcurrencyWhile: (f) => f(), storage });
  await new Promise((r) => setTimeout(r));
  await p.alarm();
  assert.deepEqual([viva.codigo, dormida.codigo, vencida.codigo], [null, 4000, 4001]);
  assert.deepEqual(viva.mandado.map((m) => JSON.parse(m).personas), [[{ id: 1, abierto: true, activo: true, claude: ya - min }]]);
  assert.deepEqual([...guardado.keys()], [1], 'lo que se apagó se borra');
  assert.ok(alarma > ya, 'sigue revisando mientras haya alguien');
  await p.alarm();
  p.webSocketMessage(viva, 'activo'); p.webSocketMessage(viva, 'cualquier cosa');
  assert.equal(viva.mandado.length, 1, 'nada cambió');
  viva.readyState = 3; alarma = null;
  p.claude.clear();
  await p.alarm();
  assert.equal(alarma, null, 'sin nadie, no corre más');
});

test('dos personas se ven; varias pestañas cuentan una vez; activo e inactivo; al cerrar, sale', async () => {
  const [ana, beto] = await Promise.all([usuario('ana-pres'), usuario('beto-pres', { profile: 'logistica' })]);
  const [pa, pb] = await Promise.all([presenciaDe(ana), presenciaDe(beto)]);
  assert.equal(pa.yo, ana.id);
  const a1 = pantalla(pa.pase), a2 = pantalla(pa.pase), b = pantalla(pb.pase);
  await hasta(() => a1.de(beto).length && b.de(ana).length && a2.personas, 'se ven');
  assert.deepEqual(b.de(ana), [{ id: ana.id, abierto: true, activo: true }], 'dos pestañas, una sola vez, y sin ningún otro dato');
  a1.ws.send('inactivo');
  a1.ws.send('.');
  await hasta(() => a1.latidos === 1, 'contesta el latido');
  assert.equal(b.de(ana)[0].activo, true, 'en la otra pestaña sigue activa');
  a2.ws.send('inactivo');
  await hasta(() => b.de(ana)[0].activo === false, 'inactiva en las dos');
  a1.ws.send('activo');
  await hasta(() => b.de(ana)[0].activo, 'volvió');

  // Desde Claude, lo mismo, con el nombre. Preguntar no lo muestra conectado.
  const caro = await usuario('caro-pres');
  const { token } = await ok('POST', '/tokens', { name: 'MCP', source: 'mcp', user_id: caro.id });
  const mcp = async (t, method, params) => (await (await fetch(`${CRM}/mcp/${t}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const r = JSON.parse((await mcp(token, 'tools/call', { name: 'quien_esta_en_el_hub', arguments: {} })).content[0].text);
  assert.deepEqual(r.personas.find((x) => x.id === ana.id), { id: ana.id, nombre: ana.name, abierto: true, activo: true, version_vieja: true });   // esta conexión no dice su versión (docs/VERSION.md)
  assert.ok(!r.personas.some((x) => x.id === caro.id));
  assert.equal((await fetch(`${CRM}/api/meta`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json())).presencia, null);

  a1.ws.close(); a2.ws.close();
  await hasta(() => !b.de(ana).length, 'al cerrar la última pestaña, sale');
});

test('con Claude: la señal aparece sin tocar la base, no frena la llamada y cuenta solo el Claude de una persona', async () => {
  const pedidos = [], usos = [];
  const base = new Proxy({}, { get: (_t, k) => { usos.push(k); throw new Error('D1 no se toca'); } });
  const env = (fetch) => ({ DB: base, PRESENCIA: { idFromName: (n) => n, get: () => ({ fetch }) } });
  const esperas = [], exec = { waitUntil: (p) => esperas.push(p) };
  const ctx = (id, extra = {}) => ({ user: { id, email: `u${id}@formas.ar`, role: 'member' }, source: 'mcp', claudeConectado: true, ...extra });
  const anda = env(async (u) => { pedidos.push(u); return new Response(null); });
  presencia.senalClaude(anda, ctx(1), exec);
  presencia.senalClaude(anda, ctx(1), exec);
  assert.equal(pedidos.length, 1, 'una por minuto, aunque haga muchas llamadas');
  presencia.senalClaude(anda, ctx(2, { claudeConectado: false }), exec);   // un token hecho a mano: una integración
  presencia.senalClaude(anda, ctx(3, { user: { id: 3, email: 'x@afuera.test', role: 'viewer' } }), exec);
  assert.equal(pedidos.length, 1);
  presencia.senalClaude(env(async () => { throw new Error('caído'); }), ctx(4), exec);
  presencia.senalClaude(env(() => { throw new Error('caído'); }), ctx(5), exec);
  presencia.senalClaude({ DB: base }, ctx(6), exec);
  await Promise.all(esperas);
  assert.deepEqual(usos, []);

  // De punta a punta: Iván solo con Claude; después abre el Hub y tiene las dos cosas, en una sola entrada.
  const [ivan, juli] = await Promise.all([usuario('ivan-pres'), usuario('juli-pres')]);
  const { token } = await ok('POST', '/tokens', { name: 'Claude', source: 'mcp', user_id: ivan.id });
  const j = pantalla((await presenciaDe(juli)).pase);
  await hasta(() => j.personas, 'entra');
  const usar = (method, params) => fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());
  await usar('tools/call', { name: 'funciones_beta', arguments: {} });
  sql(`UPDATE api_tokens SET client_id = 'prueba' WHERE user_id = ${ivan.id}`);
  await usar('tools/list');   // Claude pide la lista solo, al abrir un chat: no es usarlo
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(j.de(ivan), []);
  await usar('tools/call', { name: 'funciones_beta', arguments: {} });
  await hasta(() => j.de(ivan).length, 'aparece con Claude');
  const { claude, ...resto } = j.de(ivan)[0];
  assert.deepEqual(resto, { id: ivan.id, abierto: false, activo: false }, 'ni qué hizo ni qué herramienta');
  assert.ok(Math.abs(Date.now() - claude) < 60_000);
  const i = pantalla((await presenciaDe(ivan)).pase);
  await hasta(() => j.de(ivan)[0].abierto, 'las dos cosas');
  assert.equal(j.de(ivan).length, 1);
  i.ws.close();
  await hasta(() => !j.de(ivan)[0].abierto, 'cierra el Hub y sigue con Claude');
});

test('quién no: un invitado de afuera ni ve ni aparece, y «Ver como» no muestra conectado al otro', async () => {
  const invitado = await ok('POST', '/users', { email: `invitado.${RUN}@afuera.test`, name: `Invitado ${RUN}`, role: 'viewer', profile: 'comercial' });
  assert.equal(await presenciaDe(invitado), null);
  assert.equal((await ok('GET', '/presencia/pase', undefined, como(invitado))).presencia, null);
  assert.equal((await call('GET', '/presencia', undefined, como(invitado))).status, 403);
  const yo = (await ok('GET', '/me')).id;
  const dana = await usuario('dana-pres');
  const comoDana = (await ok('GET', '/meta', undefined, { 'x-ver-como': String(dana.id) }));
  assert.equal(comoDana.me.id, dana.id);
  assert.deepEqual([comoDana.presencia.yo, comoDana.presencia.ve], [yo, true]);
  assert.equal((await ok('GET', '/meta', undefined, { 'x-ver-como': String(invitado.id) })).presencia.ve, false, 'como el invitado, no se ve al equipo');
  // El Depósito cuenta (es del equipo) y puede renovar su pase.
  const mesa = await usuario('mesa-pres', { profile: 'deposito' });
  assert.ok((await ok('GET', '/presencia/pase', undefined, como(mesa))).presencia.pase);
  // Sin pase válido no se conecta.
  for (const malo of [null, 'inventado.firma']) { const p = pantalla(malo); await hasta(() => p.cerrada, 'se rechaza'); assert.equal(p.listas, 0); }
});

const abrirHub = async (u, ruta = '/tasks', antes) => {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: como(u) });
  const pag = await ctx.newPage();
  pag.errores = [];
  pag.on('pageerror', (e) => pag.errores.push(e.message));
  await antes?.(pag);
  await pag.goto(`${CRM}${ruta}`);
  return pag;
};

test('pantalla: las fotos, el detalle al pasar el mouse, el «+N» y quien se va', navegador ? {} : { skip: motivo }, async () => {
  const [eva, ...otros] = await Promise.all(['eva-pres', 'fede-pres', 'gabi-pres', 'hugo-pres', 'ines-pres'].map((n) => usuario(n)));
  const pag = await abrirHub(eva);
  await pag.locator('.presencia-btn').waitFor();
  const suyas = [];
  for (const u of otros) suyas.push(pantalla((await presenciaDe(u)).pase));
  await pag.locator('.presencia-mas').waitFor();
  suyas[0].ws.send('inactivo');
  await pag.locator('.presencia-btn').hover();
  const fila = (u) => pag.locator('.presencia-fila', { hasText: u.name });
  await fila(otros[0]).getByText('Ausente', { exact: true }).waitFor();
  // El puntito: aro para el ausente, lleno para quien lo usa; también en las fotos de la barra.
  assert.equal(await fila(otros[0]).locator('.presencia-punto.ausente').count(), 1);
  await fila(otros[1]).getByText('Usándolo ahora').waitFor();
  assert.equal(await fila(otros[1]).locator('.presencia-punto:not(.ausente)').count(), 1);
  assert.equal(await pag.locator('.presencia-btn .presencia-punto').count(), await pag.locator('.presencia-btn .presencia-foto:not(.claude)').count());
  assert.match(await pag.locator('.presencia-fila').last().innerText(), new RegExp(`${eva.name} \\(vos\\)`));
  assert.equal(await pag.locator('.presencia-titulo .beta').count(), 1);
  // Los tres casos: a mano, solo con Claude y las dos cosas.
  assert.equal(await fila(otros[0]).locator('.presencia-agente').count(), 0);
  const { token } = await ok('POST', '/tokens', { name: 'Claude', source: 'mcp', user_id: otros[0].id });
  sql(`UPDATE api_tokens SET client_id = 'prueba' WHERE user_id = ${otros[0].id}`);
  await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'funciones_beta', arguments: {} } }) });
  await fila(otros[0]).getByText('Ausente · Con Claude, recién', { exact: true }).waitFor();
  assert.equal(await fila(otros[0]).locator('.presencia-foto.claude > .presencia-agente').count(), 1, 'la carita, y su foto chiquita');
  suyas[0].ws.send('activo');
  await fila(otros[0]).getByText('Usándolo ahora · Con Claude, recién').waitFor();
  assert.equal(await fila(otros[0]).locator('.presencia-foto.ambos .chiquita .presencia-agente').count(), 1, 'su foto, y la carita chiquita');
  // Cierra el Hub y sigue solo con Claude: sin puntito, porque puede no estar ahí.
  suyas[0].ws.close();
  await fila(otros[0]).getByText('Con Claude, recién', { exact: true }).waitFor();
  assert.equal(await fila(otros[0]).locator('.presencia-punto').count(), 0);
  suyas[1].ws.close();
  await fila(otros[1]).waitFor({ state: 'detached', timeout: 15000 });
  await pag.mouse.move(400, 500);
  await pag.locator('.presencia-pop').waitFor({ state: 'detached' });
  await pag.setViewportSize({ width: 390, height: 800 });
  assert.equal(await pag.locator('.presencia-btn').isVisible(), false, 'en el celular no molesta');
  assert.deepEqual(pag.errores, []);
  await pag.context().close();
});

test('pantalla: si el servicio se cae, no se ve nada, sin errores ni reintentos en cadena', navegador ? {} : { skip: motivo }, async () => {
  const flor = await usuario('flor-pres');
  let intentos = 0;
  const pag = await abrirHub(flor, '/tasks', async (p) => {
    await p.clock.install();
    await p.routeWebSocket(/\/api\/presencia\/vivo/, (ws) => { intentos++; ws.close({ code: 1011 }); });
  });
  await pag.locator('.tema-btn').waitFor();
  await pag.clock.runFor(3000);
  await hasta(() => intentos === 1, 'intenta una vez');
  for (let i = 0; i < 60; i++) { await pag.clock.runFor(60_000); await pag.waitForTimeout(20); }
  assert.ok(intentos >= 3 && intentos <= 9, `en una hora, ${intentos} intentos`);
  assert.equal(await pag.locator('.presencia').count(), 0);
  assert.deepEqual(pag.errores, []);
  await pag.context().close();
});
