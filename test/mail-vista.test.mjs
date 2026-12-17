// El mail entero como en un cliente de correo (pedido del 17/12/2026, src/worker/mailVista.ts): nombres, HTML limpio
// (sin scripts ni píxeles de seguimiento, con la cita plegada), imágenes pegadas y adjuntos, con los mismos permisos que la
// línea de tiempo, en la pantalla y en el conector. Gmail simulado en el puerto 8799 (como gmail.test.mjs; `wrangler dev`
// con las variables de `node test/gmail-dev-vars.mjs`). Todo con datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const b64 = (s) => Buffer.from(s).toString('base64url');
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data, headers: res.headers };
}

const BUZON = 'buzon-demo@formas.ar';
const HTML = `<html><head><title>x</title><script>alert(1)</script><style>p{color:#333}</style></head><body>
<p onclick="robar()">Reserva <b>confirmada</b>, vence el 21-12.</p>
<a href="javascript:alert(1)">malo</a> <a href="https://proveedor-demo.com/reserva">ver reserva</a>
<img src="cid:logo123" alt="logo"><img src="https://t.sidekickopen.com/e1t/o/abc" width="1" height="1">
<form action="https://x"><input name="p"></form><iframe src="https://x"></iframe>
<div class="gmail_quote"><div class="gmail_attr">El mié escribió:</div><blockquote>Mensaje viejo</blockquote></div>
</body></html>`;
const MENSAJE = {
  id: `mv${RUN}`, threadId: `tv${RUN}`, internalDate: String(Date.now()),
  payload: {
    mimeType: 'multipart/mixed', partId: '',
    headers: [{ name: 'From', value: '"Ana Proveedora" <ana@proveedor-demo.com>' }, { name: 'To', value: `"Buzón Demo" <${BUZON}>, compras@cliente-demo.com` }, { name: 'Cc', value: 'Otra Persona <otra@cliente-demo.com>' }, { name: 'Subject', value: 'Reserva' }],
    parts: [
      { partId: '0', mimeType: 'multipart/related', parts: [
        { partId: '0.0', mimeType: 'multipart/alternative', parts: [
          { partId: '0.0.0', mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="UTF-8"' }], body: { data: b64('Reserva confirmada') } },
          { partId: '0.0.1', mimeType: 'text/html', headers: [{ name: 'Content-Type', value: 'text/html; charset="UTF-8"' }], body: { data: b64(HTML) } },
        ] },
        { partId: '0.1', mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo123>' }, { name: 'Content-Disposition', value: 'inline' }], body: { attachmentId: 'ATT-LOGO', size: 20 } },
      ] },
      { partId: '1', mimeType: 'application/pdf', filename: 'Presupuesto ñ.pdf', headers: [{ name: 'Content-Disposition', value: 'attachment; filename="Presupuesto ñ.pdf"' }], body: { attachmentId: 'ATT-PDF', size: 52000 } },
      { partId: '2', mimeType: 'text/html', filename: 'trampa.html', headers: [{ name: 'Content-Disposition', value: 'attachment' }], body: { attachmentId: 'ATT-HTML', size: 30 } },
    ],
  },
};
const ADJ = { 'ATT-LOGO': 'PNGDATA', 'ATT-PDF': '%PDF-1.4 demo', 'ATT-HTML': '<script>alert(1)</script>' };

let server;
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (b, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (url.pathname === '/token') return send({ access_token: 'fake', expires_in: 3600 });
    const adj = url.pathname.match(/messages\/[^/]+\/attachments\/([^/]+)$/);
    if (adj) return send({ data: b64(ADJ[decodeURIComponent(adj[1])] ?? ''), size: 10 });
    if (url.pathname.endsWith(`/messages/${MENSAJE.id}`)) return send(MENSAJE);
    send({ error: { message: 'no simulado' } }, 404);
  });
  await new Promise((r) => server.listen(8799, r));
});
after(() => server.close());

test('el mail de Gmail se ve con nombres, HTML limpio, cita plegada, imagen pegada y adjuntos', async (t) => {
  const status = (await call('GET', '/gmail')).data;
  if (!status?.has_credentials) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (ver encabezado)'); return; }
  const contacto = (await call('POST', '/records/contact', { props: { email: `ana-${RUN}@proveedor-demo.com`, firstname: 'Ana', origen_del_contacto: 'Linkedin' } })).data;
  const act = (await call('POST', '/activities', { type: 'email', direction: 'in', subject: `Reserva ${RUN}`, body: 'Reserva confirmada', links: [contacto.id],
    meta: { from: 'ana@proveedor-demo.com', to: `${BUZON};compras@cliente-demo.com`, gmail_id: MENSAJE.id, mailbox: BUZON } })).data;

  const r = await call('GET', `/activities/${act.id}/mail`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const m = r.data;
  assert.equal(m.origen, 'gmail', JSON.stringify(m));
  assert.deepEqual(m.de, { email: 'ana@proveedor-demo.com', nombre: 'Ana Proveedora' });
  assert.deepEqual(m.para.map((p) => p.nombre), ['Buzón Demo', '']);
  assert.deepEqual(m.cc, [{ email: 'otra@cliente-demo.com', nombre: 'Otra Persona' }]);
  const h = m.html;
  assert.ok(h.includes('<b>confirmada</b>'), 'conserva el formato');
  for (const malo of ['<script', 'onclick', 'javascript:', '<form', '<input', '<iframe', 'sidekickopen', '<title', '<html', '<body']) assert.ok(!h.includes(malo), `sin ${malo}`);
  assert.ok(/<a href="https:\/\/proveedor-demo.com\/reserva" target="_blank" rel="noopener noreferrer">/.test(h), 'links en otra pestaña');
  assert.ok(h.includes(`src="/api/activities/${act.id}/adjuntos/0.1"`), 'la imagen pegada se pide al Hub');
  assert.ok(/<details class="hub-cita"><summary>Mostrar mensaje anterior<\/summary><div class="gmail_quote">[\s\S]*<\/details>$/.test(h.trim()), 'la cita, plegada');
  assert.deepEqual(m.adjuntos.map((x) => x.nombre), ['Presupuesto ñ.pdf', 'trampa.html'], 'el logo pegado no figura como adjunto');

  // Adjuntos: el PDF se abre; el HTML se descarga como archivo, nunca como página.
  const pdf = await fetch(`${CRM}/api/activities/${act.id}/adjuntos/1`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^inline; .*filename\*=UTF-8''Presupuesto%20%C3%B1\.pdf/);
  assert.equal(await pdf.text(), '%PDF-1.4 demo');
  const trampa = await fetch(`${CRM}/api/activities/${act.id}/adjuntos/2`);
  assert.equal(trampa.headers.get('content-type'), 'application/octet-stream');
  assert.match(trampa.headers.get('content-disposition'), /^attachment/);
  assert.match(trampa.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await call('GET', `/activities/${act.id}/adjuntos/9`)).status, 404);

  // Mismos permisos que la línea de tiempo: una comercial que no ve lo del dueño del mail, no.
  const otra = (await call('POST', '/users', { email: `otra-mv.${RUN}@formas.ar`, name: `Otra ${RUN}`, profile: 'comercial', role: 'manager' })).data;
  const O = { 'x-dev-user': otra.email };
  assert.equal((await call('GET', `/activities/${act.id}/mail`, undefined, O)).status, 403);
  assert.equal((await call('GET', `/activities/${act.id}/adjuntos/1`, undefined, O)).status, 403);

  // Conector de Claude: lo mismo, sin el HTML salvo que se pida.
  const tok = (await call('POST', '/tokens', { name: `MCP mv ${RUN}`, source: 'mcp' })).data.token;
  const mcp = async (tk, args) => (await (await fetch(`${CRM}/mcp/${tk}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mail_completo', arguments: args } }) })).json()).result;
  const res = await mcp(tok, { id: act.id });
  assert.equal(res.isError, undefined, JSON.stringify(res));
  const d = JSON.parse(res.content[0].text);
  assert.equal(d.tiene_formato, true);
  assert.equal(d.html, undefined);
  assert.equal(d.de.nombre, 'Ana Proveedora');
  assert.match(d.adjuntos[0].url, new RegExp(`/api/activities/${act.id}/adjuntos/1$`));
  assert.ok(JSON.parse((await mcp(tok, { id: act.id, con_html: true })).content[0].text).html.includes('hub-cita'));
  const tokOtra = (await call('POST', '/tokens', { name: `MCP otra ${RUN}`, source: 'mcp', user_id: otra.id })).data.token;
  assert.equal((await mcp(tokOtra, { id: act.id })).isError, true, 'tampoco por Claude');
});

test('un mail viejo (sin Gmail) devuelve lo guardado; una nota no es un mail', async () => {
  const act = (await call('POST', '/activities', { type: 'email', direction: 'out', subject: `Viejo ${RUN}`, body: 'Texto guardado', meta: { from: BUZON, to: 'a@cliente-demo.com;b@cliente-demo.com', cc: 'c@cliente-demo.com' } })).data;
  const m = (await call('GET', `/activities/${act.id}/mail`)).data;
  assert.equal(m.origen, 'guardado');
  assert.equal(m.html, null);
  assert.equal(m.texto, 'Texto guardado');
  assert.deepEqual(m.para.map((p) => p.email), ['a@cliente-demo.com', 'b@cliente-demo.com']);
  assert.equal(m.cc.length, 1);
  const nota = (await call('POST', '/activities', { type: 'note', body: 'nota' })).data;
  assert.equal((await call('GET', `/activities/${nota.id}/mail`)).status, 400);
});
