// Secuencias, parte 1 (src/worker/secuencias.ts, docs/SECUENCIAS.md): tandas de un mail desde la casilla de cada comercial,
// contra un Gmail simulado (puerto 8799, test/gmail-dev-vars.mjs). Lo que importa: que nada salga apagado, que nada salga dos
// veces, que no le llegue a quien no corresponde y que cada mail quede en la ficha. Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { armarSecuencia, leerRebote, nombreDePila, tipoRespuesta } from '../src/worker/secuenciasMail.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const HABIL = { 'x-hoy-prueba': '2026-12-22' };   // martes
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const bien = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const como = (u) => ({ 'x-dev-user': u.email });
const usuario = (n, extra = {}) => bien(call('POST', '/users', { email: `${n}.sec.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }));
const contacto = (u, n, props = {}) => bien(call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: n, lastname: RUN, email: `${n.toLowerCase()}.${RUN}@ejemplo.com`, ...(u ? { owner_id: u.id } : {}), ...props } }));
const correr = (h = HABIL) => bien(call('POST', '/secuencias/correr', undefined, h));
const config = (c) => bien(call('PUT', '/secuencias/config', c));
const mcp = async (u) => {
  const { token } = await bien(call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id }));
  return async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
};

// Gmail simulado: guarda lo que sale. `falla` dice qué contestar para una casilla: 'corte' (sale, pero Google contesta 502),
// 'perdido' (502 y no salió), 'espera' (429, una vez) o 'rechazo' (400).
const enviados = [];
const avisos = [];
const entrantes = [];   // lo que contestan: { id, casilla, threadId, cabeceras }
const falla = new Map();
let gmail;
const cabecera = (m, k) => m.match(new RegExp(`^${k}: (.*)$`, 'mi'))?.[1]?.trim();
const parte = (m, tipo) => Buffer.from(m.split(`Content-Type: ${tipo}`)[1].split('\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString();
before(async () => {
  gmail = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const send = (b, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (url.pathname === '/token') {
      const c = JSON.parse(Buffer.from(new URLSearchParams(body).get('assertion').split('.')[1], 'base64url').toString());
      return send({ access_token: c.sub, expires_in: 3600 });
    }
    const casilla = (req.headers.authorization ?? '').slice(7);
    if (url.pathname.endsWith('/messages/send')) {
      const crudo = Buffer.from(JSON.parse(body).raw, 'base64url').toString();
      const para = cabecera(crudo, 'To').replace(/[<>]/g, '');
      const f = falla.get(para);
      if (f === 'espera') { falla.delete(para); return send({ error: { message: 'User-rate limit exceeded.' } }, 429); }
      if (f === 'rechazo') return send({ error: { message: 'Invalid To header' } }, 400);
      if (f === 'perdido') return send({ error: { message: 'Backend Error' } }, 502);
      const id = `g${enviados.length + 1}${RUN}`;
      enviados.push({ id, casilla, para, crudo });
      return f === 'corte' ? send({ error: { message: 'Backend Error' } }, 502) : send({ id, threadId: `t${id}` });
    }
    if (url.pathname.endsWith('/messages')) {
      const q = url.searchParams.get('q') ?? '';
      if (q.startsWith('in:sent')) return send({ messages: enviados.filter((m) => m.casilla === casilla && q.includes(`to:${m.para} `)).map((m) => ({ id: m.id })) });
      if (q.startsWith('-in:sent')) return send({ messages: entrantes.filter((m) => m.casilla === casilla).map((m) => ({ id: m.id, threadId: m.threadId })) });
      if (!q.startsWith('from:(mailer-daemon')) return send({ messages: enviados.filter((m) => m.casilla === casilla).map((m) => ({ id: m.id })) });   // la sincronización
      return send({ messages: avisos.filter((a) => a.casilla === casilla).map((a) => ({ id: a.id })) });
    }
    const id = url.pathname.split('/').pop();
    const e = enviados.find((m) => m.id === id);
    // Como puede hacer Gmail, el Message-ID es otro: se lo reconoce por el encabezado propio.
    if (e) return send({ id, threadId: `t${id}`, internalDate: String(Date.now()), labelIds: ['SENT'], payload: { mimeType: 'text/plain', body: {}, headers: [
      { name: 'From', value: e.casilla }, { name: 'To', value: e.para }, { name: 'Subject', value: 'x' }, { name: 'Message-ID', value: `<otro-${id}@mail.gmail.com>` }, { name: 'X-Formas-Envio', value: cabecera(e.crudo, 'X-Formas-Envio') }] } });
    const r = entrantes.find((m) => m.id === id);
    if (r) { r.leido = (r.leido ?? 0) + 1; return send({ id, threadId: r.threadId, internalDate: String(Date.now()), labelIds: ['INBOX'], payload: { headers: Object.entries(r.cabeceras).map(([name, value]) => ({ name, value })) } }); }
    const a = avisos.find((m) => m.id === id);
    return a ? send({ id, raw: Buffer.from(a.crudo).toString('base64url') }) : send({}, 404);
  });
  await new Promise((r) => gmail.listen(8799, r));
});
after(async () => { await call('PUT', '/secuencias/config', { activo: false, usuarios: [] }); gmail?.close(); });
const rebote = (casilla, para, codigo, original, extra = {}) => avisos.push({ id: `r${avisos.length + 1}${RUN}`, casilla, crudo: [
  `From: Mail Delivery Subsystem <${extra.de ?? 'mailer-daemon@googlemail.com'}>`, `Subject: Delivery Status Notification (${extra.demora ? 'Delay' : 'Failure'})`, `X-Failed-Recipients: ${para}`, '',
  `Final-Recipient: rfc822; ${para}`, `Action: ${extra.demora ? 'delayed' : 'failed'}`, `Status: ${codigo}`, '', ...(original ? [`Message-ID: ${original}`] : [])].join('\r\n') });
const mailsA = (email) => enviados.filter((m) => m.para === email);

async function lista(u, contactos, extra = {}) {
  const t = await bien(call('POST', '/secuencias', { nombre: `Tanda ${RUN}`, asunto: 'Novedades para {{empresa}}', texto: 'Hola {{nombre}},\n\nTe paso lo nuevo.', ...extra }, como(u)));
  return bien(call('POST', `/secuencias/${t.id}/contactos`, { contact_ids: contactos.map((c) => c.id) }, como(u)));
}
async function programar(u, id, body = {}) {
  const p = await bien(call('POST', `/secuencias/${id}/vista-previa`, {}, como(u)));
  return call('POST', `/secuencias/${id}/programar`, { version: p.version, ...body }, como(u));
}
const ver = (u, id) => bien(call('GET', `/secuencias/${id}`, undefined, como(u)));
const motivos = (s) => Object.fromEntries(s.numeros.no_salen.map((m) => [m.motivo, m.n]));

test('secuencias: el mail se arma con los datos de cada uno y sin huecos raros', () => {
  assert.equal(nombreDePila('MARÍA JOSÉ'), 'María José');
  assert.equal(nombreDePila('McArthur'), 'McArthur');
  const base = { asunto: 'Hola {{nombre}}', texto: 'Hola {{nombre}},\nmirá {{catalogo}} & <b>https://formas.shop/x?a=1&b=2.</b>', firma: 'Vera\nFormas', bajaUrl: 'https://h/b' };
  const m = armarSecuencia({ ...base, datos: { nombre: 'ana' }, catalogo: { nombre: 'Verano', url: 'https://h/d/tok' } });
  assert.equal(m.asunto, 'Hola Ana');
  assert.match(m.html, /Hola Ana,<br>mirá <a href="https:\/\/h\/d\/tok">Verano<\/a> &amp; &lt;b&gt;<a href="https:\/\/formas\.shop\/x\?a=1&amp;b=2">/);
  assert.match(m.html, /Vera<br>Formas/);
  assert.ok(!m.ficha.includes('/d/tok'), 'en la ficha no queda el enlace personal');
  assert.match(m.ficha, /\[Catálogo: Verano\]/);
  assert.match(m.texto, /nos avisa cuando lo abrís/);
  const sin = armarSecuencia({ ...base, texto: 'Hola {{nombre}},\nqué tal', datos: {}, catalogo: null });
  assert.match(sin.texto, /^Hola,\n/);
  assert.equal(sin.asunto, 'Hola');
  assert.ok(!sin.texto.includes('avisa cuando'));
  assert.match(armarSecuencia({ ...base, texto: 'Va el catálogo:', datos: {}, catalogo: { nombre: 'Verano', url: 'https://h/d/tok' } }).texto, /Va el catálogo:\n\nVerano: https:\/\/h\/d\/tok\n\nVera/);
});

test('secuencias: los avisos de rebote', () => {
  const r = leerRebote('From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\r\nSubject: Delivery Status Notification (Failure)\r\nX-Failed-Recipients: a@b.com\r\n\r\nFinal-Recipient: rfc822; a@b.com\r\nAction: failed\r\nStatus: 5.1.1\r\n');
  assert.deepEqual([r.duro, r.demora, r.de_google, r.destinatarios], [true, false, true, ['a@b.com']]);
  assert.equal(leerRebote('Action: failed\r\nStatus: 5.7.1\r\n').duro, false, 'un bloqueo no es una casilla que no existe');
  assert.equal(leerRebote('Action: failed\r\nStatus: 5.2.2\r\n').duro, false, 'llena tampoco');
  assert.equal(leerRebote('Action: delayed\r\nStatus: 4.4.1\r\n').demora, true);
});

test('secuencias: apagadas no sale nada, y con todo prendido sale una sola vez a quien corresponde', async () => {
  await config({ activo: false, usuarios: [], por_dia: 400, por_corrida: 20, desde: '00:00', hasta: '23:59', rebotes_pct: 5 });
  const [vera, otra] = [await usuario('vera'), await usuario('olga')];
  const ana = await contacto(vera, 'ANA');
  const beto = await contacto(vera, 'Beto');
  const baja = await contacto(vera, 'Baja');
  // Las marcas que trajo HubSpot (en producción esas propiedades ya están; acá se crean si faltan).
  for (const name of ['hs_email_hard_bounce_reason_enum', 'hs_email_optout_432151910']) await call('POST', '/properties/contact', { name, label: name, type: 'text' });
  const viejo = await contacto(vera, 'Viejo', { hs_email_hard_bounce_reason_enum: 'OTHER' });
  const optout = await contacto(vera, 'Optout', { hs_email_optout_432151910: 'true' });
  const prov = await contacto(vera, 'Prov', { tipo_de_relacion: 'proveedor' });
  const interno = await contacto(vera, 'Interno', { email: `interno.${RUN}@formas.ar` });
  const ajeno = await contacto(otra, 'Ajeno');
  const sinMail = await contacto(vera, 'Sinmail', { email: null, phone: `11${Date.now().toString().slice(-8)}` });
  await bien(call('POST', `/records/contact/${baja.id}/marketing/baja`, { motivo: 'Lo pidió' }));

  let s = await lista(vera, [ana, beto, baja, prov, interno, ajeno, sinMail, viejo, optout]);
  assert.equal(s.no_son_suyos, 1, 'el de otra vendedora no entra');
  assert.equal(s.sin_mail, 1);
  assert.equal(s.numeros.faltan, 2);
  const m = motivos(s);
  assert.deepEqual([m.suprimido, m.proveedor, m.interno], [1, 1, 1]);
  assert.deepEqual([m.rebote_anterior, m.baja_anterior], [1, 1]);

  // Permisos: otra vendedora no la ve ni la toca; Producción y Marketing no mandan.
  assert.equal((await call('GET', `/secuencias/${s.id}`, undefined, como(otra))).status, 403);
  assert.equal((await call('POST', `/secuencias/${s.id}/cancelar`, undefined, como(otra))).status, 403);
  const [prod, mkt, mira] = [await usuario('prod', { profile: 'produccion' }), await usuario('mkt', { perfiles: ['marketing'] }), await usuario('mira', { role: 'viewer' })];
  assert.equal((await call('GET', '/secuencias', undefined, como(prod))).status, 403);
  assert.equal((await call('GET', '/secuencias', undefined, como(mira))).status, 403);
  assert.equal((await call('GET', `/secuencias/${s.id}`, undefined, como(mkt))).status, 200);
  assert.equal((await call('POST', '/secuencias', { nombre: 'x' }, como(mkt))).status, 403);
  assert.equal((await call('PUT', '/secuencias/config', { activo: true }, como(vera))).status, 403);

  // Falta la firma, está apagada, no está habilitada: cada cosa por separado.
  assert.match((await programar(vera, s.id)).data.error, /apagadas/);
  await config({ activo: true });
  assert.match((await programar(vera, s.id)).data.error, /habilita/);
  assert.equal((await call('PUT', '/secuencias/config', { usuarios: [prod.id] })).status, 400);
  await config({ usuarios: [vera.id, otra.id] });
  assert.match((await programar(vera, s.id)).data.error, /firma/i);
  await bien(call('PUT', '/secuencias/firma', { firma: 'Vera\nFormas' }, como(vera)));
  await bien(call('PUT', '/secuencias/firma', { firma: 'Olga' }, como(otra)));

  // La versión que se mandó a revisar tiene que ser la que se programa.
  const p = await bien(call('POST', `/secuencias/${s.id}/vista-previa`, {}, como(vera)));
  assert.match(p.texto, /^Hola Ana,/);
  assert.equal(p.salen, 2);
  await bien(call('PUT', `/secuencias/${s.id}`, { texto: 'Hola {{nombre}}, va lo nuevo.' }, como(vera)));
  assert.equal((await call('POST', `/secuencias/${s.id}/programar`, { version: p.version }, como(vera))).status, 409);
  assert.equal((await call('POST', `/secuencias/${s.id}/programar`, {}, como(vera))).status, 400);
  assert.equal((await call('PUT', `/secuencias/${s.id}`, { texto: 'Hola {{apellido}}' }, como(vera))).status, 400);
  assert.equal((await call('PUT', `/secuencias/${s.id}`, { texto: 'Va {{catalogo}}' }, como(vera))).status, 400);

  // La prueba le llega solo a ella.
  await bien(call('POST', `/secuencias/${s.id}/prueba`, undefined, como(vera)));
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].para, vera.email);

  assert.equal((await programar(vera, s.id)).status, 200);
  assert.equal((await call('PUT', `/secuencias/${s.id}`, { texto: 'otro' }, como(vera))).status, 409, 'programada no se cambia');
  // Un domingo o un feriado, no.
  await correr({ 'x-hoy-prueba': '2026-12-20' });
  await correr({ 'x-hoy-prueba': '2026-12-25' });
  assert.equal(enviados.length, 1);
  // Con la llave apagada, tampoco.
  await config({ activo: false });
  await correr();
  assert.equal(enviados.length, 1);
  await config({ activo: true });
  // Dos corridas a la vez: igual, uno a cada uno.
  await Promise.all([correr(), correr(), correr()]);
  await correr();
  assert.equal(mailsA(`ana.${RUN}@ejemplo.com`).length, 1);
  assert.equal(enviados.length, 3);
  const x = mailsA(`ana.${RUN}@ejemplo.com`)[0];
  assert.equal(x.casilla, vera.email);
  assert.match(x.crudo, new RegExp(`From: .*<${vera.email.replaceAll('.', '\\.')}>`));
  assert.match(x.crudo, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click\r$/m);
  assert.equal(cabecera(x.crudo, 'Message-ID'), cabecera(x.crudo, 'X-Formas-Envio'));
  assert.match(parte(x.crudo, 'text/plain; charset=UTF-8'), /^Hola Ana, va lo nuevo\.\n\nVera\nFormas/);

  s = await ver(vera, s.id);
  assert.equal(s.estado, 'enviada');
  assert.equal(s.numeros.enviados, 2);
  assert.equal(motivos(s).proveedor, 1);
  // En la ficha, una vez, a nombre de ella.
  const ficha = (await bien(call('GET', `/records/contact/${ana.id}/timeline?types=email`, undefined, como(vera)))).activities;
  assert.equal(ficha.length, 1);
  assert.equal(ficha[0].direction, 'out');
  assert.match(ficha[0].body, /va lo nuevo/);

  // La sincronización de Gmail lee ese mismo mail en Enviados, con otro Message-ID: no queda dos veces.
  const antes = (await bien(call('GET', '/gmail'))).config;
  await bien(call('PUT', '/gmail', { ...antes, enabled: true, users: [vera.email] }));
  const sinc = await bien(call('POST', '/gmail/sync'));
  await bien(call('PUT', '/gmail', antes));
  assert.ok(sinc[0].logged >= 2, JSON.stringify(sinc));
  assert.equal((await bien(call('GET', `/records/contact/${ana.id}/timeline?types=email`, undefined, como(vera)))).activities.length, 1);

  // Otra tanda a los pocos días: los que ya recibieron quedan afuera, salvo que los sume a propósito.
  let s2 = await lista(vera, [ana]);
  assert.equal(motivos(s2).reciente, 1);
  assert.match((await programar(vera, s2.id)).data.error, /nadie/);
  s2 = await bien(call('POST', `/secuencias/${s2.id}/contactos`, { contact_ids: [ana.id], aunque_reciente: true }, como(vera)));
  assert.equal(s2.numeros.faltan, 1);
  assert.equal(s2.ya_estaban, 1);

  // La baja: mirar el link no alcanza (un antivirus lo abre), el botón sí; y sale de la que estaba en marcha.
  assert.equal((await programar(vera, s2.id)).status, 200);
  const link = cabecera(x.crudo, 'List-Unsubscribe').replace(/[<>]/g, '').replace(/^https?:\/\/[^/]+/, CRM);
  assert.match(await (await fetch(link)).text(), /Darme de baja/);
  assert.equal((await fetch(link.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), { method: 'POST' })).status, 404, 'con la firma cambiada no');
  assert.equal((await ver(vera, s2.id)).numeros.faltan, 1);
  assert.equal((await fetch(link, { method: 'POST' })).status, 200);
  await correr();
  assert.equal(mailsA(`ana.${RUN}@ejemplo.com`).length, 1, 'se dio de baja: no le sale');
  assert.equal(motivos(await ver(vera, s2.id)).suprimido, 1);
  assert.equal((await ver(vera, s.id)).numeros.bajas, 1);
});

test('secuencias: si Gmail no confirma se busca en Enviados, y nunca se reintenta a ciegas', async () => {
  const mia = await usuario('mia');
  await config({ activo: true, usuarios: [mia.id] });
  await bien(call('PUT', '/secuencias/firma', { firma: 'Mia' }, como(mia)));
  const cs = [];
  for (const n of ['Corte', 'Espera', 'Rechazo', 'Otro', 'Perdido', 'Ultimo']) cs.push(await contacto(mia, n));
  const mail = (n) => `${n}.${RUN}@ejemplo.com`;
  falla.set(mail('corte'), 'corte'); falla.set(mail('espera'), 'espera'); falla.set(mail('rechazo'), 'rechazo'); falla.set(mail('perdido'), 'perdido');
  const s = await lista(mia, cs);
  assert.equal((await programar(mia, s.id)).status, 200);
  await correr();
  assert.equal((await ver(mia, s.id)).numeros.dudosos, 1, 'salió pero Google contestó error');
  await correr();   // lo encuentra en Enviados; el que sigue pide esperar
  let v = await ver(mia, s.id);
  assert.equal(v.numeros.dudosos, 0);
  assert.equal(v.numeros.enviados, 1);
  assert.equal(v.estado, 'enviando');
  await correr();   // ahora sí el que esperaba; el rechazado queda en error y el perdido, dudoso: frena a los que siguen
  await correr();
  await correr();
  v = await ver(mia, s.id);
  assert.deepEqual([v.numeros.enviados, v.numeros.errores, v.numeros.dudosos], [3, 1, 1]);
  assert.equal(v.estado, 'enviando');
  assert.equal(mailsA(mail('ultimo')).length, 0, 'espera a que se aclare el dudoso');
  for (const n of ['corte', 'espera', 'otro']) assert.equal(mailsA(mail(n)).length, 1, n);
  assert.equal(mailsA(mail('perdido')).length, 0);
  // El que se encontró en Enviados también queda en la ficha.
  assert.equal((await bien(call('GET', `/records/contact/${cs[0].id}/timeline?types=email`))).activities.length, 1);
});

test('secuencias: tope por día, pausa, cancelar y rebotes', async () => {
  const [rita, sol] = [await usuario('rita'), await usuario('sol')];
  await config({ activo: true, usuarios: [rita.id, sol.id], por_dia: 3, por_corrida: 2 });
  for (const u of [rita, sol]) await bien(call('PUT', '/secuencias/firma', { firma: u.name }, como(u)));
  const cs = [];
  for (const n of ['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco']) cs.push(await contacto(rita, n));
  const s = await lista(rita, cs);
  await programar(rita, s.id);
  await correr();
  assert.equal((await ver(rita, s.id)).numeros.enviados, 2, 'de a dos por corrida');
  await bien(call('POST', `/secuencias/${s.id}/pausar`));   // un administrador puede pararla
  await correr();
  assert.equal((await ver(rita, s.id)).numeros.enviados, 2);
  assert.equal((await call('POST', `/secuencias/${s.id}/reanudar`)).status, 403, 'pero la vuelve a mandar solo ella');
  await bien(call('POST', `/secuencias/${s.id}/reanudar`, undefined, como(rita)));
  await correr();
  await correr();
  assert.equal((await ver(rita, s.id)).numeros.enviados, 3, 'el tope del día');

  // Rebotes: uno que no existe (a la supresión), uno bloqueado (no), una demora (nada) y uno inventado desde otro lado (nada).
  const dir = (n) => `${n}.${RUN}@ejemplo.com`;
  rebote(rita.email, dir('uno'), '5.1.1', cabecera(mailsA(dir('uno'))[0].crudo, 'Message-ID'));
  rebote(rita.email, dir('dos'), '5.7.1', null);
  rebote(rita.email, dir('tres'), '4.4.1', null, { demora: true });
  rebote(rita.email, dir('tres'), '5.1.1', null, { de: 'mailer-daemon@malo.example' });
  await correr();
  const rebotados = (await bien(call('GET', `/secuencias/${s.id}/envios?estado=rebote`, undefined, como(rita)))).envios;
  assert.deepEqual(rebotados.map((r) => [r.email, r.rebote]), [[dir('uno'), 'duro'], [dir('dos'), 'blando']]);
  const s2 = await lista(rita, [cs[0], cs[1]]);
  assert.deepEqual(motivos(s2), { suprimido: 1, reciente: 1 });

  await bien(call('POST', `/secuencias/${s.id}/cancelar`, undefined, como(rita)));
  await config({ por_dia: 400 });
  await correr();
  const fin = await ver(rita, s.id);
  assert.deepEqual([fin.estado, fin.numeros.enviados, fin.numeros.cancelados], ['cancelada', 3, 2]);

  // Muchos rebotes frenan la tanda.
  await config({ por_corrida: 20, rebotes_pct: 5 });
  const muchos = await Promise.all(Array.from({ length: 50 }, (_, i) => contacto(sol, `Masa${i}`)));
  const g = await lista(sol, muchos);
  await programar(sol, g.id);
  for (let i = 0; i < 6 && (await ver(sol, g.id)).numeros.enviados < 40; i++) await correr();
  const ya = (await ver(sol, g.id)).numeros.enviados;
  assert.ok(ya >= 40 && ya < 50, `quedan para frenar (${ya})`);
  for (let i = 0; i < 3; i++) rebote(sol.email, dir(`masa${i}`), '5.1.1', null);
  await correr();
  const f = await ver(sol, g.id);
  assert.equal(f.estado, 'pausada');
  assert.match(f.eventos[0].detalle, /Rebotaron 3 de/);
});

test('secuencias: el catálogo va con un enlace por persona y desde Claude valen los mismos permisos', async () => {
  const [lia, prod] = [await usuario('lia'), await usuario('pro2', { profile: 'produccion' })];
  await config({ activo: true, usuarios: [lia.id], por_corrida: 20 });
  const L = await mcp(lia);
  const P = await mcp(prod);
  const nombres = async (m) => (await m('tools/list', {})).tools.map((t) => t.name).filter((n) => n.startsWith('secuencia'));
  assert.deepEqual(await nombres(P), []);
  assert.ok((await nombres(L)).includes('secuencia_programar'));
  assert.ok(!(await nombres(L)).includes('secuencias_guardar_config'));
  const usar = async (name, args) => { const r = await L('tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : r.structuredContent; };
  const [c1, c2] = [await contacto(lia, 'Lucio'), await contacto(lia, 'Lola')];

  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'verano.pdf');
  fd.append('nombre', `Verano ${RUN}`); fd.append('categoria', 'catalogo');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();
  assert.ok(doc.id, JSON.stringify(doc));

  const s = await usar('secuencia_guardar', { nombre: 'Verano', asunto: 'Verano', texto: 'Hola {{nombre}}, mirá {{catalogo}}', document_id: doc.id });
  const f = await usar('secuencia_contactos', { id: s.id, accion: 'sumar', filtro: { filters: [{ prop: 'email', op: 'in', values: [c1, c2].map((c) => c.props.email) }] } });
  assert.equal(f.numeros?.faltan, 2, JSON.stringify(f));
  assert.match((await usar('secuencia_contactos', { id: s.id, accion: 'sumar', filtro: {} })).error, /vacío/);
  await usar('secuencia_firma', { firma: 'Lia' });
  const p = await usar('secuencia_vista_previa', { id: s.id });
  assert.deepEqual(p.falta, []);
  assert.equal((await usar('secuencia_programar', { id: s.id, version: p.version })).estado, 'programada');
  await correr();
  const links = ['lucio', 'lola'].map((n) => parte(mailsA(`${n}.${RUN}@ejemplo.com`)[0].crudo, 'text/plain; charset=UTF-8').match(/\/d\/([A-Za-z0-9]{22})\b/)[1]);
  assert.notEqual(links[0], links[1]);
  assert.equal((await fetch(`${CRM}/d/${links[0]}`)).status, 200);
  assert.equal((await usar('secuencias', { id: s.id })).numeros.enviados, 2);
  assert.match((await usar('secuencias_config', {})).habilitada.toString(), /true/);

  // Copiar: el mail, el catálogo y, si se pide, los contactos; de otra persona, solo si la ve.
  const copia = await usar('secuencia_copiar', { id: s.id, con_contactos: true });
  assert.deepEqual([copia.estado, copia.nombre, copia.asunto, copia.catalogo.id, motivos(copia).reciente], ['borrador', 'Verano (copia)', 'Verano', doc.id, 2]);
  assert.equal((await usar('secuencia_copiar', { id: s.id })).numeros.faltan, 0);
  assert.equal((await call('POST', `/secuencias/${s.id}/copiar`, {}, como(await usuario('ajena')))).status, 403);
  await bien(call('DELETE', `/documentos/${doc.id}`));
  const sin = await usar('secuencia_copiar', { id: s.id, nombre: 'Sin catálogo' });
  assert.deepEqual([sin.catalogo, sin.texto], [null, 'Hola {{nombre}}, mirá']);
});

test('secuencias: escribir con Claude devuelve un borrador y no gasta cupo si falla', async () => {
  const [ema, prod] = [await usuario('ema'), await usuario('pro3', { profile: 'produccion' })];
  const pedidos = [];
  let contesta = { asunto: 'Ideas para el verano', texto: 'Hola {{nombre}},\n\nYa está el catálogo.\n\n{{catalogo}}\n\n¿Lo vemos?' };
  const claude = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const p = JSON.parse(body); pedidos.push(p);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(contesta) }] }));
  });
  await new Promise((r) => claude.listen(8797, r));
  try {
    const r = await bien(call('POST', '/secuencias/ia', { pedido: 'que ya está el catálogo', texto: 'Hola, borrador' }, como(ema)));
    assert.equal(r.asunto, 'Ideas para el verano');
    assert.ok(!r.texto.includes('catalogo}}'), 'sin catálogo elegido no queda su lugar');
    assert.match(pedidos[0].messages[0].content, /<pedido>que ya está el catálogo<\/pedido>[\s\S]*Hola, borrador/);
    assert.equal((await call('POST', '/secuencias/ia', { pedido: '' }, como(ema))).status, 400);
    assert.equal((await call('POST', '/secuencias/ia', { pedido: 'x' }, como(prod))).status, 403);
    contesta = { asunto: 'x', texto: 'Hola {{apellido}}' };
    assert.equal((await call('POST', '/secuencias/ia', { pedido: 'x' }, como(ema))).status, 502);
  } finally { claude.close(); claude.closeAllConnections?.(); }
});

test('secuencias: qué es una respuesta de verdad', () => {
  const t = (de, h = {}) => tipoRespuesta(de, (k) => h[k] ?? '');
  assert.equal(t('ana@ejemplo.com', { Subject: 'Re: Novedades', 'Auto-Submitted': 'no' }), 'persona');
  assert.equal(t('ana@ejemplo.com', { 'Auto-Submitted': 'auto-replied' }), 'automatica');
  assert.equal(t('ana@ejemplo.com', { Subject: 'Respuesta automática: Novedades' }), 'automatica');
  assert.equal(t('ana@ejemplo.com', { Subject: 'Fuera de la oficina' }), 'automatica');
  assert.equal(t('ana@ejemplo.com', { Precedence: 'bulk' }), 'automatica');
  assert.equal(t('mailer-daemon@googlemail.com', { 'Auto-Submitted': 'auto-replied' }), 'rebote');
});

test('secuencias: resultados, con respuestas, catálogo y aperturas', async () => {
  const [res, ajena, mkt] = [await usuario('resu'), await usuario('ajenar'), await usuario('mktr', { perfiles: ['marketing'] })];
  await config({ activo: true, usuarios: [res.id], por_dia: 400, por_corrida: 20, desde: '00:00', hasta: '23:59', rebotes_pct: 50, medir: true });
  await bien(call('PUT', '/secuencias/firma', { firma: 'Resu' }, como(res)));
  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'c.pdf');
  fd.append('nombre', `Resultados ${RUN}`); fd.append('categoria', 'catalogo'); fd.append('paginas', '10');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();
  const cs = [];
  for (const n of ['Responde', 'Mira', 'Abre', 'Vacaciones', 'Nada']) cs.push(await contacto(res, n));
  const s = await lista(res, cs, { document_id: doc.id });
  assert.equal(s.resultados, null, 'en borrador no hay resultados');
  const prev = await bien(call('POST', `/secuencias/${s.id}/vista-previa`, {}, como(res)));
  assert.match(prev.texto, /igual que este mail/, 'el mail avisa que se miden las aperturas');
  assert.ok(!prev.html.includes('/d/sec/o/'), 'la vista previa no cuenta');
  await bien(programar(res, s.id));
  await correr();
  const de = (c) => mailsA(c.props.email)[0];
  const [responde, mira, abre, vacaciones] = cs;
  assert.ok(de(responde), 'salió');

  // La apertura: con la imagen de su mail, una vez por minuto; ni un antivirus ni una firma inventada.
  const img = (m) => parte(m.crudo, 'text/html').match(/\/d\/sec\/o\/[^"]+\.gif/)[0];
  const pedir = (ruta, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130') => fetch(`${CRM}${ruta}`, { headers: { 'user-agent': ua } });
  assert.equal((await pedir(img(de(abre)))).headers.get('content-type'), 'image/gif');
  await pedir(img(de(abre)));
  await pedir(img(de(mira)), 'Barracuda Sentinel');
  assert.equal((await pedir(img(de(vacaciones)).replace(/\.[^.]{22}\.gif/, `.${'x'.repeat(22)}.gif`))).status, 200, 'contesta siempre la imagen');

  // El catálogo: abrir el enlace no alcanza, tiene que haber visto una página.
  const enlace = (m) => parte(m.crudo, 'text/plain').match(/\/d\/([A-Za-z0-9]{22})/)[1];
  const senal = async (t, paginas) => {
    const { visita } = await (await fetch(`${CRM}/d/${t}/visita`, { method: 'POST', body: '{}' })).json();
    if (paginas) assert.equal((await fetch(`${CRM}/d/${t}/senal`, { method: 'POST', body: JSON.stringify({ visita, actual: 1, paginas }) })).status, 200);
  };
  await senal(enlace(de(mira)), { 1: 4000, 2: 4000, 3: 4000 });
  await senal(enlace(de(vacaciones)), null);

  // Las respuestas: una de verdad, una de vacaciones, una de otra conversación y una de una compañera.
  const hilo = (c) => `t${de(c).id}`;
  const entra = (n, threadId, cabeceras) => entrantes.push({ id: `${n}${RUN}`, casilla: res.email, threadId, cabeceras });
  entra('e1', hilo(responde), { From: `Responde <${responde.props.email}>`, Subject: 'Re: Novedades' });
  entra('e2', hilo(vacaciones), { From: vacaciones.props.email, Subject: 'Respuesta automática', 'Auto-Submitted': 'auto-replied' });
  entra('e3', 'otro-hilo', { From: 'x@ejemplo.com', Subject: 'Otra cosa' });
  entra('e4', hilo(abre), { From: `colega.${RUN}@formas.ar`, Subject: 'Re: Novedades' });
  // Las casillas se leen por turno, de a unas pocas por corrida (en la base local quedan las de corridas anteriores).
  for (let i = 0; i < 40 && (await ver(res, s.id)).resultados.respondieron + (await ver(res, s.id)).resultados.automaticas < 2; i++) await correr();
  await correr();

  const v = await ver(res, s.id);
  assert.deepEqual([v.resultados.enviados, v.resultados.respondieron, v.resultados.miraron, v.resultados.abrieron, v.resultados.interesados, v.resultados.automaticas], [5, 1, 1, 3, 2, 1]);
  assert.equal(entrantes.find((e) => e.threadId === 'otro-hilo').leido, undefined, 'lo que no es de la secuencia no se abre');
  assert.equal(entrantes[0].leido, 1, 'y cada respuesta se lee una sola vez');
  const envios = (u, estado) => bien(call('GET', `/secuencias/${s.id}/envios${estado ? `?estado=${estado}` : ''}`, undefined, como(u))).then((r) => r.envios);
  const interesados = await envios(res, 'interesado');
  assert.deepEqual(interesados.map((e) => e.contact_id).sort(), [responde.id, mira.id].sort());
  const m = interesados.find((e) => e.contact_id === mira.id);
  assert.deepEqual([m.catalogo.paginas, m.catalogo.de, m.catalogo.segundos], [3, 10, 12]);
  assert.equal((await envios(res, 'abrio')).find((e) => e.contact_id === abre.id).aperturas, 1);
  assert.equal((await envios(res, 'sin_abrir')).length, 2);

  // La conversación de Gmail es de su casilla: a los demás no se les muestra el link.
  assert.match(interesados.find((e) => e.contact_id === responde.id).respuesta_url, /mail\.google\.com.*#all\/t/);
  assert.ok((await envios(mkt, 'respondio')).every((e) => e.respuesta_url === null));
  assert.ok(!JSON.stringify(await envios(mkt)).includes('thread_id'));

  // En la lista y por comercial, y cada uno ve lo que le corresponde (también desde Claude).
  const fila = (await bien(call('GET', '/secuencias', undefined, como(res)))).secuencias.find((x) => x.id === s.id);
  assert.deepEqual([fila.contactos, fila.enviados, fila.respondieron, fila.miraron], [5, 5, 1, 1]);
  const comerciales = async (u) => (await bien(call('GET', '/secuencias/por-comercial?dias=30', undefined, como(u)))).comerciales;
  assert.deepEqual((await comerciales(res)).map((x) => [x.user_id, x.secuencias, x.enviados, x.respondieron]), [[res.id, 1, 5, 1]]);
  assert.deepEqual(await comerciales(ajena), []);
  assert.ok((await comerciales(mkt)).some((x) => x.user_id === res.id));
  assert.equal((await call('GET', '/secuencias/por-comercial', undefined, como(await usuario('prodr', { profile: 'produccion' })))).status, 403);
  const claude = await mcp(ajena);
  assert.match((await claude('tools/call', { name: 'secuencia_envios', arguments: { id: s.id, estado: 'interesado' } })).content[0].text, /otra persona/);
  assert.deepEqual(JSON.parse((await claude('tools/call', { name: 'secuencias_por_comercial', arguments: {} })).content[0].text).comerciales, []);

  // Apagado, el mail sale sin la imagen y sin decir que se mide.
  await config({ medir: false });
  const otro = await contacto(res, 'Sinmedir');
  const s2 = await lista(res, [otro]);
  await bien(programar(res, s2.id));
  await correr();
  const html = parte(de(otro).crudo, 'text/html');
  assert.ok(!html.includes('/d/sec/o/') && !html.includes('Nos avisa'));
  await config({ medir: true });
});
