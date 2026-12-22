// Avisos por mail contra un Google simulado (mismas variables que la prueba de Gmail: GOOGLE_SA_JSON de prueba,
// GOOGLE_TOKEN_URL y GMAIL_API_URL apuntando a localhost:8799; las genera `node test/gmail-dev-vars.mjs`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const me = 'rodrigo.mateus@formaspublicitarias.com';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const sent = [];   // { auth, raw }
let server;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/token') {
      const jwt = new URLSearchParams(body).get('assertion').split('.')[1];
      const claims = JSON.parse(Buffer.from(jwt, 'base64url').toString());
      return send({ access_token: `tok:${claims.sub}:${claims.scope}`, expires_in: 3600 });
    }
    if (req.url === '/gmail/v1/users/me/messages/send') {
      sent.push({ auth: req.headers.authorization, raw: Buffer.from(JSON.parse(body).raw, 'base64url').toString() });
      return send({ id: `s${sent.length}` });
    }
    if (req.url.startsWith('/gmail/v1/users/me/messages')) return send({ messages: [] });
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(8799, r));
});
after(() => server.close());

// El texto de un mail: las partes en base64, decodificadas.
const decode = (raw) => raw.split(/--fcrm\w+/).map((part) => {
  const [head, ...rest] = part.split('\r\n\r\n');
  return /base64/.test(head) ? Buffer.from(rest.join('').replace(/\s+/g, ''), 'base64').toString() : '';
}).join('\n');

test('avisos por mail: asignaciones de otra persona y resumen de tareas del día', async (t) => {
  const tok = (await call('POST', '/tokens', { name: `Avisos ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  const estado = (await call('GET', '/hooks/avisos', undefined, H)).data;
  if (!estado.has_credentials) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const otra = (await call('POST', '/users', { email: `vende.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member' })).data;
  // «Avisos por mail» arranca apagado: solo les llega a los que lo tienen prendido (Configuración → Usuarios).
  const sinAvisos = (await call('POST', '/users', { email: `sin.avisos.${RUN}@formas.ar`, name: `Sergio ${RUN}`, role: 'member' })).data;
  assert.equal(sinAvisos.avisos_mail, 0, 'arranca apagado');
  const yo = (await call('GET', '/meta')).data.me;
  for (const u of [yo, otra]) assert.equal((await call('PATCH', `/users/${u.id}`, { avisos_mail: true })).status, 200);
  assert.equal((await call('GET', '/users')).data.find((u) => u.id === otra.id).avisos_mail, 1);
  await call('PUT', '/hooks/avisos', { enabled: true, hora: 8 }, H);
  assert.equal((await call('GET', '/hooks/avisos', undefined, H)).data.config.users, undefined, 'ya no hay lista de mails');
  await call('POST', '/hooks/avisos/enviar', undefined, H);   // vacía lo que haya quedado de otras pruebas
  sent.length = 0;

  // Rodrigo (el usuario de desarrollo) le asigna una empresa y una tarea a Vera; una tarea propia no avisa. A Sergio
  // también le asigna una, pero no le llega (no tiene los avisos prendidos).
  const emp = (await call('POST', '/records/company', { props: { name: `Asignada ${RUN}`, owner_id: otra.id } })).data;
  await call('POST', '/records/company', { props: { name: `Para Sergio ${RUN}`, owner_id: sinAvisos.id } });
  await call('POST', '/activities', { type: 'task', subject: `Llamar ${RUN}`, owner_id: otra.id, due_at: new Date().toISOString(), links: [emp.id] });
  // Vencida a las 23:59 de ayer (hora de Buenos Aires): la vencida más reciente, sale primera en el resumen.
  const inicioHoy = Date.parse(`${new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)}T03:00:00Z`);
  await call('POST', '/activities', { type: 'task', subject: `Mía ${RUN}`, due_at: new Date(inicioHoy - 60_000).toISOString() });
  const r1 = (await call('POST', '/hooks/avisos/enviar', undefined, H)).data;
  assert.equal(r1.asignaciones, 1, JSON.stringify(r1));
  const asign = sent.find((m) => m.raw.includes(`<${otra.email}>`));
  assert.ok(asign, 'el mail de asignación le llega a Vera');
  assert.ok(asign.auth.includes(`tok:${otra.email}:https://www.googleapis.com/auth/gmail.send`), 'sale de su casilla, con permiso de envío');
  assert.ok(!sent.some((m) => m.raw.includes(`<${sinAvisos.email}>`)), 'a quien no tiene los avisos prendidos no le llega');
  const txt = decode(asign.raw);
  assert.match(txt, new RegExp(`Asignada ${RUN}`));
  assert.match(txt, new RegExp(`Llamar ${RUN}`));
  assert.match(txt, /\/companies\/\d+/);
  // Ya salió: la corrida siguiente no lo repite.
  assert.equal((await call('POST', '/hooks/avisos/enviar', undefined, H)).data.asignaciones, 0);

  // Una mención en la conversación de un pedido: le llega a Vera con lo que le escribieron y el link a la conversación.
  // Si el mensaje se borra antes de que salga, no se avisa.
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Mención ${RUN}` } })).data;
  await call('POST', `/records/order/${ped.id}/conversacion`, { body: `@[${otra.name}](${otra.id}) ¿mañana sale el pedido ${RUN}?` });
  const borrar = (await call('POST', `/records/order/${ped.id}/conversacion`, { body: `@[${otra.name}](${otra.id}) me equivoqué` })).data;
  await call('DELETE', `/mensajes/${borrar.id}`);
  sent.length = 0;
  assert.equal((await call('POST', '/hooks/avisos/enviar', undefined, H)).data.asignaciones, 1);
  const mencion = decode(sent.find((m) => m.raw.includes(`<${otra.email}>`)).raw);
  assert.match(mencion, new RegExp(`: «@Vera ${RUN} ¿mañana sale el pedido ${RUN}\\?»`));
  assert.match(mencion, new RegExp(`/orders/${ped.id}\\?conversacion=1`));
  assert.doesNotMatch(mencion, /me equivoqué/);

  // Resumen del día (forzado): Vera tiene una para hoy y Rodrigo una vencida.
  sent.length = 0;
  const r2 = (await call('POST', '/hooks/avisos/enviar?resumen=1', undefined, H)).data;
  assert.ok(r2.resumenes >= 2, JSON.stringify(r2));
  const deVera = decode(sent.find((m) => m.raw.includes(`<${otra.email}>`)).raw);
  assert.match(deVera, /Para hoy/);
  assert.match(deVera, new RegExp(`Llamar ${RUN}`));
  const deRodrigo = decode(sent.find((m) => m.raw.includes(`<${me}>`)).raw);
  assert.match(deRodrigo, /Vencidas/);
  assert.match(deRodrigo, new RegExp(`Mía ${RUN}`));
  assert.ok(!sent.some((m) => m.raw.includes(`<${sinAvisos.email}>`)), 'sin resumen para quien no los tiene prendidos');
  // Apagado otra vez: no le llega más nada.
  await call('PATCH', `/users/${otra.id}`, { avisos_mail: false });
  sent.length = 0;
  await call('POST', '/hooks/avisos/enviar?resumen=1', undefined, H);
  assert.ok(!sent.some((m) => m.raw.includes(`<${otra.email}>`)), 'apagado, no le llega el resumen');
  await call('PATCH', `/users/${yo.id}`, { avisos_mail: false });
});

// Avisos de entregas al comercial (15/12/2026): el cambio de la fecha real de entrega y la entrega en partes salen por
// mail aunque la persona no tenga «Avisos por mail», en un mail propio que dice de qué día a qué día pasó y qué falta.
test('avisos de entregas: mail claro a todos, aunque no tengan «Avisos por mail»', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
  const tok = (await call('POST', '/tokens', { name: `Avisos entregas ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  if (!(await call('GET', '/hooks/avisos', undefined, H)).data.has_credentials) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const vende = (await call('POST', '/users', { email: `vende.ent.${RUN}@formas.ar`, name: `Valen ${RUN}`, role: 'member' })).data;
  assert.equal(vende.avisos_mail, 0, 'sin «Avisos por mail»');
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Entrega ${RUN}`, owner_id: vende.id } })).data;
  await call('POST', '/hooks/avisos/enviar', undefined, H);   // vacía lo que haya quedado de otras pruebas
  sent.length = 0;
  // Una asignación (no es de entregas): a quien no tiene «Avisos por mail» no le llega.
  await call('POST', '/activities', { type: 'task', subject: `Tarea ${RUN}`, owner_id: vende.id, due_at: new Date().toISOString() });
  const fecha = JSON.stringify({ antes: '2026-12-16', despues: '2026-12-18', por: 'en el Cronograma', pactada: '2026-12-15', npdv: '98765', cliente: `Cliente ${RUN}` });
  const division = JSON.stringify({ tipo: 'dividida', motivo: 'Faltan tazas', partes: [{ nombre: 'la entrega 1 de 2', items: '30 Gorra', fecha: '2026-12-18' }, { nombre: 'la entrega 2 de 2', items: '20 Taza', fecha: '2026-12-22' }] });
  sql(`INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES
    (${vende.id}, 'entrega_fecha', ${ped.id}, 1, 'La entrega pasó del miércoles 16/12 al viernes 18/12', '${fecha}'),
    (${vende.id}, 'entrega_parte', ${ped.id}, 1, 'Se divide en dos entregas', '${division}')`);
  const r = (await call('POST', '/hooks/avisos/enviar', undefined, H)).data;
  assert.ok(r.asignaciones >= 1, JSON.stringify(r));
  const mios = sent.filter((m) => m.raw.includes(`<${vende.email}>`));
  assert.equal(mios.length, 1, 'un solo mail, solo con los cambios de entrega (la tarea no sale)');
  const txt = decode(mios[0].raw);
  assert.match(txt, /LA ENTREGA PASÓ DEL MIÉRCOLES 16\/12 AL VIERNES 18\/12/);
  assert.match(txt, /Antes: miércoles 16\/12/);
  assert.match(txt, /Ahora: viernes 18\/12/);
  assert.match(txt, /Lo cambió: Rodrigo Mateus, en el Cronograma/);
  assert.match(txt, /Fecha pactada con el cliente: martes 15\/12/);
  assert.match(txt, /viernes 18\/12: 30 Gorra/);
  assert.match(txt, /martes 22\/12 \(el resto\): 20 Taza/);
  assert.match(txt, /Motivo: Faltan tazas/);
  assert.match(txt, new RegExp(`/orders/${ped.id}`));
  assert.doesNotMatch(txt, new RegExp(`Tarea ${RUN}`));
  // Un solo cambio de fecha: el asunto ya dice de qué día a qué día.
  sent.length = 0;
  sql(`INSERT INTO avisos (user_id, kind, record_id, by_user, detalle, datos) VALUES (${vende.id}, 'entrega_fecha', ${ped.id}, 1, 'x', '${fecha}')`);
  await call('POST', '/hooks/avisos/enviar', undefined, H);
  const raw = sent.find((m) => m.raw.includes(`<${vende.email}>`)).raw;
  const asunto = Buffer.from(raw.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString();
  assert.equal(asunto, `Cambió la fecha de entrega de PDV Entrega ${RUN}: del mié 16/12 al vie 18/12`);
});
