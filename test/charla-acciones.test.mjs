// Charla semanal: lo que se puede hacer con cada tema sin esperar a hablarlo (src/worker/charlaTemas.ts, docs/CHARLAS.md): sacar y
// agregar temas (y que sigan así al volver a armar la agenda), el mail que escribe Claude desde la casilla de la persona y lo que le
// pasó a su Claude. Claude simulado en el 8797 y Gmail en el 8799. Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const enDias = (n) => new Date(Date.now() - 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const mails = [], pedidos = [];
let claude, gmail;
before(async () => {
  const leer = async (req) => { let b = ''; for await (const ch of req) b += ch; return b; };
  claude = http.createServer(async (req, res) => {
    const p = JSON.parse((await leer(req)) || '{}');
    pedidos.push(p.messages?.[0]?.content ?? '');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ asunto: 'Tu cotización', texto: 'Hola, ¿qué falta para confirmar?' }) }] }));
  });
  gmail = http.createServer(async (req, res) => {
    const b = await leer(req);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') return res.end(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
    if (req.url === '/gmail/v1/users/me/messages/send') mails.push(Buffer.from(JSON.parse(b).raw, 'base64url').toString());
    res.end(JSON.stringify({ id: 'm1' }));
  });
  await Promise.all([new Promise((r) => claude.listen(8797, r)), new Promise((r) => gmail.listen(8799, r))]);
});
after(() => { claude?.close(); gmail?.close(); });

test('temas: sacar, agregar, escribirle al cliente y pasárselo a su Claude', async () => {
  const usuario = (n) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial' });
  const vera = await usuario('vera-temas'), otra = await usuario('otra-temas');
  const yo = { 'x-dev-user': vera.email }, ella = { 'x-dev-user': otra.email };
  const etapa = (await ok('GET', '/meta')).pipelines.find((p) => p.id === 'default').stages.find((s) => s.label === 'Envío de cotización').id;
  const crear = async (tipo, props, dueña = vera) => (await ok('POST', `/records/${tipo}`, { props: { owner_id: dueña.id, ...props } })).id;
  const deal = (n, dias, d) => crear('deal', { dealname: `${n} ${RUN}`, pipeline: 'default', dealstage: etapa, amount: 500000, closedate: enDias(dias) }, d);
  const a = await deal('Cierre uno', 5), b = await deal('Cierre dos', 8), lejos = await deal('Para más adelante', 200), ajeno = await deal('Ajeno', 5, otra);
  const k = await crear('contact', { firstname: 'Juana', lastname: RUN, email: `juana.${RUN}@ejemplo.com`, origen_del_contacto: 'Contacto por Whatsapp' });
  await ok('POST', '/associations', { from_id: a, to_id: k });
  const c = await ok('GET', '/charlas/mia', undefined, yo);
  const ids = (x) => x.agenda.filter((t) => t.record_id).map((t) => t.record_id);
  assert.deepEqual(ids(c).sort(), [a, b].sort());
  assert.deepEqual(c.acciones, { claude: false, delegados: {}, escritos: {} });

  // Sacar uno: no vuelve al actualizar, y se puede volver a poner.
  const tema = (body, h = yo) => call('POST', `/charlas/${c.id}/temas`, body, h);
  assert.equal((await tema({ accion: 'sacar', record_id: b }, ella)).status, 403);
  const sin = (await tema({ accion: 'sacar', record_id: b })).data;
  assert.deepEqual(ids(sin), [a]);
  assert.deepEqual(sin.sacados.map((x) => x.id), [b]);
  assert.deepEqual(sin.agenda.map((t) => t.n), sin.agenda.map((_, i) => i + 1), 'los números quedan corridos');
  await ok('POST', `/charlas/${c.id}/agenda`, undefined, yo);
  assert.deepEqual(ids(await ok('GET', '/charlas/mia', undefined, yo)), [a], 'actualizar respeta lo que sacó');
  assert.equal((await tema({ accion: 'sacar', record_id: 999999999 })).status, 404);
  assert.deepEqual(ids((await tema({ accion: 'volver' })).data).sort(), [a, b].sort());

  // Agregar: con sus palabras, y un negocio suyo. Uno ajeno, uno repetido o vacío, no.
  assert.equal((await tema({ accion: 'agregar', texto: ' ' })).status, 400);
  assert.equal((await tema({ accion: 'agregar', record_id: a, tipo: 'negocio' })).status, 409);
  assert.ok([403, 404].includes((await tema({ accion: 'agregar', record_id: ajeno, tipo: 'negocio' })).status), 'un negocio que no ve');
  await tema({ accion: 'agregar', texto: 'Me piden un descuento' });
  const con = (await tema({ accion: 'agregar', record_id: lejos, tipo: 'negocio', texto: 'quieren adelantarlo' })).data;
  const propios = con.agenda.filter((t) => t.seccion === 'propio');
  assert.deepEqual(propios.map((t) => t.record_id), [null, lejos]);
  assert.equal(propios[1].detalle, 'quieren adelantarlo');
  assert.deepEqual(con.agenda.slice(-2).map((t) => t.seccion), ['oportunidades', 'ayuda'], 'las preguntas del final siguen al final');
  assert.deepEqual((await ok('POST', `/charlas/${c.id}/agenda`, undefined, yo)).agenda.filter((t) => t.seccion === 'propio').length, 2, 'actualizar no los pierde');
  const menos = (await tema({ accion: 'sacar', clave: propios[0].clave })).data;
  assert.deepEqual(menos.agenda.filter((t) => t.seccion === 'propio').map((t) => t.record_id), [lejos]);

  // El mail: lo escribe Claude con los contactos del negocio y sale de su casilla. Otra persona (ni un administrador), no.
  const mail = (ruta, body, h = yo) => call('POST', `/charlas/${c.id}/mail${ruta}`, body, h);
  assert.equal((await mail('/borrador', { record_id: a }, {})).status, 403);
  assert.equal((await mail('', { record_id: a, email: 'x@ejemplo.com', asunto: 'a', texto: 'b' }, {})).status, 403);
  assert.equal((await mail('/borrador', { record_id: ajeno })).status, 404, 'solo lo de su charla');
  const bor = (await mail('/borrador', { record_id: a })).data;
  assert.deepEqual([bor.para.id, bor.asunto], [k, 'Tu cotización']);
  assert.match(pedidos.at(-1), /no lo menciones/);
  const nadie = (await mail('/borrador', { record_id: b })).data;
  assert.deepEqual([nadie.contactos, nadie.para], [[], null], 'sin contacto con mail, lo dice');
  assert.equal(mails.length, 0, 'el borrador no manda nada');
  assert.equal((await mail('', { record_id: a, email: 'mal', asunto: 'a', texto: 'b' })).status, 400);
  assert.equal((await mail('', { record_id: a, email: bor.para.email, asunto: bor.asunto, texto: 'Hola Juana, corregido.' })).status, 200);
  assert.equal(mails.length, 1);
  assert.match(mails[0], new RegExp(`From: .*<${vera.email}>`));
  const des = await ok('GET', '/charlas/mia', undefined, yo);
  assert.deepEqual(Object.keys(des.acciones.escritos), [String(a)], 'queda a la vista que ya le escribió');

  // Lo que le pasó a su Claude se ve, y se puede deshacer. «Que lo haga Claude» aparece cuando su Claude pasó por Prioridades.
  // Sin una pasada de su Claude, no se le puede pasar (Prioridades por perfil, 22/12/2026).
  assert.equal((await call('POST', '/bandeja/delegar', { clave: `negocio:${b}` }, yo)).status, 409);
  const token = (await ok('POST', '/tokens', { name: `MCP ${RUN}`, source: 'mcp', user_id: vera.id })).token;
  const herramienta = async (name, args) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  await herramienta('bandeja', {});
  await ok('POST', '/bandeja/delegar', { clave: `negocio:${b}` }, yo);
  const d = await ok('GET', '/charlas/mia', undefined, yo);
  assert.equal(d.acciones.claude, true);
  assert.equal(d.acciones.delegados[b].hecho, false);
  await ok('POST', '/bandeja/deshacer', { clave: d.acciones.delegados[b].aviso }, yo);
  assert.deepEqual((await ok('GET', '/charlas/mia', undefined, yo)).acciones.delegados, {});
  // Un administrador que mira la charla no ve acciones: son de ella.
  assert.equal((await ok('GET', `/charlas/${c.id}`)).acciones, null);

  // Por el conector, lo mismo; sin `mandar`, solo el borrador.
  const m = await herramienta('charla_mail', { id: c.id, record_id: a });
  assert.equal(m.structuredContent.asunto, 'Tu cotización', JSON.stringify(m));
  assert.equal(mails.length, 1);
  assert.deepEqual((await herramienta('charla_temas', { id: c.id, accion: 'sacar', record_id: a })).structuredContent.sacados.map((x) => x.id), [a]);
});
