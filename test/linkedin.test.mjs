// LinkedIn (src/worker/inbound.ts, docs/LINKEDIN.md): conectar Inbound Tools (simulado en el 8788), que el Hub solo lea, que los tokens no
// salgan del servidor, y el permiso de cada persona. Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const sql = (q) => JSON.parse(enLaBase(q))[0].results;
const RUN = Date.now().toString(36);
const call = async (method, ruta, body, headers = {}) => {
  const res = await fetch(`${CRM}/api${ruta}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
};
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });

// Inbound Tools simulado: registra, da tokens que se renuevan (el de renovar cambia cada vez) y contesta por SSE.
const it = { equipo: [], llamadas: [], registros: [], tokens: [], metodos: [], revocados: [], vale: null, renovar: null, n: 0, renovarFalla: false, herramientas: ['get_logged_in_user', 'get_team_activity_by_user', 'list_inbox_chats', 'get_chat_messages', 'send_message'] };
let server;
const contestar = ({ name, arguments: a }) => (name === 'get_logged_in_user' ? { id: 'yo', organizationId: 'org-1' }
  : { success: true, data: it.equipo.filter((p) => !a.userId || p.userId === a.userId).map((p) => ({ ...p, messagesSent: 10, responses: 4, responseRate: 0, invitesSent: 20, connections: 5, acceptanceRate: 0, comments: 1, reactions: 2, profileVisits: 3 })) });
before(async () => {
  server = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const json = (s, o, h = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    if (req.url === '/oauth/register') { it.registros.push(JSON.parse(b)); return json(201, { client_id: 'cli-1' }); }
    if (req.url === '/oauth/revoke') { it.revocados.push(new URLSearchParams(b).get('token')); return json(200, {}); }
    if (req.url === '/oauth/token') {
      const f = Object.fromEntries(new URLSearchParams(b)); it.tokens.push(f);
      if (f.grant_type === 'refresh_token' && (it.renovarFalla || f.refresh_token !== it.renovar)) return json(400, { error: 'invalid_grant' });
      it.n++; it.vale = `secreto-acceso-${it.n}`; it.renovar = `secreto-renovar-${it.n}`;
      return json(200, { access_token: it.vale, refresh_token: it.renovar, expires_in: 3600 });
    }
    if (req.url === '/api/mcp') {
      if (req.headers.authorization !== `Bearer ${it.vale}`) return json(401, { error: 'invalid_token' });
      const m = JSON.parse(b); it.metodos.push(m.method);
      if (m.id == null) { res.writeHead(202); return res.end(); }
      if (m.method === 'tools/call') it.llamadas.push(m.params);
      const result = m.method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify(contestar(m.params)) }] } : m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } } : { tools: it.herramientas.map((name) => ({ name })) };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(8788, r));
  await call('DELETE', '/linkedin/conexion');
});
after(async () => { await call('DELETE', '/linkedin/conexion'); await new Promise((r) => server.close(r)); });

const volver = async (q, headers = {}) => (await fetch(`${CRM}/conectar/inbound/vuelta?${new URLSearchParams(q)}`, { redirect: 'manual', headers })).headers.get('location');
const conectar = async () => {
  const u = new URL((await ok('POST', '/linkedin/conexion', {})).url);
  const p = Object.fromEntries(u.searchParams);
  return { p, fin: await volver({ code: 'codigo', state: p.state }) };
};

test('conectar: PKCE, vuelve la misma persona, una sola vez, y los tokens quedan cifrados', async () => {
  const otro = await usuario('admin-lk', { role: 'admin', profile: undefined });
  const u = new URL((await ok('POST', '/linkedin/conexion', {})).url);
  const p = Object.fromEntries(u.searchParams);
  assert.equal(p.code_challenge_method, 'S256');
  assert.match(p.redirect_uri, /\/conectar\/inbound\/vuelta$/);
  assert.match(await volver({ code: 'x', state: 'inventado' }), /inbound=vencido/);
  assert.match(await volver({ code: 'x', state: p.state }, como(otro)), /inbound=vencido/, 'otra persona no termina el pedido');
  assert.equal(it.tokens.length, 0);
  assert.match(await volver({ code: 'codigo', state: p.state }), /inbound=ok/);
  const t = it.tokens.at(-1);
  assert.equal(createHash('sha256').update(t.code_verifier).digest('base64url'), p.code_challenge);
  assert.match(await volver({ code: 'codigo', state: p.state }), /inbound=vencido/, 'no se usa dos veces');

  const guardado = JSON.stringify(sql('SELECT * FROM inbound_conexion'));
  assert.ok(guardado.includes('cli-1') && !guardado.includes('secreto'), 'cifrados en la base');
  const visto = await ok('GET', '/linkedin/conexion');
  assert.equal(visto.conectada, true);
  assert.deepEqual(Object.keys(visto).sort(), ['conectada', 'conectada_at', 'cuenta_de', 'error', 'probada_at']);
});

test('sin permiso en Inbound Tools no queda conectado', async () => {
  await ok('DELETE', '/linkedin/conexion');
  const { p } = { p: Object.fromEntries(new URL((await ok('POST', '/linkedin/conexion', {})).url).searchParams) };
  assert.match(await volver({ error: 'access_denied', state: p.state }), /inbound=cancelado/);
  assert.equal((await ok('GET', '/linkedin/conexion')).conectada, false);
  assert.equal((await call('POST', '/linkedin/conexion/probar', {})).status, 409);
});

test('probar no lee datos, renueva el token vencido y avisa si hay que volver a conectar', async () => {
  assert.match((await conectar()).fin, /inbound=ok/);
  it.metodos.length = 0;
  assert.deepEqual((await ok('POST', '/linkedin/conexion/probar', {})).faltan, []);
  assert.deepEqual(it.metodos, ['initialize', 'notifications/initialized', 'tools/list'], 'ninguna herramienta llamada');

  // Dejó de valer antes de tiempo: renueva una vez y sigue, y la próxima usa el nuevo.
  it.vale = 'otro';
  await ok('POST', '/linkedin/conexion/probar', {});
  assert.equal(it.tokens.at(-1).grant_type, 'refresh_token');
  const van = it.tokens.length;
  await ok('POST', '/linkedin/conexion/probar', {});
  assert.equal(it.tokens.length, van);

  it.herramientas = it.herramientas.filter((h) => h !== 'list_inbox_chats');
  assert.deepEqual((await ok('POST', '/linkedin/conexion/probar', {})).faltan, ['list_inbox_chats']);

  it.vale = 'otro'; it.renovarFalla = true;
  const r = await call('POST', '/linkedin/conexion/probar', {});
  assert.equal(r.status, 409);
  assert.match(r.data.error, /volver a conectar/);
  assert.equal((await ok('GET', '/linkedin/conexion')).conectada, false);
  it.renovarFalla = false;
  assert.match((await conectar()).fin, /inbound=ok/);
  await ok('DELETE', '/linkedin/conexion');
  assert.equal(sql('SELECT * FROM inbound_conexion').length, 0);
  for (let i = 0; i < 50 && !it.revocados.includes(it.renovar); i++) await new Promise((x) => setTimeout(x, 100));
  assert.ok(it.revocados.includes(it.renovar), 'le avisa a Inbound Tools');
});

test('el Hub solo conoce herramientas de lectura', () => {
  const src = readFileSync(new URL('../src/worker/inbound.ts', import.meta.url), 'utf8');
  const lista = [.../LECTURAS = \[([^\]]+)\]/.exec(src)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.ok(lista.length && lista.every((h) => /^(get|list)_/.test(h)));
  assert.ok(!lista.includes('get_contact_profile'), 'leer un perfil lo vincula con su empresa allá');
  assert.equal(src.match(/'tools\/call'/g).length, 1, 'una sola puerta');
});

test('el permiso: sin contestar de entrada, cada una el suyo, y quién ve qué', async () => {
  const [ana, beto, mk] = await Promise.all([usuario('ana-lk'), usuario('beto-lk', { profile: 'logistica' }), usuario('mk-lk', { profile: 'marketing' })]);
  assert.deepEqual(await ok('GET', '/linkedin/permiso', undefined, como(ana)), { permite: null, desde: null });
  const deAna = async () => (await ok('GET', '/linkedin/permisos')).personas.find((p) => p.id === ana.id);
  assert.equal((await deAna()).permite, null);
  assert.equal((await call('PUT', '/linkedin/permiso', { permite: 'si' }, como(ana))).status, 400);
  await ok('PUT', '/linkedin/permiso', { permite: true, user_id: beto.id }, como(ana));
  assert.equal((await deAna()).permite, true);
  await ok('PUT', '/linkedin/permiso', { permite: false }, como(ana));
  assert.equal((await deAna()).permite, false);
  for (const u of [beto, mk]) assert.equal((await call('GET', '/linkedin/permiso', undefined, como(u))).status, 403);
  for (const [m, r] of [['GET', '/linkedin/permisos'], ['GET', '/linkedin/conexion'], ['POST', '/linkedin/conexion'], ['DELETE', '/linkedin/conexion'], ['POST', '/linkedin/conexion/probar']]) {
    assert.equal((await call(m, r, m === 'POST' ? {} : undefined, como(ana))).status, 403, `${m} ${r}`);
  }
});

test('desde Claude: el permiso propio y, para administradores, el estado; conectar no', async () => {
  const ana = await usuario('ana-mcp-lk');
  const { token } = await ok('POST', '/tokens', { name: `lk ${RUN}`, source: 'mcp' }, como(ana)).catch(() => ({}));
  const admin = (await ok('POST', '/tokens', { name: `lk admin ${RUN}`, source: 'mcp' })).token;
  const rpc = async (tk, method, params) => (await (await fetch(`${CRM}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tk}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const usar = async (tk, name, args = {}) => JSON.parse((await rpc(tk, 'tools/call', { name, arguments: args })).content[0].text);
  await usar(admin, 'linkedin_permiso', { permite: true });
  assert.equal((await usar(admin, 'linkedin_permiso')).permite, true);
  const e = await usar(admin, 'linkedin_estado');
  assert.equal(e.conexion.conectada, false);
  assert.ok(e.personas.some((p) => p.id === ana.id));
  assert.equal((await call('POST', '/linkedin/conexion', {}, { authorization: `Bearer ${admin}` })).status, 403);
  if (token) assert.ok(!(await rpc(token, 'tools/list')).tools.some((t) => t.name === 'linkedin_estado'));
});

test('la actividad: solo de quien lo permite, vincula por nombre o a mano, no repite y se borra al dejar de permitir', async () => {
  const [ana, eva, noe] = await Promise.all([usuario('Ana Actividad'.replace(' ', '-act-')), usuario('eva-act'), usuario('noe-act')]);
  sql('UPDATE users SET linkedin_permiso = NULL'); sql('DELETE FROM inbound_personas'); sql('DELETE FROM linkedin_dias');
  it.equipo = [{ userId: 'ib-ana', name: ana.name.toUpperCase() }, { userId: 'ib-eva', name: 'Otro Nombre' }, { userId: 'ib-noe', name: noe.name }];
  assert.equal((await call('POST', '/linkedin/actualizar', {})).status, 409, 'sin conectar');
  assert.match((await conectar()).fin, /inbound=ok/);
  for (const u of [ana, eva]) await ok('PUT', '/linkedin/permiso', { permite: true }, como(u));
  it.llamadas.length = 0;

  const leer = async () => { let r; for (let i = 0; i < 6; i++) { r = await ok('POST', '/linkedin/actualizar', {}); if (!r.quedan) return r; } assert.fail('no termina'); };
  await leer();
  const pedidas = it.llamadas.filter((l) => l.name === 'get_team_activity_by_user').map((l) => l.arguments);
  assert.ok(it.llamadas.every((l) => ['get_logged_in_user', 'get_team_activity_by_user'].includes(l.name)));
  assert.deepEqual([...new Set(pedidas.map((a) => a.userId).filter(Boolean))], ['ib-ana'], 'de a una persona, y solo de quien lo permite y está vinculada');
  assert.equal(new Set(pedidas.filter((a) => a.userId).map((a) => a.startDate)).size, 30);
  assert.ok(pedidas.every((a) => a.startDate === a.endDate && a.utcOffset === '-03:00' && a.organizationId === 'org-1'));

  const de = async (u, h) => (await ok('GET', '/linkedin/actividad', undefined, h)).filas.find((f) => f.id === u.id);
  assert.deepEqual((await de(ana)).numeros, { invitaciones: 600, aceptadas: 150, contactadas: 300, respuestas: 120, comentarios: 30, reacciones: 60, visitas: 90 });
  assert.deepEqual([(await de(eva)).numeros, (await de(eva)).vinculada, (await de(noe)).permite], [null, false, null]);
  assert.deepEqual((await ok('GET', '/linkedin/actividad', undefined, como(ana))).filas.map((f) => f.id), [ana.id], 'cada una, lo suyo');

  // A mano, y los que ya se leyeron no se piden de nuevo.
  assert.equal((await call('PUT', '/linkedin/personas/ib-eva', { user_id: eva.id }, como(ana))).status, 403);
  assert.equal((await call('PUT', '/linkedin/personas/ib-eva', { user_id: ana.id })).status, 409);
  await ok('PUT', '/linkedin/personas/ib-eva', { user_id: eva.id });
  it.llamadas.length = 0;
  await leer();
  assert.deepEqual([...new Set(it.llamadas.map((l) => l.arguments.userId).filter(Boolean))], ['ib-eva']);
  it.llamadas.length = 0;
  assert.deepEqual(await ok('POST', '/linkedin/actualizar', {}), { leidos: 0, quedan: 0, conectada: true });
  assert.equal(it.llamadas.length, 0, 'al día: no llama a nadie');

  // Un día leído antes de que se completara se lee otra vez.
  const dia = new Date(Date.now() - 3 * 3600_000 - 3 * 86_400_000).toISOString().slice(0, 10);
  sql(`UPDATE linkedin_dias SET leido_at = '${dia}T15:00:00Z' WHERE user_id = ${ana.id} AND dia = '${dia}'`);
  assert.equal((await ok('POST', '/linkedin/actualizar', {})).leidos, 1);

  await ok('PUT', '/linkedin/permiso', { permite: false }, como(ana));
  assert.equal(sql(`SELECT * FROM linkedin_dias WHERE user_id = ${ana.id}`).length, 0);
  assert.equal((await de(ana)).numeros, null);
});
