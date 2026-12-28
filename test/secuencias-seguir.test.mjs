// Secuencias, parte 4 (src/worker/secuenciasSeguir.ts, docs/SECUENCIAS.md): los interesados. Contra un Gmail simulado (puerto 8799)
// y Claude simulado (8797). Lo que importa: que nada salga solo ni dos veces, que la tarea sea para quien corresponde, que el
// mail vaya en la misma conversación y que se cierre sola cuando ya no hace falta. Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const BA = (d) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
// Un miércoles hábil de las próximas semanas: para el Hub, «el día siguiente» a las señales de hoy.
const futuro = (() => { const d = new Date(Date.now() + 14 * 86_400_000); while (d.getUTCDay() !== 3 || /-(01-0[1-9]|12-(08|2\d|3\d)|05-01|05-25|06-|07-09|03-24|04-)/.test(BA(d))) d.setTime(d.getTime() + 86_400_000); return BA(d); })();
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const bien = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const como = (u) => ({ 'x-dev-user': u.email });
const usuario = (n, extra = {}) => bien(call('POST', '/users', { email: `${n}.seg.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }));
const contacto = (u, n) => bien(call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: n, lastname: RUN, email: `${n.toLowerCase()}.s.${RUN}@ejemplo.com`, owner_id: u.id } }));
const correr = (dia) => bien(call('POST', '/secuencias/correr', undefined, { 'x-hoy-prueba': dia }));
const HOY = '2026-12-22';   // hábil y nunca posterior a la señal: manda, pero no arma seguimientos
const config = (c) => bien(call('PUT', '/secuencias/config', c));

const enviados = [];
const entrantes = [];
const pedidos = [];
let falla = '';
let gmail, claude;
const cabecera = (m, k) => m.match(new RegExp(`^${k}: (.*)$`, 'mi'))?.[1]?.trim();
const parte = (m, tipo) => Buffer.from(m.split(`Content-Type: ${tipo}`)[1].split('\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString();
const mailsA = (c) => enviados.filter((m) => m.para === c.props.email);
before(async () => {
  gmail = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const send = (b, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (url.pathname === '/token') return send({ access_token: JSON.parse(Buffer.from(new URLSearchParams(body).get('assertion').split('.')[1], 'base64url').toString()).sub, expires_in: 3600 });
    const casilla = (req.headers.authorization ?? '').slice(7);
    if (url.pathname.endsWith('/messages/send')) {
      const b = JSON.parse(body);
      const crudo = Buffer.from(b.raw, 'base64url').toString();
      if (falla === 'rechazo') return send({ error: { message: 'Invalid' } }, 400);
      if (falla === 'perdido') return send({ error: { message: 'Backend Error' } }, 502);
      const id = `s${enviados.length + 1}${RUN}`;
      const hilo = b.threadId ?? `t${id}`;
      enviados.push({ id, casilla, para: cabecera(crudo, 'To').replace(/[<>]/g, ''), crudo, hilo, threadId: b.threadId });
      return falla === 'corte' ? send({ error: { message: 'Backend Error' } }, 502) : send({ id, threadId: hilo });
    }
    if (url.pathname.endsWith('/messages')) {
      const q = url.searchParams.get('q') ?? '';
      if (q.startsWith('in:sent')) return send({ messages: enviados.filter((m) => m.casilla === casilla && q.includes(`to:${m.para} `)).map((m) => ({ id: m.id })) });
      if (q.startsWith('-in:sent')) return send({ messages: entrantes.filter((m) => m.casilla === casilla).map((m) => ({ id: m.id, threadId: m.threadId })) });
      return send({ messages: [] });
    }
    const id = url.pathname.split('/').pop();
    const e = enviados.find((m) => m.id === id);
    if (e) return send({ id, threadId: e.hilo, payload: { headers: [{ name: 'Message-ID', value: `<otro-${id}@mail.gmail.com>` }, { name: 'X-Formas-Envio', value: cabecera(e.crudo, 'X-Formas-Envio') }] } });
    const r = entrantes.find((m) => m.id === id);
    return r ? send({ id, threadId: r.threadId, internalDate: String(Date.now()), labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: r.de }, { name: 'Subject', value: 'Re: x' }] } }) : send({}, 404);
  });
  await new Promise((r) => gmail.listen(8799, r));
  claude = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const p = JSON.parse(body); pedidos.push(p);
    res.writeHead(200, { 'content-type': 'application/json' });
    const texto = p.messages[0].content.includes('<pedido>') ? 'Hola, versión corta. ¿Te sirve?' : 'Hola, ¿te armo unas opciones con tu logo?';
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ texto }) }] }));
  });
  await new Promise((r) => claude.listen(8797, r));
});
after(async () => { await call('PUT', '/secuencias/config', { activo: false, usuarios: [], seguir_por_dia: 15 }); gmail?.close(); claude?.close(); claude?.closeAllConnections?.(); });

const cuerpo = (m) => parte(m.crudo, 'text/plain; charset=UTF-8');
const seguimientos = (u, q = '') => bien(call('GET', `/secuencias/seguimientos${q}`, undefined, como(u))).then((r) => r.seguimientos);
async function mirar(m, paginas = { 1: 5000, 2: 5000 }) {
  const t = cuerpo(m).match(/\/d\/([A-Za-z0-9]{22})\b/)[1];
  const { visita } = await (await fetch(`${CRM}/d/${t}/visita`, { method: 'POST', body: '{}' })).json();
  assert.equal((await fetch(`${CRM}/d/${t}/senal`, { method: 'POST', body: JSON.stringify({ visita, actual: 1, paginas }) })).status, 200);
}
async function armar(u, gente) {
  await bien(call('PUT', '/secuencias/firma', { firma: `Firma de ${u.name}` }, como(u)));
  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'c.pdf');
  fd.append('nombre', `Catálogo ${RUN}`); fd.append('categoria', 'catalogo'); fd.append('paginas', '10');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();
  const s = await bien(call('POST', '/secuencias', { nombre: `Verano ${RUN}`, asunto: 'Ideas para el verano', texto: 'Hola {{nombre}}, va lo nuevo.', document_id: doc.id }, como(u)));
  await bien(call('POST', `/secuencias/${s.id}/contactos`, { contact_ids: gente.map((c) => c.id) }, como(u)));
  const { version } = await bien(call('GET', `/secuencias/${s.id}/vista-previa`, undefined, como(u)));
  await bien(call('POST', `/secuencias/${s.id}/programar`, { version }, como(u)));
  await correr(HOY);
  assert.ok(gente.every((c) => mailsA(c).length === 1), 'salió a todos');
  return s;
}
const base = (usuarios, extra = {}) => config({ activo: true, usuarios, por_dia: 400, por_corrida: 20, desde: '00:00', hasta: '23:59', rebotes_pct: 50, medir: true, seguir: true, seguir_por_dia: 15, ...extra });

test('seguimientos: al día siguiente, una tarea con el mail escrito; sale una vez, en la misma conversación', async () => {
  const [vera, olga, mkt, prod] = [await usuario('vera'), await usuario('olga'), await usuario('mkt', { perfiles: ['marketing'] }), await usuario('prod', { profile: 'produccion' })];
  await base([vera.id]);
  const [ana, beto, caro, dani] = [await contacto(vera, 'Ana'), await contacto(vera, 'Beto'), await contacto(vera, 'Caro'), await contacto(vera, 'Dani')];
  const s = await armar(vera, [ana, beto, caro, dani]);
  await mirar(mailsA(ana)[0]); await mirar(mailsA(caro)[0], { 1: 9000, 2: 9000, 3: 9000 });
  // Una sola apertura no alcanza.
  await fetch(CRM + parte(mailsA(dani)[0].crudo, 'text/html').match(/\/d\/sec\/o\/[^"]+\.gif/)[0], { headers: { 'user-agent': 'Mozilla/5.0 Chrome/130' } });

  await correr(HOY);
  assert.deepEqual(await seguimientos(vera), [], 'el mismo día, nada');
  // La apertura del catálogo no deja además la tarea «Contactar» de Documentos.
  const tareas = async (c) => (await bien(call('GET', `/records/contact/${c.id}/timeline?types=task`, undefined, como(vera)))).activities;
  assert.equal((await tareas(ana)).length, 0);
  const domingo = new Date(`${futuro}T12:00:00Z`); domingo.setUTCDate(domingo.getUTCDate() + 4);
  await correr(domingo.toISOString().slice(0, 10));
  assert.equal((await seguimientos(vera)).length, 0, 'un domingo tampoco');

  const antes = enviados.length;
  await Promise.all([correr(futuro), correr(futuro)]);
  await correr(futuro);
  const lista = await seguimientos(vera);
  assert.deepEqual(lista.map((x) => x.contact_id).sort(), [ana.id, caro.id].sort());
  assert.equal(enviados.length, antes, 'nada sale solo');
  const [t] = await tareas(ana);
  assert.equal((await tareas(ana)).length, 1);
  assert.deepEqual([t.owner_id, t.task_type, t.priority, t.status], [vera.id, 'email', 'high', 'NOT_STARTED']);
  assert.match(t.subject, /^Seguimiento: Ana .* miró «Catálogo/);
  const campanita = (await bien(call('GET', '/notificaciones', undefined, como(vera))));
  assert.equal(JSON.stringify(campanita).match(/secuencia_seguir/g)?.length, 1, 'un solo aviso');

  const ver = (u, id = t.id) => call('GET', `/secuencias/seguimientos/${id}`, undefined, como(u));
  const f = await bien(ver(vera));
  assert.deepEqual([f.asunto, f.estado, f.puede_mandar], ['Re: Ideas para el verano', 'pendiente', true]);
  assert.match(f.que_hizo, /miró 2 páginas de 10/);
  assert.equal(f.texto, `Hola, ¿te armo unas opciones con tu logo?\n\nFirma de ${vera.name}`);
  assert.match(pedidos[0].system, /Nunca digas ni insinúes/);

  // Permisos: Marketing mira; otra vendedora y Producción no; mandarlo, solo quien mandó la secuencia.
  assert.deepEqual([(await ver(olga)).status, (await ver(prod)).status, (await ver(mkt)).status], [403, 403, 200]);
  for (const u of [olga, mkt]) assert.equal((await call('POST', `/secuencias/seguimientos/${t.id}/mandar`, {}, como(u))).status, 403);
  assert.equal((await call('POST', `/secuencias/seguimientos/${t.id}/mandar`, {})).status, 403, 'ni un administrador por ella');

  const p = await bien(call('POST', `/secuencias/seguimientos/${t.id}/escribir`, { pedido: 'más corto', texto: f.texto }, como(vera)));
  assert.match(p.texto, /^Hola, versión corta/);
  assert.ok(!pedidos.at(-1).messages[0].content.match(/<borrador>[\s\S]*<\/borrador>/)[0].includes('Firma de'), 'el borrador le va sin la firma, para que no la repita');
  // Con la llave apagada no sale.
  await config({ activo: false });
  assert.match((await call('POST', `/secuencias/seguimientos/${t.id}/mandar`, {}, como(vera))).data.error, /apagados/);
  await config({ activo: true });
  // Dos toques: un solo mail.
  const dos = await Promise.all([1, 2].map(() => call('POST', `/secuencias/seguimientos/${t.id}/mandar`, { texto: 'Hola Ana, ¿lo vemos?' }, como(vera))));
  assert.deepEqual(dos.map((r) => r.status).sort(), [200, 409]);
  const [primero, segundo, ...mas] = mailsA(ana);
  assert.equal(mas.length, 0);
  assert.equal(segundo.casilla, vera.email);
  assert.equal(segundo.threadId, primero.hilo);
  assert.equal(cabecera(segundo.crudo, 'In-Reply-To'), `<otro-${primero.id}@mail.gmail.com>`, 'con el Message-ID real');
  assert.equal(cuerpo(segundo).trim(), 'Hola Ana, ¿lo vemos?');
  assert.equal((await tareas(ana))[0].status, 'COMPLETED');
  const mails = (await bien(call('GET', `/records/contact/${ana.id}/timeline?types=email`, undefined, como(vera)))).activities;
  assert.deepEqual(mails.map((m) => m.subject).sort(), ['Ideas para el verano', 'Re: Ideas para el verano']);
  assert.equal((await bien(call('GET', `/secuencias/${s.id}/envios`, undefined, como(vera)))).envios.find((e) => e.contact_id === ana.id).seguimiento.estado, 'enviado');

  // Prioridades usa este mismo mail, y Caro contesta: la tarea se cierra sola y ya no se le puede mandar.
  const tc = lista.find((x) => x.contact_id === caro.id).tarea;
  const bor = await bien(call('POST', '/bandeja/borrador', { clave: `tarea:${tc}` }, como(vera)));
  assert.match(bor.texto, /opciones con tu logo/);
  assert.equal(bor.asunto, 'Re: Ideas para el verano');
  entrantes.push({ id: `r1${RUN}`, casilla: vera.email, threadId: mailsA(caro)[0].hilo, de: caro.props.email });
  for (let i = 0; i < 40 && (await seguimientos(vera)).length; i++) await correr(futuro);
  const c = await bien(ver(vera, tc));
  assert.deepEqual([c.estado, c.cerrada_sola], ['cerrado', 'Respondió el mail.']);
  assert.equal((await call('POST', `/secuencias/seguimientos/${tc}/mandar`, {}, como(vera))).status, 409);
  await correr(futuro);
  assert.equal((await seguimientos(vera, '?cerrados=1')).length, 2, 'no se vuelven a crear');
});

test('seguimientos: tope por día, a quien ya le hablaron no, y si Gmail no confirma se busca en Enviados', async () => {
  const mia = await usuario('mia');
  await base([mia.id], { seguir_por_dia: 2 });
  const gente = [];
  for (const n of ['Eva', 'Fede', 'Gala', 'Hugo', 'Ines']) gente.push(await contacto(mia, n));
  const [eva, fede, gala, hugo, ines] = gente;
  await armar(mia, gente);
  for (const [i, c] of [eva, fede, gala, hugo].entries()) await mirar(mailsA(c)[0], { 1: 3000 + i * 1000 });
  await mirar(mailsA(ines)[0], { 1: 9000, 2: 9000 });
  await bien(call('POST', '/activities', { type: 'call', subject: 'Hablamos', links: [ines.id], owner_id: mia.id, occurred_at: new Date(Date.now() + 1000).toISOString() }, como(mia)));
  await correr(futuro);
  const uno = await seguimientos(mia);
  assert.deepEqual(uno.map((x) => x.contact_id).sort(), [gala.id, hugo.id].sort(), 'los dos que más miraron, sin la que ya habló');

  // Se registra una llamada: se cierra sola.
  const tarea = (c) => uno.find((x) => x.contact_id === c.id).tarea;
  await bien(call('POST', '/activities', { type: 'call', subject: 'Hablamos', links: [gala.id], owner_id: mia.id, occurred_at: new Date(Date.now() + 1000).toISOString() }, como(mia)));
  await correr(futuro);
  assert.match((await bien(call('GET', `/secuencias/seguimientos/${tarea(gala)}`, undefined, como(mia)))).cerrada_sola, /Ya hablaron/);

  const mandar = () => call('POST', `/secuencias/seguimientos/${tarea(hugo)}/mandar`, { texto: 'Hola Hugo' }, como(mia));
  falla = 'rechazo';
  assert.match((await mandar()).data.error, /No salió/);
  falla = 'corte';   // salió, pero Google contestó mal
  assert.match((await mandar()).data.error, /no confirmó/);
  falla = '';
  assert.equal((await mandar()).status, 409, 'no se manda otra vez mientras no se sabe');
  assert.equal(mailsA(hugo).length, 2);
  assert.equal((await bien(call('GET', `/secuencias/seguimientos/${tarea(hugo)}`, undefined, como(mia)))).estado, 'sin_confirmar');
  // Pasa un rato: está en Enviados, así que salió y la tarea queda hecha.
  const envejecer = (c, min) => enLaBase(`UPDATE sec_seguimientos SET reservado_at = '${new Date(Date.now() - min * 60_000).toISOString()}' WHERE task_id = ${c}`);
  envejecer(tarea(hugo), 2);
  await correr(futuro);
  const h = await bien(call('GET', `/secuencias/seguimientos/${tarea(hugo)}`, undefined, como(mia)));
  assert.deepEqual([h.estado, h.error, h.cerrada_sola], ['enviado', null, 'Se mandó el seguimiento.']);

  // Al otro día siguen los que quedaron afuera por el tope. A Eva no le sale y no está en Enviados: se puede mandar de nuevo.
  const otro = new Date(`${futuro}T12:00:00Z`); otro.setUTCDate(otro.getUTCDate() + 1);
  await correr(BA(otro));
  const dos = await seguimientos(mia);
  assert.deepEqual(dos.map((x) => x.contact_id).sort(), [eva.id, fede.id].sort());
  const te = dos.find((x) => x.contact_id === eva.id).tarea;
  const aEva = () => call('POST', `/secuencias/seguimientos/${te}/mandar`, { texto: 'Hola Eva' }, como(mia));
  falla = 'perdido';
  assert.match((await aEva()).data.error, /no confirmó/);
  falla = '';
  envejecer(te, 20);
  await correr(BA(otro));
  assert.match((await bien(call('GET', `/secuencias/seguimientos/${te}`, undefined, como(mia)))).error, /no salió/);
  await bien(aEva());
  assert.equal(mailsA(eva).length, 2);
});

test('seguimientos: desde Claude, con los mismos permisos', async () => {
  const [lia, prod] = [await usuario('lia'), await usuario('pro', { profile: 'produccion' })];
  const cliente = async (u) => {
    const { token } = await bien(call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id }));
    return async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  };
  const [L, P] = [await cliente(lia), await cliente(prod)];
  const nombres = async (m) => (await m('tools/list', {})).tools.map((t) => t.name).filter((n) => n.startsWith('secuencia_seguimiento'));
  assert.deepEqual((await nombres(L)).sort(), ['secuencia_seguimiento_escribir', 'secuencia_seguimiento_mandar', 'secuencia_seguimientos']);
  assert.deepEqual(await nombres(P), []);
  const usar = async (name, args) => { const r = await L('tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : r.structuredContent; };
  await base([lia.id]);
  const [noe, oto, pia] = [await contacto(lia, 'Noe'), await contacto(lia, 'Oto'), await contacto(lia, 'Pia')];
  const s = await armar(lia, [noe, oto, pia]);
  // Oto abrió tres veces con horas en el medio; Pía, dos seguidas (puede ser su programa de correo).
  const abrio = (c, veces, min) => enLaBase(`UPDATE sec_envios SET aperturas = ${veces}, abierto_at = '${new Date(Date.now() - min * 60_000).toISOString()}', apertura_at = '${new Date().toISOString()}' WHERE tanda_id = ${s.id} AND contact_id = ${c.id}`);
  abrio(oto, 3, 120); abrio(pia, 2, 5);
  await mirar(mailsA(noe)[0]);
  await correr(futuro);
  const hay = (await usar('secuencia_seguimientos', {})).seguimientos;
  assert.deepEqual(hay.map((y) => [y.contact_id, y.senal]).sort((a, b) => a[0] - b[0]), [[noe.id, 'catalogo'], [oto.id, 'aperturas']]);
  assert.match(hay.find((y) => y.contact_id === oto.id).que_hizo, /abrió el mail 3 veces \(estimado\)/);
  const x = hay.find((y) => y.contact_id === noe.id);
  assert.equal((await usar('secuencia_seguimiento_escribir', { tarea: x.tarea, texto: 'Hola Noe, ¿te muestro algo?' })).texto, 'Hola Noe, ¿te muestro algo?');
  assert.equal((await usar('secuencia_seguimiento_mandar', { tarea: x.tarea })).ok, true);
  assert.equal(cuerpo(mailsA(noe)[1]).trim(), 'Hola Noe, ¿te muestro algo?');
});
