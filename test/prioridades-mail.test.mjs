// Prioridades: la tarea de escribirle a un cliente la deja escrita Claude y sale desde la casilla de quien la manda
// (src/worker/bandejaMail.ts). Claude y Gmail simulados (8797 y 8799, como test/charlas.test.mjs). Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const como = (u) => ({ 'x-dev-user': u.email });
const dias = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

const pedidosClaude = [];
const mails = [];
let claude, gmail;
before(async () => {
  claude = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const p = JSON.parse(body);
    pedidosClaude.push(p.messages[0].content);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ asunto: 'Cotización de las tazas', texto: 'Hola Laura, te paso la cotización de las tazas que hablamos. Cualquier cosa avisame.\n\nVera' }) }] }));
  });
  await new Promise((r) => claude.listen(8797, r));
  gmail = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') return res.end(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
    if (req.url === '/gmail/v1/users/me/messages/send') { mails.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return res.end(JSON.stringify({ id: `m${mails.length}` })); }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => gmail.listen(8799, r));
});
after(() => { claude?.close(); gmail?.close(); });

test('prioridades: Claude escribe el mail de la tarea, sale desde la casilla, queda en la ficha y la tarea se completa', async () => {
  const vera = (await call('POST', '/users', { email: `vera-mail.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const otra = (await call('POST', '/users', { email: `otra-mail.${RUN}@formas.ar`, name: `Otra ${RUN}`, role: 'member', profile: 'comercial' })).data;
  // Su Claude pasa por Prioridades (si no, «Que lo haga Claude» no se ofrece).
  { const tok = (await call('POST', '/tokens', { name: `MCP ${vera.name}`, source: 'mcp', user_id: vera.id })).data.token;
    await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'bandeja', arguments: {} } }) }); }
  const laura = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Laura', lastname: `Gómez ${RUN}`, email: `laura.${RUN}@ejemplo.com`, owner_id: vera.id } }, como(vera))).data;
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Mandarle la cotización de tazas ${RUN}`, owner_id: vera.id, due_at: dias(-1), links: [laura.id] }, como(vera))).data;
  const interna = (await call('POST', '/activities', { type: 'task', subject: `Revisar el boceto ${RUN}`, owner_id: vera.id, due_at: dias(-1), links: [laura.id] }, como(vera))).data;

  const b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const it = b.items.find((i) => i.clave === `tarea:${tarea.id}`);
  assert.equal(it.recomendada, 'mail');
  assert.equal(it.para.email, `laura.${RUN}@ejemplo.com`);
  assert.deepEqual(it.acciones.map((a) => a.clave), ['mail', 'hecho', 'posponer', 'abrir']);
  assert.equal(b.items.find((i) => i.clave === `tarea:${interna.id}`).recomendada, 'claude', 'una tarea interna no se manda por mail: la hace Claude');

  // El borrador: no manda nada.
  const br = await call('POST', '/bandeja/borrador', { clave: `tarea:${tarea.id}` }, como(vera));
  assert.equal(br.status, 200, JSON.stringify(br.data));
  assert.equal(br.data.asunto, 'Cotización de las tazas');
  assert.match(pedidosClaude.at(-1), new RegExp(`Mandarle la cotización de tazas ${RUN}`));
  assert.equal(mails.length, 0);
  assert.equal((await call('POST', '/bandeja/borrador', { clave: `tarea:${interna.id}` }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/borrador', { clave: `tarea:${tarea.id}` }, como(otra))).status, 403);

  // Mandar: sale desde la casilla de Vera a Laura (aunque pidan otro destinatario, no se puede), queda en la ficha y la tarea se completa.
  assert.equal((await call('POST', '/bandeja/mandar', { clave: `tarea:${tarea.id}`, asunto: '', texto: 'x' }, como(vera))).status, 400);
  const m = await call('POST', '/bandeja/mandar', { clave: `tarea:${tarea.id}`, asunto: 'Cotización de las tazas', texto: 'Hola Laura, va la cotización.\n\nVera', para: 'otro@ejemplo.com' }, como(vera));
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.equal(mails.length, 1);
  assert.match(mails[0], new RegExp(`From: .*<vera-mail\\.${RUN}@formas\\.ar>`));
  assert.match(mails[0], new RegExp(`To: <laura\\.${RUN}@ejemplo\\.com>`));
  assert.match(mails[0], /Message-ID: <prioridades\./);
  assert.equal((await call('GET', `/activities/${tarea.id}`, undefined, como(vera))).data.status, 'COMPLETED');
  const ficha = (await call('GET', `/records/contact/${laura.id}/timeline?types=email`, undefined, como(vera))).data;
  assert.ok((ficha.activities ?? []).some((a) => a.type === 'email' && a.subject === 'Cotización de las tazas' && a.direction === 'out'), 'el mail queda en la ficha');
});
