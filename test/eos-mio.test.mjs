// EOS, lo de cada uno (eosMio.ts, eosTareas.ts, eosFalta.ts, eosAgendar.ts, eosMail.ts; docs/EOS.md): qué ve y qué le falta a cada
// persona, los recordatorios unidos a sus Tareas, agendar un uno a uno y los avisos. Contra `wrangler dev`, con un Google simulado
// en el puerto 8799 (las claves de .dev.vars las genera `node test/gmail-dev-vars.mjs`). Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, instanteAr, lunesDe, sumarDias } from '../src/eosReglas.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body, user, extra = {}) {
  const res = await fetch(`${BASE}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { 'x-dev-user': user.email } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }).then((r) => ({ email: `${n}.${RUN}@formas.ar`, id: r.id ?? r.user?.id }));
const hoy = diaAr(Date.now());
let ana, beto, caro, dani, dir, ventas, H, hayGoogle;
const mio = async (u) => (await ok('GET', '/eos/mio', undefined, u)).equipos;
const suyo = async (u, id) => (await mio(u)).find((e) => e.id === id);
const tarea = (id, u) => ok('GET', `/activities/${id}`, undefined, u);

// Google: los calendarios de cada uno, lo que se crea o se mueve, y los mails que salen.
const calendario = {}, creados = [], movidos = [], mails = [];
let server, calendarioCaido = false;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x'), send = (b, st = 200) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    const de = /^Bearer tok:([^:]+):/.exec(req.headers.authorization ?? '')?.[1];
    if (url.pathname === '/token') { const claims = JSON.parse(Buffer.from(new URLSearchParams(body).get('assertion').split('.')[1], 'base64url').toString()); return send({ access_token: `tok:${claims.sub}:${claims.scope}`, expires_in: 3600 }); }
    if (url.pathname === '/gmail/v1/users/me/messages/send') { mails.push({ de, raw: Buffer.from(JSON.parse(body).raw, 'base64url').toString() }); return send({ id: `s${mails.length}` }); }
    if (url.pathname.startsWith('/calendar/v3/calendars/primary/events')) {
      if (calendarioCaido) return send({ error: { message: 'sin permiso' } }, 403);
      const id = url.pathname.split('/events/')[1];
      if (req.method === 'GET') return send({ items: (calendario[de] ?? []).filter((e) => Date.parse(e.end.dateTime) > Date.parse(url.searchParams.get('timeMin')) && Date.parse(e.start.dateTime) < Date.parse(url.searchParams.get('timeMax'))) });
      const b = JSON.parse(body);
      if (req.method === 'PATCH') { const e = (calendario[de] ?? []).find((x) => x.id === id); if (!e) return send({ error: { message: 'no está' } }, 404); Object.assign(e, b); movidos.push({ de, id, b }); return send(e); }
      const e = { ...b, id: `ev${RUN}${creados.length}`, status: 'confirmed', htmlLink: `https://calendar.google.com/event?eid=${creados.length}` };
      creados.push({ de, b, query: Object.fromEntries(url.searchParams) });
      (calendario[de] ??= []).push(e);
      return send(e);
    }
    send({}, 404);
  });
  await new Promise((r) => server.listen(8799, r));
  [ana, beto, caro, dani] = await Promise.all([usuario('ana'), usuario('beto'), usuario('caro'), usuario('dani')]);
  dir = (await ok('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id], dia: 1, hora: '10:00' })).id;
  ventas = (await ok('POST', '/eos/equipos', { nombre: `Ventas ${RUN}`, lider_id: beto.id, miembros: [beto.id, caro.id], dia: 3, hora: '11:00', padre_id: dir })).id;
  H = { authorization: `Bearer ${(await ok('POST', '/tokens', { name: `EOS ${RUN}`, source: 'api' })).token}` };
  hayGoogle = (await ok('GET', '/hooks/avisos', undefined, undefined, H)).has_credentials;
});
after(() => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); server.close(); });

test('cada uno ve lo suyo de todos sus equipos, y las rocas de la empresa solo quien está en Dirección', async () => {
  const num = (await ok('POST', `/eos/equipos/${dir}/numeros`, { nombre: 'Cobranza', duenio_id: beto.id, meta: 10 }, ana)).id;
  await ok('POST', `/eos/equipos/${dir}/numeros`, { nombre: 'De Ana', duenio_id: ana.id, meta: 5 }, ana);
  await ok('POST', `/eos/equipos/${dir}/rocas`, { titulo: `Roca reservada ${RUN}`, empresa: true, duenio_id: beto.id, vence: sumarDias(hoy, 60), hitos: [{ titulo: 'Primer hito', vence: hoy }] }, ana);
  await ok('POST', `/eos/equipos/${dir}/todos`, { titulo: 'Hoy', vence: hoy, duenio_id: beto.id }, ana);
  await ok('POST', `/eos/equipos/${dir}/todos`, { titulo: 'Más adelante', vence: sumarDias(hoy, 20), duenio_id: beto.id }, ana);
  await ok('POST', `/eos/equipos/${ventas}/todos`, { titulo: 'De ventas', vence: hoy, duenio_id: caro.id }, beto);
  await ok('POST', `/eos/equipos/${ventas}/uno`, { titulo: 'Entre ellos', a_id: beto.id, b_id: caro.id }, beto);

  const b = await suyo(beto, dir);
  assert.deepEqual([b.todos.map((t) => t.titulo), b.numeros.map((n) => n.nombre), b.rocas.length], [['Hoy', 'Más adelante'], ['Cobranza'], 1]);
  assert.deepEqual([b.falta.todos.length, b.falta.hitos.length], [1, 1], 'hasta la próxima reunión');
  assert.deepEqual(b.resumen.rocas, [1, 1]);
  assert.deepEqual((await mio(beto)).map((e) => e.id), [dir, ventas], 'Dirección primero');
  assert.equal((await suyo(beto, ventas)).uno.length, 1);

  const c = await mio(caro);
  assert.deepEqual(c.map((e) => e.id), [ventas]);
  assert.ok(!JSON.stringify(c).includes('reservada') && !JSON.stringify(c).includes('Cobranza'));
  assert.ok(!JSON.stringify(await suyo(beto, ventas)).includes('reservada'), 'ni en el otro equipo de quien está en Dirección');
  assert.deepEqual(await mio(dani), []);
  assert.deepEqual(await mio(undefined), [], 'un administrador que no participa no ve nada');
  assert.equal((await ok('GET', '/eos/mio/falta', undefined, dani)).cuantos, 0);

  // El numerito: lo que vence hoy. El número suelto, cuando ya se puede cargar.
  const antes = (await ok('GET', '/eos/mio/falta', undefined, beto)).cuantos;
  assert.ok(antes >= 2, String(antes));
  await ok('PATCH', `/eos/todos/${b.todos[0].id}`, { hecho: true }, beto);
  await ok('PUT', `/eos/numeros/${num}/valor`, { valor: 12 }, beto);
  const queda = (await ok('GET', '/eos/mio/falta', undefined, beto)).cuantos;
  assert.equal(queda, antes - 1 - ((await suyo(beto, dir)).falta.numeros.length < b.falta.numeros.length ? 1 : 0));
});

test('la pregunta de la semana la elige quien lidera, y la respuesta queda en asuntos', async () => {
  assert.equal((await api('PATCH', `/eos/equipos/${ventas}`, { pregunta: '¿Qué te traba?' }, caro)).status, 403);
  await ok('PATCH', `/eos/equipos/${ventas}`, { pregunta: '¿Qué te traba?' }, beto);
  const antes = await suyo(caro, ventas);
  assert.deepEqual([antes.pregunta, antes.contestada], ['¿Qué te traba?', false]);
  await ok('POST', `/eos/equipos/${ventas}/asuntos`, { titulo: 'Faltan muestras', origen: 'pregunta' }, caro);
  assert.equal((await suyo(caro, ventas)).contestada, true);
  assert.equal((await suyo(beto, ventas)).contestada, false, 'cada uno la suya');
});

test('«A mis recordatorios»: solo lo propio, y la tarea y el to-do van juntos', async () => {
  const id = (await ok('POST', `/eos/equipos/${dir}/todos`, { titulo: 'Llamar al banco', vence: sumarDias(hoy, 3), duenio_id: beto.id }, ana)).id;
  const ver = async () => (await ok('GET', `/eos/equipos/${dir}`, undefined, ana)).todos.find((t) => t.id === id);
  assert.equal((await api('POST', `/eos/todos/${id}/recordar`, {}, ana)).status, 403, 'nadie se lo pone a otro, ni quien lidera');
  assert.equal((await api('POST', `/eos/todos/${id}/recordar`, {}, caro)).status, 404);
  const t = (await ok('POST', `/eos/todos/${id}/recordar`, {}, beto)).tarea_id;
  let a = await tarea(t, beto);
  assert.deepEqual([a.subject, a.owner_id, a.due_at, a.status], ['Llamar al banco', beto.id, `${sumarDias(hoy, 3)}T12:00:00.000Z`, 'NOT_STARTED']);
  assert.match(a.body, new RegExp(`/eos\\?e=${dir}&t=todos`));
  assert.equal((await ok('POST', `/eos/todos/${id}/recordar`, {}, beto)).tarea_id, t, 'otra vez no la repite');
  // De EOS a la tarea.
  await ok('PATCH', `/eos/todos/${id}`, { titulo: 'Llamar al banco y al contador', vence: sumarDias(hoy, 5) }, ana);
  a = await tarea(t, beto);
  assert.deepEqual([a.subject, a.due_at], ['Llamar al banco y al contador', `${sumarDias(hoy, 5)}T12:00:00.000Z`]);
  await ok('PATCH', `/eos/todos/${id}`, { hecho: true }, beto);
  assert.equal((await tarea(t, beto)).status, 'COMPLETED');
  await ok('PATCH', `/eos/todos/${id}`, { hecho: false }, beto);
  assert.equal((await tarea(t, beto)).status, 'NOT_STARTED');
  // De la tarea a EOS, con su línea en el historial.
  await ok('PATCH', `/activities/${t}`, { status: 'COMPLETED' }, beto);
  assert.ok((await ver()).hecho_at);
  await ok('PATCH', `/activities/${t}`, { status: 'NOT_STARTED' }, beto);
  assert.equal((await ver()).hecho_at, null);
  // Quien la borra de Tareas la puede volver a sumar; si pasa a otra persona, se saca.
  await ok('PATCH', `/activities/${t}`, { archived: true }, beto);
  assert.equal((await ver()).tarea_id, null);
  assert.equal((await ok('POST', `/eos/todos/${id}/recordar`, {}, beto)).tarea_id, t);
  assert.equal((await ver()).tarea_id, t);
  await ok('PATCH', `/eos/todos/${id}`, { duenio_id: ana.id }, ana);
  assert.deepEqual([(await ver()).tarea_id, !!(await tarea(t, beto)).archived], [null, true]);
  const otra = (await ok('POST', `/eos/todos/${id}/recordar`, {}, ana)).tarea_id;
  assert.notEqual(otra, t, 'cada persona tiene la suya');
  await ok('POST', `/eos/todos/${id}/recordar`, { recordar: false }, ana);
  assert.equal(!!(await tarea(otra, ana)).archived, true);
  // Un hito: su tarea no nombra la roca, que puede ser de la empresa.
  const roca = (await suyo(beto, dir)).rocas[0], h = roca.hitos[0];
  assert.equal((await api('POST', `/eos/hitos/${h.id}/recordar`, {}, ana)).status, 403);
  const th = await tarea((await ok('POST', `/eos/hitos/${h.id}/recordar`, {}, beto)).tarea_id, beto);
  assert.ok(th.subject === 'Primer hito' && !th.body.includes('reservada'));
  await ok('PATCH', `/activities/${th.id}`, { status: 'COMPLETED' }, beto);
  assert.ok((await suyo(beto, dir)).rocas[0].hitos[0].hecho_at);
  await ok('PATCH', `/eos/hitos/${h.id}`, { hecho: false }, beto);
  await ok('PATCH', `/eos/rocas/${roca.id}`, { estado: 'hecha' }, ana);
  assert.equal(!!(await tarea(th.id, beto)).archived, true, 'al cerrar la roca se saca lo que quedó');
});

test('quien sale del equipo pierde sus recordatorios de EOS', async () => {
  const id = (await ok('POST', `/eos/equipos/${ventas}/todos`, { titulo: 'Se va', vence: hoy, duenio_id: caro.id }, beto)).id, t = (await ok('POST', `/eos/todos/${id}/recordar`, {}, caro)).tarea_id;
  await ok('PATCH', `/eos/equipos/${ventas}`, { miembros: [beto.id] }, beto);
  assert.equal(!!(await tarea(t, caro)).archived, true);
  assert.equal((await ok('GET', `/eos/equipos/${ventas}`, undefined, beto)).todos.find((x) => x.id === id).duenio_id, null);
  await ok('PATCH', `/eos/equipos/${ventas}`, { miembros: [beto.id, caro.id] }, beto);
});

test('«Agendar»: horarios libres de los dos, y nada se agenda sin elegir', async (t) => {
  if (!hayGoogle) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const id = (await ok('POST', `/eos/equipos/${dir}/uno`, { titulo: 'Presupuesto', a_id: ana.id, b_id: beto.id }, ana)).id;
  assert.equal((await api('GET', `/eos/uno/${id}/horarios`, undefined, caro)).status, 404);
  const a = (await ok('GET', `/eos/uno/${id}/horarios`, undefined, ana)).horarios;
  assert.ok(a.length > 1 && a.length <= 4, JSON.stringify(a));
  for (const h of a) { const v = new Date(Date.parse(h) - 3 * 3600_000); assert.ok(v.getUTCHours() >= 9 && v.getUTCHours() < 18 && v.getUTCDay() >= 1 && v.getUTCDay() <= 5, h); }
  // Ocupado para la otra persona: no se ofrece. Lo que rechazó o dejó como disponible no cuenta.
  const bloque = (h, extra = {}) => ({ id: `x${Math.random()}`, status: 'confirmed', start: { dateTime: h }, end: { dateTime: new Date(Date.parse(h) + 30 * 60_000).toISOString() }, ...extra });
  calendario[beto.email] = [bloque(a[0]), bloque(a[1], { transparency: 'transparent' })];
  const b = (await ok('GET', `/eos/uno/${id}/horarios`, undefined, ana)).horarios;
  assert.ok(!b.includes(a[0]) && b.includes(a[1]), JSON.stringify([a, b]));
  assert.equal(creados.length, 0);
  assert.equal((await api('POST', `/eos/uno/${id}/agendar`, { inicio: a[0] }, ana)).status, 409, 'se ocupó');
  assert.equal((await api('POST', `/eos/uno/${id}/agendar`, { inicio: a[1], minutos: 25 }, ana)).status, 400);
  await ok('POST', `/eos/uno/${id}/agendar`, { inicio: a[1], minutos: 30 }, ana);
  const ev = creados[0];
  assert.deepEqual([ev.de, ev.b.attendees, ev.b.visibility, ev.query.sendUpdates, ev.query.conferenceDataVersion], [ana.email, [{ email: beto.email }], 'private', 'all', '1']);
  const u = async () => (await suyo(beto, dir)).uno.find((x) => x.id === id);
  assert.equal((await u()).agendado_at, a[1]);
  // La otra persona la mueve: es la misma reunión, en el calendario de quien la agendó.
  const c = (await ok('GET', `/eos/uno/${id}/horarios`, undefined, beto)).horarios.find((h) => h !== a[1]);
  await ok('POST', `/eos/uno/${id}/agendar`, { inicio: c }, beto);
  assert.deepEqual([creados.length, movidos.length, movidos[0].de, (await u()).agendado_at], [1, 1, ana.email, c]);
  // Sin acceso a un calendario, lo dice y no inventa horarios.
  calendarioCaido = true;
  const r = await ok('GET', `/eos/uno/${id}/horarios`, undefined, ana);
  assert.ok(!r.horarios.length && /Google Calendar/.test(r.error));
  assert.equal((await api('POST', `/eos/uno/${id}/agendar`, { inicio: a[1] }, ana)).status, 502);
  calendarioCaido = false;
  await ok('PATCH', `/eos/uno/${id}`, { resuelto: true }, ana);
  assert.equal((await api('GET', `/eos/uno/${id}/horarios`, undefined, ana)).status, 409);
});

test('lo que falta: a la campanita y al mail de la mañana de cada uno, el día hábil anterior', async (t) => {
  if (!hayGoogle) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  // Dos años adelante, sin feriados cargados: un viernes, con la reunión el lunes.
  const lunes = lunesDe(sumarDias(hoy, 730 + Number.parseInt(RUN.slice(-3), 36) % 700)), viernes = sumarDias(lunes, -3), alas = (d, h) => new Date(instanteAr(d, h)).toISOString();
  const pend = (await ok('POST', `/eos/equipos/${dir}/todos`, { titulo: `Pendiente ${RUN}`, vence: hoy, duenio_id: beto.id }, ana)).id;
  const avisos = (u) => JSON.parse(enLaBase(`SELECT detalle FROM avisos WHERE kind = 'eos_falta' AND user_id = ${u.id} ORDER BY id`))[0].results.map((x) => x.detalle);
  const correr = (d, h) => ok('POST', `/hooks/eos/avisos?ahora=${alas(d, h)}`, undefined, undefined, H);
  await correr(viernes, '07:30');
  assert.deepEqual(avisos(beto), [], 'antes de las 8, nada');
  await correr(viernes, '08:10');
  await correr(viernes, '08:20');
  const deBeto = avisos(beto);
  assert.equal(deBeto.length, 1, 'una sola vez');
  assert.match(deBeto[0], new RegExp(`^Dirección ${RUN}, el lunes .* a las 10:00: \\d+ to-do`));
  assert.ok(!/número/.test(deBeto[0]), 'la semana todavía no cerró');
  assert.ok(!avisos(ana).some((x) => x.includes('Pendiente')), 'a quien lidera no le llega lo de los demás');
  await correr(lunes, '08:10');
  assert.match(avisos(beto)[1], /hoy a las 10:00: 1 número\.$/, 'ese día, solo el número vacío');
  // El mail de la mañana, aunque no tenga tareas: uno solo, con lo de EOS.
  await ok('PATCH', `/users/${beto.id}`, { avisos_mail: true });
  await ok('PUT', '/hooks/avisos', { enabled: true, hora: 8 }, undefined, H);
  mails.length = 0;
  await ok('POST', `/hooks/avisos/enviar?resumen=1&ahora=${alas(viernes, '08:30')}`, undefined, undefined, H);
  const m = mails.filter((x) => x.raw.includes(`<${beto.email}>`));
  assert.equal(m.length, 1);
  assert.match(texto(m[0].raw), new RegExp(`Para la reunión de EOS[\\s\\S]*Pendiente ${RUN}[\\s\\S]*\\?eos=1`));
  await ok('PATCH', `/users/${beto.id}`, { avisos_mail: false });
  await ok('PATCH', `/eos/todos/${pend}`, { hecho: true }, beto);
});

const texto = (raw) => raw.split(/--fcrm\w+/).map((p) => { const [head, ...rest] = p.split('\r\n\r\n'); return /base64/.test(head) ? Buffer.from(rest.join('').replace(/\s+/g, ''), 'base64').toString() : ''; }).join('\n');

test('el resumen de la reunión por mail: a cada uno el suyo, una vez, sin la nota hasta que cargaron todos', async (t) => {
  if (!hayGoogle) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const r = (await ok('POST', `/eos/equipos/${ventas}/reunion`, { asistencia: { [beto.id]: 'presente', [caro.id]: 'presente' } }, beto)).id;
  const asu = (await ok('POST', `/eos/equipos/${ventas}/asuntos`, { titulo: 'Precio viejo en la web' }, beto)).id;
  await ok('PATCH', `/eos/asuntos/${asu}`, { resuelto: true, solucion: 'Se actualiza los lunes' }, beto);
  await ok('POST', `/eos/equipos/${ventas}/todos`, { titulo: 'Actualizar la lista', duenio_id: caro.id, asunto_id: asu }, beto);
  await ok('POST', `/eos/reuniones/${r}/terminar`, { cascada: 'Cambian los precios' }, beto);
  mails.length = 0;
  const de = (u) => mails.filter((x) => x.raw.includes(`<${u.email}>`)).map((x) => texto(x.raw));
  const correr = (min) => ok('POST', `/hooks/eos/avisos?ahora=${new Date(Date.now() + min * 60_000).toISOString()}`, undefined, undefined, H);
  await correr(1);
  assert.equal(de(caro).length, 0, 'recién a los 15 minutos');
  const clave = (await ok('GET', `/eos/equipos/${ventas}/reuniones`, undefined, beto)).reuniones[0].nota_clave;
  await ok('POST', `/eos/nota/${clave}`, { nota: 9, motivo: 'Empezamos tarde' }, beto);
  await correr(20);
  await correr(30);
  assert.deepEqual([de(beto).length, de(caro).length, de(ana).length, de(dani).length], [1, 1, 0, 0]);
  const [c] = de(caro), [b] = de(beto);
  for (const x of ['Tus to-dos', 'Actualizar la lista', 'Precio viejo en la web', 'Se actualiza los lunes', 'Cambian los precios', `/nota/${clave}`]) assert.ok(c.includes(x), x);
  assert.ok(!b.includes('/nota/') && !b.includes('Empezamos tarde') && !/Nota/.test(c), 'la nota y los motivos no van hasta que cargan todos');
  assert.match(b, /Los to-dos de los demás[\s\S]*Actualizar la lista/);
});
