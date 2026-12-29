// Salud del Hub, parte 1: el registro de errores (src/worker/errores.ts, saludMcp.ts, Configuración → Salud del Hub;
// pedido de Rodrigo del 17/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
// En los mensajes, sin números: el registro agrupa ignorando las palabras con números (errores.ts, normalizar).
const TAG = RUN.replace(/\d/g, (d) => 'abcdefghij'[d]);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// El error se anota sin demorar la respuesta (waitUntil): se espera un poco a que aparezca.
async function buscar(pred, estado = 'todos') {
  for (let i = 0; i < 20; i++) {
    const r = await call('GET', `/salud/errores?estado=${estado}&limite=300`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const e = r.data.errores.find(pred);
    if (e) return e;
    await esperar(250);
  }
  return undefined;
}

test('salud: un 500 del servidor queda anotado, agrupado sin los números', async () => {
  const r = await call('GET', `/salud/probar-error?n=${encodeURIComponent(`${TAG} pedido 31923`)}`);
  assert.equal(r.status, 500);
  const delRun = (x) => x.origen === 'servidor' && x.ruta === '/api/salud/probar-error' && x.mensaje.includes(TAG);
  const e = await buscar(delRun);
  assert.ok(e, 'aparece en Salud del Hub');
  assert.match(e.mensaje, /^Error de prueba/);
  assert.equal(e.metodo, 'GET');
  assert.match(e.detalle ?? '', /Error de prueba[\s\S]*at /, 'con el stack');
  // Otro número, el mismo error: no suma un renglón nuevo.
  await call('GET', `/salud/probar-error?n=${encodeURIComponent(`${TAG} pedido 32087`)}`);
  await esperar(500);
  const todos = (await call('GET', '/salud/errores?estado=todos&limite=300')).data.errores.filter(delRun);
  assert.equal(todos.length, 1);
});

test('salud: la pantalla avisa sus errores; solo un administrador los ve y los marca', async () => {
  const vera = await usuario('vera-salud', { profile: 'comercial' });
  const msg = `Cannot read properties of undefined (reading 'x') ${TAG}`;
  assert.equal((await call('POST', '/errores', {}, como(vera))).status, 400, 'sin mensaje, no');
  const r = await call('POST', '/errores', { mensaje: msg, detalle: 'at Produccion (Produccion.tsx:10)', ruta: '/produccion?vista=3' }, como(vera));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const e = await buscar((x) => x.mensaje === msg);
  assert.ok(e);
  assert.equal(e.origen, 'pantalla');
  assert.equal(e.ruta, '/produccion', 'sin lo que va después de «?»');
  assert.deepEqual(e.personas, [vera.name]);

  // Una comercial no ve la lista ni marca.
  assert.equal((await call('GET', '/salud/errores', undefined, como(vera))).status, 403);
  assert.equal((await call('PATCH', `/salud/errores/${e.firma}`, { resuelto: true }, como(vera))).status, 403);

  // El administrador lo marca resuelto con una nota; sale de «abiertos».
  assert.equal((await call('PATCH', `/salud/errores/${e.firma}`, {})).status, 400);
  assert.equal((await call('PATCH', `/salud/errores/${e.firma}`, { resuelto: true, nota: 'PR de prueba' })).status, 200);
  assert.equal(await buscar((x) => x.firma === e.firma, 'abiertos'), undefined);
  const resuelto = await buscar((x) => x.firma === e.firma, 'resueltos');
  assert.equal(resuelto.nota, 'PR de prueba');

  // Si vuelve a pasar, se reabre solo y lo dice.
  await call('POST', '/errores', { mensaje: msg, ruta: '/produccion' }, como(vera));
  const otra = await buscar((x) => x.firma === e.firma && !x.resuelto_at, 'abiertos');
  assert.ok(otra, 'se reabrió');
  assert.ok(otra.reabierto_at);
  assert.equal(otra.veces, 2);
  assert.equal((await call('PATCH', '/salud/errores/no-existe', { resuelto: true })).status, 404);
});

test('salud: Depósito también avisa los errores de su pantalla', async () => {
  const dep = (await call('POST', '/users', { name: `Mesa salud ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const msg = `Error en Hoy en el depósito ${TAG}`;
  assert.equal((await call('POST', '/errores', { mensaje: msg, ruta: '/' }, como(dep))).status, 200);
  assert.ok(await buscar((x) => x.mensaje === msg));
  assert.equal((await call('GET', '/salud/errores', undefined, como(dep))).status, 403);
});

test('salud desde Claude: salud_errores y salud_error_marcar, solo administradores', async () => {
  const admin = await usuario('admin-salud', { role: 'admin' });
  const vera = await usuario('vera-salud-mcp', { profile: 'comercial' });
  const msg = `Error para Claude ${TAG}`;
  await call('POST', '/errores', { mensaje: msg, ruta: '/pedidos' }, como(vera));
  assert.ok(await buscar((x) => x.mensaje === msg));

  const deAdmin = mcpDe(await tokenDe(admin));
  const lista = await deAdmin('tools/call', { name: 'salud_errores', arguments: { origen: 'pantalla' } });
  assert.equal(lista.isError, undefined, lista.content?.[0]?.text);
  const e = lista.structuredContent.errores.find((x) => x.mensaje === msg);
  assert.ok(e, 'lo mismo que la pantalla');
  const m = await deAdmin('tools/call', { name: 'salud_error_marcar', arguments: { firma: e.firma, resuelto: true, nota: 'PR #1' } });
  assert.equal(m.isError, undefined, m.content?.[0]?.text);
  assert.equal((await buscar((x) => x.firma === e.firma, 'resueltos')).nota, 'PR #1');

  // Una comercial no tiene las herramientas.
  const deVera = mcpDe(await tokenDe(vera));
  const tools = (await deVera('tools/list', {})).tools.map((t) => t.name);
  assert.ok(!tools.includes('salud_errores'));
  const no = await deVera('tools/call', { name: 'salud_errores', arguments: {} });
  assert.equal(no.isError, true);
});

test('salud: el Boceteador avisa que falló su IA, sin clave y sin texto libre', async () => {
  const avisar = (b) => fetch(`${CRM}/hooks/boceteador-ia`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await avisar({ tipo: `cualquier texto ${TAG}` })).status, 400);
  assert.equal((await avisar({ tipo: 'modelo', modelo: 'gpt-image-2.6-sunburst', estado: 404 })).status, 200);
  const e = await buscar((x) => x.ruta === '/boceteador/ia' && x.mensaje.includes('un modelo se dio de baja'));
  assert.ok(e);
  assert.equal(e.origen, 'servidor');
});
