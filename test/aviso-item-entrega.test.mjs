// Qué producto cambió de día y cómo quedaron los demás, en los avisos de entrega (itemsEntrega.ts, 22/12/2026): mover un solo
// producto decía «La entrega pasó del… al…», como si se hubiera movido el pedido entero. Mails contra un Google simulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let como = null;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => enLaBase(command);
const q = (v) => (v == null ? 'NULL' : `'${v}'`);

const sent = [];
let server, antes, vende, H, conMail;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/token') return send({ access_token: 'tok', expires_in: 3600 });
    if (req.url === '/gmail/v1/users/me/messages/send') { sent.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return send({ id: `s${sent.length}` }); }
    if (req.url.startsWith('/gmail/v1/users/me/messages')) return send({ messages: [] });
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(8799, r));
  antes = (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  vende = (await call('POST', '/users', { email: `vende.ie.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' })).data;
  H = { authorization: `Bearer ${(await call('POST', '/tokens', { name: `IE ${RUN}`, source: 'api' })).data.token}` };
  conMail = (await call('GET', '/hooks/avisos', undefined, H)).data.has_credentials;
  if (conMail) { await call('PUT', '/hooks/avisos', { enabled: true }, H); await mails(); }
});
after(async () => { como = null; if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); server.close(); });
const decode = (raw) => ({ asunto: Buffer.from(raw.match(/^Subject: =\?UTF-8\?B\?([^?]*)/im)?.[1] ?? '', 'base64').toString() || raw.match(/^Subject: (.*)$/im)?.[1],
  cuerpo: raw.split(/--fcrm\w+/).map((part) => { const [head, ...rest] = part.split('\r\n\r\n'); return /base64/.test(head) ? Buffer.from(rest.join('').replace(/\s+/g, ''), 'base64').toString() : ''; }).join('\n') });
async function mails() { sent.length = 0; await call('POST', '/hooks/avisos/enviar', undefined, H); return sent.filter((m) => m.includes(`<${vende.email}>`)).map(decode); }

let n = 0;
async function armar(arts) {
  const k = `ie-${RUN}-${++n}`;
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido ${k}`, unidad_de_negocio: 'CORPORATE', hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-03-01', fecha_entrega_real: '2027-03-10', owner_id: vende.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.fecha_entrega_real', '2027-03-10') WHERE id = ${p.id};
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado, entrega_real) VALUES ('${k}', ${p.id}, '${k}', 1, 'PDV', '${k}', 'Cliente ${k}', 'CORPORATE', 'pedido al proveedor', '2027-03-10');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, entrega_real, cantidad, orden, talle, grupo_talle) VALUES ${arts.map((a, i) =>
    `('${k}-${i}', ${p.id}, '${k}', 0, '${a.nombre}', 'CORPORATE', '${a.estado ?? 'pedido al proveedor'}', ${q(a.fecha ?? '2027-03-10')}, ${a.cantidad ?? 50}, ${i}, ${q(a.talle)}, ${q(a.grupo)})`).join(', ')}`);
  return { id: p.id, ids: arts.map((_, i) => `${k}-${i}`), pdv: k };
}
const poner = async (tarea, valor) => { const r = await call('PATCH', `/produccion/${tarea}`, { campo: 'entrega_real', valor }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const campanita = async (id, kind = 'entrega_fecha') => { como = vende.email; const r = (await call('GET', '/notificaciones?limite=100')).data.items.filter((x) => x.kind === kind && x.record_id === id).map((x) => x.texto); como = null; return r; };
const dos = [{ nombre: 'Chomba Azul - Zecat' }, { nombre: 'Gorro Negro - Zecat' }];

test('cambia un producto: el aviso lo nombra y dice cómo quedó el otro', async (t) => {
  const x = await armar(dos);
  await poner(x.ids[0], '2027-03-17');
  assert.match((await campanita(x.id))[0], /^Chomba Azul pasó del miércoles 10\/3 al miércoles 17\/3 · Sigue igual: 50 Gorro Negro - Zecat: miércoles 10\/3 · en Producción/);
  if (!conMail) return t.diagnostic('sin GOOGLE_SA_JSON de prueba: no se miran los mails');
  const [m] = await mails();
  assert.match(m.asunto, /^Cambió la fecha de entrega de un producto de Pedido .*: del mié 10\/3 al mié 17\/3$/);
  assert.match(m.cuerpo, /Chomba Azul pasó del miércoles 10\/3 al miércoles 17\/3/);
  assert.match(m.cuerpo, /El resto del pedido sigue igual/);
  assert.match(m.cuerpo, /Gorro Negro - Zecat<br><span[^>]*>50 unidades · miércoles 10\/3/);
  assert.doesNotMatch(m.cuerpo, /La entrega pasó/i);
  assert.doesNotMatch(m.cuerpo, /border-left/);
});

test('cambian todos juntos, o el único que tiene: sigue hablando de la entrega', async () => {
  const x = await armar(dos);
  await call('POST', '/cronograma/mover', { ids: x.ids, tipo: 'entrega', fecha: '2027-03-18' });
  assert.match((await campanita(x.id))[0], /^La entrega pasó del miércoles 10\/3 al jueves 18\/3 · en el Cronograma/);
  // Con el otro ya entregado, lo que se mueve es lo que falta.
  const y = await armar([dos[0], { ...dos[1], estado: 'entregados' }]);
  await poner(y.ids[0], '2027-03-18');
  assert.match((await campanita(y.id))[0], /^Lo que falta entregar pasó del miércoles 10\/3 al jueves 18\/3/);
  if (conMail) assert.match((await mails())[0].cuerpo, /La entrega pasó del miércoles 10\/3 al jueves 18\/3/);
});

test('los talles de una prenda son un producto; varios productos se cuentan', async () => {
  const x = await armar([{ nombre: 'Remera S', talle: 'S', grupo: 'g' }, { nombre: 'Remera M', talle: 'M', grupo: 'g' }, { nombre: 'Taza' }, { nombre: 'Lapicera' }]);
  await call('PATCH', '/produccion/grupo', { tareas: x.ids.slice(0, 2), campo: 'entrega_real', valor: '2027-03-19' });
  assert.match((await campanita(x.id))[0], /^Remera \(S, M\) pasó del .* al viernes 19\/3 · Sigue igual: 50 Taza: miércoles 10\/3; 50 Lapicera: miércoles 10\/3/);
  const y = await armar([{ nombre: 'Taza' }, { nombre: 'Lapicera' }, { nombre: 'Cuaderno' }]);
  await call('POST', '/produccion/lote', { tareas: y.ids.slice(0, 2), campo: 'entrega_real', valor: '2027-03-19' });
  assert.match((await campanita(y.id))[0], /^2 de los 3 productos pasaron del miércoles 10\/3 al viernes 19\/3 · 50 Taza; 50 Lapicera · Sigue igual: 50 Cuaderno: miércoles 10\/3/);
  if (conMail) await mails();
});

test('dos cambios seguidos antes del mail son un solo bloque, con cómo quedó cada uno; si vuelve a como estaba, no sale', async (t) => {
  if (!conMail) return t.diagnostic('sin GOOGLE_SA_JSON de prueba');
  const x = await armar([...dos, { nombre: 'Taza' }]);
  await poner(x.ids[0], '2027-03-24');
  await poner(x.ids[1], '2027-03-22');   // no mueve la fecha del pedido: no tiene aviso propio, pero el mail lo cuenta
  let ms = await mails();
  assert.equal(ms.length, 1);
  assert.match(ms[0].cuerpo, /Cambió la fecha de 2 de los 3 productos/);
  assert.match(ms[0].cuerpo, /Chomba Azul - Zecat<br><span[^>]*>50 unidades · pasó del miércoles 10\/3 al miércoles 24\/3/);
  assert.match(ms[0].cuerpo, /Gorro Negro - Zecat<br><span[^>]*>50 unidades · pasó del miércoles 10\/3 al lunes 22\/3/);
  assert.match(ms[0].cuerpo, /Taza<br><span[^>]*>50 unidades · miércoles 10\/3/);
  const y = await armar(dos);
  await poner(y.ids[0], '2027-03-24'); await poner(y.ids[0], '2027-03-10');
  ms = await mails();
  assert.equal(ms.length, 0, 'volvió a como estaba');
});

test('queda colgado un producto: dice cuál y el día de los demás', async () => {
  const x = await armar(dos);
  const r = await call('POST', '/cronograma/colgar', { ids: [x.ids[0]], tipo: 'entrega', motivo: 'Falta el color' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match((await campanita(x.id, 'entrega_colgada'))[0], /^La entrega de Chomba Azul del miércoles 10\/3 quedó colgada/);
  if (!conMail) return;
  const [m] = await mails();
  assert.match(m.cuerpo, /La entrega de Chomba Azul, del miércoles 10\/3, quedó colgada/);
  assert.match(m.cuerpo, /Gorro Negro - Zecat<br><span[^>]*>50 unidades · miércoles 10\/3/);
});

test('un kit se entrega armado: su pieza no se cuenta aparte, y si se mueve ella, se mueve el kit', async () => {
  const x = await armar([{ nombre: 'Kit bienvenida' }, { nombre: 'Pieza del kit' }, { nombre: 'Taza' }]);
  sql(`UPDATE produccion SET kit_task = '${x.ids[0]}' WHERE task_id = '${x.ids[1]}'`);
  await call('POST', '/produccion/lote', { tareas: x.ids.slice(0, 2), campo: 'entrega_real', valor: '2027-03-19' });
  const [uno] = await campanita(x.id);
  assert.match(uno, /^Kit bienvenida pasó del miércoles 10\/3 al viernes 19\/3 · Sigue igual: 50 Taza/);
  assert.doesNotMatch(uno, /Pieza/);
  await poner(x.ids[1], '2027-03-24');
  assert.match((await campanita(x.id))[0], /^Kit bienvenida pasó del viernes 19\/3 al miércoles 24\/3/);
  if (conMail) await mails();
});
