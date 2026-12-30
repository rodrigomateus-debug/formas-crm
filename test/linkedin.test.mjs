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
const claude = { pedidos: [], responder: null };
let anthropic;
const it = { cae: false, accede: [], chats: [], mensajes: {}, equipo: [], llamadas: [], registros: [], tokens: [], metodos: [], revocados: [], vale: null, renovar: null, n: 0, renovarFalla: false, herramientas: ['get_logged_in_user', 'get_team_activity_by_user', 'list_inbox_chats', 'get_chat_messages', 'send_message'] };
let server;
const contestar = ({ name, arguments: a }) => (name === 'get_logged_in_user' ? { id: 'yo', organizationId: 'org-1', accessibleUsers: it.accede.map((userId) => ({ userId })) }
  : name === 'list_inbox_chats' ? { items: /Z$/.test(a.dateFrom) ? it.chats : null, pagination: { page: 1, hasMore: false } }
  : name === 'get_chat_messages' ? it.mensajes[a.chatId]
  : { success: true, data: it.equipo.filter((p) => !a.userId || p.userId === a.userId).map((p) => ({ ...p, ...(a.startDate === a.endDate ? { messagesSent: 10, responses: 4 } : { messagesSent: 37, responses: 7 }), responseRate: 0, invitesSent: 20, connections: 5, acceptanceRate: 0, comments: 1, reactions: 2, profileVisits: 3 })) });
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
      if (it.cae && m.method === 'tools/call') return json(500, {});
      const result = m.method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify(contestar(m.params)) }] } : m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } } : { tools: it.herramientas.map((name) => ({ name })) };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(8788, r));
  anthropic = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const datos = JSON.parse(b).messages[0].content; claude.pedidos.push(datos);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(claude.responder(datos)) }] }));
  });
  await new Promise((r) => anthropic.listen(8797, r));
  await call('DELETE', '/linkedin/conexion');
});
after(async () => { await call('DELETE', '/linkedin/conexion'); await new Promise((r) => server.close(r)); await new Promise((r) => anthropic.close(r)); });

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
  sql('UPDATE users SET linkedin_permiso = NULL'); sql('DELETE FROM inbound_personas'); sql('DELETE FROM linkedin_dias'); sql('DELETE FROM linkedin_periodos');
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
  // Contactadas y respuestas: las del período entero (37 y 7), no la suma de los días (300 y 120). Se piden una vez.
  const entero = { invitaciones: 600, aceptadas: 150, contactadas: 37, respuestas: 7, comentarios: 30, reacciones: 60, visitas: 90 };
  it.llamadas.length = 0;
  assert.deepEqual((await de(ana)).numeros, entero);
  const hace = (d) => new Date(Date.now() - 3 * 3600_000 - d * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(it.llamadas.filter((l) => l.name === 'get_team_activity_by_user').map((l) => l.arguments), [{ organizationId: 'org-1', startDate: hace(30), endDate: hace(1), utcOffset: '-03:00', userId: 'ib-ana' }]);
  it.llamadas.length = 0;
  assert.deepEqual((await de(ana)).numeros, entero);
  assert.equal(it.llamadas.length, 0, 'ya leído hoy: sale de la base');
  const en = async (desde, hasta) => (await ok('GET', `/linkedin/actividad?desde=${desde}&hasta=${hasta}`, undefined, como(ana))).filas[0].numeros;
  // Más atrás de lo permitido no se pide; un solo día no necesita pedirse.
  await en(hace(300), hace(0));
  assert.deepEqual([(await en(hace(4), hace(4))).contactadas, it.llamadas.length], [10, 0]);
  // Leído antes de que se completara el período: se pide otra vez. Si Inbound Tools no contesta, va vacío y lo demás se ve igual.
  await en(hace(9), hace(5));
  sql(`UPDATE linkedin_periodos SET leido_at = '${hace(4)}T15:00:00Z' WHERE user_id = ${ana.id} AND hasta = '${hace(5)}'`);
  it.cae = true;
  assert.deepEqual(await en(hace(9), hace(5)), { invitaciones: 100, aceptadas: 25, contactadas: null, respuestas: null, comentarios: 5, reacciones: 10, visitas: 15 });
  it.cae = false;
  assert.equal((await en(hace(9), hace(5))).contactadas, 37);
  sql(`UPDATE linkedin_periodos SET leido_at = '${hace(3)}T15:00:00Z' WHERE user_id = ${ana.id} AND hasta = '${hace(5)}'`);
  it.llamadas.length = 0;
  await en(hace(9), hace(5));
  assert.equal(it.llamadas.length, 0, 'leído con el período ya completo: vale para siempre');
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
  assert.deepEqual(await ok('POST', '/linkedin/actualizar', {}), { leidos: 0, quedan: 0, conectada: true, resumidas: 0, resumenes_quedan: 0 });
  assert.equal(it.llamadas.length, 0, 'al día: no llama a nadie');

  // Un día leído antes de que se completara se lee otra vez.
  const dia = new Date(Date.now() - 3 * 3600_000 - 3 * 86_400_000).toISOString().slice(0, 10);
  sql(`UPDATE linkedin_dias SET leido_at = '${dia}T15:00:00Z' WHERE user_id = ${ana.id} AND dia = '${dia}'`);
  assert.equal((await ok('POST', '/linkedin/actualizar', {})).leidos, 1);

  await ok('PUT', '/linkedin/permiso', { permite: false }, como(ana));
  for (const t of ['linkedin_dias', 'linkedin_periodos']) assert.equal(sql(`SELECT * FROM ${t} WHERE user_id = ${ana.id}`).length, 0);
  assert.equal((await de(ana)).numeros, null);
});

test('el resumen del día: solo de contactos, solo si hubo algo, sin guardar mensajes, y la sugerencia la confirma una persona', async () => {
  const bea = await usuario('bea-chat');
  sql('UPDATE users SET linkedin_permiso = NULL'); for (const t of ['inbound_personas', 'linkedin_dias', 'linkedin_periodos', 'linkedin_chats', 'linkedin_resumenes', 'linkedin_bandejas']) sql(`DELETE FROM ${t}`);
  assert.match((await conectar()).fin, /inbound=ok/);
  const contacto = async (n, props = {}) => (await ok('POST', '/records/contact', { props: { firstname: n, lastname: RUN, owner_id: bea.id, origen_del_contacto: 'Ejecutiva de cuentas', ...props } }));
  const empresa = await ok('POST', '/records/company', { props: { name: `Empresa ${RUN}`, owner_id: bea.id } });
  const laura = await contacto('Laura', { linkedin_url: `https://www.linkedin.com/in/laura-${RUN}/` });
  await ok('POST', '/associations', { from_id: laura.id, to_id: empresa.id });
  const saludo = await contacto('Saludo', { linkedin_url: `https://linkedin.com/in/saludo-${RUN}` });
  const hugo = await contacto('Hugo');
  const base = Date.now() % 1e9;
  const chat = (i, nombre, slug, extra = {}) => ({ id: base + i, isGroup: false, recipientName: nombre, recipientHeadline: 'Compras', recipientProfileUrl: `https://www.linkedin.com/in/${slug}-${RUN}`, lastMessage: 'SECRETO', lastMessageSentByUs: false, ...extra });
  it.chats = [chat(1, `Laura ${RUN}`, 'laura'), chat(2, `Saludo ${RUN}`, 'saludo', { lastMessageSentByUs: true }), chat(3, `hugo ${RUN}`, 'hugo'), chat(4, `Nadie ${RUN}`, 'nadie'), chat(5, 'Grupo', 'x', { isGroup: true })];
  const ayer = Date.now() - 3 * 3600_000 - 86_400_000, dia = new Date(ayer).toISOString().slice(0, 10);
  const m = (hora, sentByUs, text, d = dia) => ({ id: 'x', seen: 0, isSender: sentByUs ? 1 : 0, timestamp: new Date(`${d}T${hora}:00-03:00`).toISOString(), attachments: [], author: null, text });
  it.mensajes = {
    [base + 1]: { success: true, data: [m('11:00', false, 'Necesito 80 copas'), m('10:00', true, 'Hola SECRETO'), m('09:00', true, 'VIEJO', '2026-01-02')], cursor: 'c', hasNextPage: false },
    [base + 2]: { success: true, data: [m('10:00', true, 'Gracias por conectar')], cursor: null, hasNextPage: false },
    [base + 3]: { success: true, data: [{ raro: 'CONTENIDO', otro: 1 }] },
  };
  claude.responder = (d) => (d.includes('80 copas') ? { hubo_novedad: true, resumen: 'Pidió 80 copas.', proximo_paso: 'Mandar opciones.' } : { hubo_novedad: false, resumen: '', proximo_paso: '' });
  it.equipo = [{ userId: 'ib-bea', name: bea.name }];
  await ok('PUT', '/linkedin/permiso', { permite: true }, como(bea));

  // Sin el permiso de Inbound Tools no se lee ninguna bandeja.
  it.accede = ['yo']; it.llamadas.length = 0;
  const leer = async () => { for (let i = 0; i < 8; i++) { const r = await ok('POST', '/linkedin/actualizar', {}); if (!r.quedan && !r.resumenes_quedan) return; } assert.fail('no termina'); };
  await leer();
  assert.equal(it.llamadas.filter((l) => l.name === 'list_inbox_chats').length, 0);
  const fila = async () => (await ok('GET', '/linkedin/actividad', undefined, como(bea))).filas[0];
  assert.equal((await fila()).conversaciones, false);

  sql('DELETE FROM linkedin_bandejas'); it.accede = ['ib-bea']; it.llamadas.length = 0;
  await leer();
  assert.equal((await fila()).conversaciones, true);
  assert.deepEqual(it.llamadas.filter((l) => l.name === 'get_chat_messages').map((l) => l.arguments.chatId).sort(), [base + 1, base + 2], 'de quien no es contacto no se leen los mensajes');
  assert.ok(it.llamadas.filter((l) => l.name === 'list_inbox_chats').every((l) => l.arguments.senderUserId === 'ib-bea'));
  assert.match(claude.pedidos.find((d) => d.includes('80 copas')), /Antes:\n.*VIEJO[\s\S]*Mensajes del día:\n10:00 bea-chat.*\n11:00 Laura/);

  const linea = async (tipo, id, q = '') => ok('GET', `/records/${tipo}/${id}/timeline${q}`, undefined, como(bea));
  for (const [t, id] of [['contact', laura.id], ['company', empresa.id]]) {
    const tl = await linea(t, id, '?types=linkedin');
    assert.equal(tl.activities.length, 1, t);
    assert.equal(tl.activities[0].body, 'Pidió 80 copas.\nPróximo paso: Mandar opciones.');
    assert.equal(tl.activities[0].meta.link, `https://www.linkedin.com/in/laura-${RUN}`);
    assert.equal(tl.counts.linkedin, 1);
    assert.equal(tl.counts.note, undefined);
    assert.equal((await linea(t, id, '?types=note')).activities.length, 0);
  }
  assert.equal((await linea('contact', saludo.id)).counts.linkedin, undefined, 'solo un saludo: nada');
  assert.ok(!JSON.stringify([sql('SELECT * FROM linkedin_chats'), sql('SELECT * FROM linkedin_resumenes')]).match(/SECRETO|copas/));
  assert.deepEqual((await ok('GET', `/linkedin/contacto/${laura.id}`, undefined, como(bea))).conversaciones.map((c) => [c.comercial, c.respondio, c.ultimo_nuestro]), [[bea.name, true, false]]);

  // La sugerencia: solo la suya, y al confirmarla queda el perfil y se intenta el resumen. Un formato desconocido no filtra contenido.
  const s = await ok('GET', '/linkedin/sugeridas', undefined, como(bea));
  assert.equal(s.sin_contacto, 2);
  assert.deepEqual(s.sugeridas.map((x) => [x.chat_id, x.contact_id]), [[base + 3, hugo.id]]);
  const otra = await usuario('otra-chat');
  assert.equal((await call('PUT', `/linkedin/sugeridas/${base + 3}`, { contact_id: hugo.id }, como(otra))).status, 404);
  assert.equal((await call('PUT', `/linkedin/sugeridas/${base + 3}`, { contact_id: laura.id }, como(bea))).status, 409, 'tiene otro perfil');
  await ok('PUT', `/linkedin/sugeridas/${base + 3}`, { contact_id: hugo.id }, como(bea));
  assert.equal((await ok('GET', `/records/contact/${hugo.id}`)).record.props.linkedin_url, `https://www.linkedin.com/in/hugo-${RUN}`);
  await leer();
  const err = sql(`SELECT estado, intentos, detalle FROM linkedin_resumenes WHERE chat_id = ${base + 3}`)[0];
  assert.deepEqual([err.estado, err.intentos], ['error', 3]);
  assert.match(err.detalle, /Campos: raro, otro/); assert.doesNotMatch(err.detalle, /CONTENIDO/);

  await ok('PUT', '/linkedin/permiso', { permite: false }, como(bea));
  assert.equal(sql(`SELECT * FROM linkedin_chats WHERE user_id = ${bea.id}`).length, 0);
  assert.equal((await linea('contact', laura.id)).counts.linkedin, 1, 'lo escrito queda');
});
