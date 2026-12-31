// La grabación de la reunión de EOS y el repaso de Claude (eosRepaso.ts, docs/EOS.md): quién graba, qué pasa con el audio, qué
// propuestas valen, quién las ve y qué se borra. ElevenLabs y Claude simulados en el puerto 8797, como las demás. Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, DIAS_TEXTO, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), hoy = diaAr(Date.now()), semana = semanasCerradas(hoy)[0];
async function api(method, path, body, user) {
  const crudo = body instanceof Uint8Array;
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': crudo ? 'audio/webm' : 'application/json' }), 'x-dev-user': user.email }, body: body === undefined ? undefined : crudo ? body : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const jefe = { email: 'rodrigo.mateus@formaspublicitarias.com' };
const usuario = (n) => ok('POST', '/users', { email: `${n}.rep${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial' }, jefe).then((r) => ({ email: `${n}.rep${RUN}@formas.ar`, id: r.id ?? r.user?.id }));
const cron = (c) => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(c)}`);

// Lo que «dice» cada tramo: la prueba manda el texto como si fuera el audio, y ElevenLabs lo devuelve hablado de a renglones.
const el = { pedidos: [], borrados: [], falla: null }, claude = { pedidos: [], contesta: () => ({ voces: [], definir: [], corregir: [], quedo: [] }) };
const palabras = (texto) => { let t = 0; return texto.split('\n').filter(Boolean).flatMap((r) => { const [voz, dice] = r.split(': '); return dice.split(' ').map((w) => ({ text: w, start: (t += 0.4), end: t + 0.3, type: 'word', speaker_id: `speaker_${voz}` })); }); };
let server, ana, beto, caro, dani, eq;
before(async () => {
  server = http.createServer(async (req, res) => {
    const partes = [];
    for await (const ch of req) partes.push(ch);
    const body = Buffer.concat(partes).toString();
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/elevenlabs/v1/speech-to-text')) {
      if (req.method === 'DELETE') { el.borrados.push(req.url.split('/').pop()); return res.end('{}'); }
      if (el.falla) { res.statusCode = el.falla[0]; return res.end(JSON.stringify(el.falla[1])); }
      const campo = (n) => body.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)`))?.[1], audio = body.match(/name="file"[^]*?\r\n\r\n([^]*?)\r\n--/)[1];
      el.pedidos.push({ clave: req.headers['xi-api-key'], modelo: campo('model_id'), idioma: campo('language_code'), voces: campo('num_speakers'), audio });
      return res.end(JSON.stringify({ language_code: 'es', words: palabras(audio), transcription_id: `tr${el.pedidos.length}` }));
    }
    if (!req.url.startsWith('/anthropic/v1/messages')) { res.statusCode = 404; return res.end('{}'); }
    const p = JSON.parse(body);
    claude.pedidos.push(p.messages[0].content);
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(claude.contesta(p.messages[0].content)) }] }));
  });
  await new Promise((r) => server.listen(8797, r));
  [ana, beto, caro, dani] = [await usuario('ana'), await usuario('beto'), await usuario('caro'), await usuario('dani')];
  eq = (await ok('POST', '/eos/equipos', { nombre: `Repaso ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id, caro.id], dia: 1, hora: '12:00', anota_id: beto.id }, jefe)).id;
});
after(() => { server?.close(); enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); });

const ver = (u = ana) => ok('GET', `/eos/equipos/${eq}`, undefined, u);
const reunion = async () => (await ok('POST', `/eos/equipos/${eq}/reunion`, { modo: 'aca', asistencia: { [caro.id]: 'ausente' } }, ana)).id;
const grabar = (r, clave, u = ana) => api('POST', `/eos/reuniones/${r}/grabacion`, { clave, mime: 'audio/webm;codecs=opus' }, u);
const pedazo = (r, tramo, n, texto, u = ana) => api('PUT', `/eos/reuniones/${r}/grabacion/${tramo}/${n}`, new TextEncoder().encode(texto), u);
const cerrar = (r, tramo) => ok('POST', `/eos/reuniones/${r}/grabacion/${tramo}/cerrar`, {}, ana);
const cierre = async (r) => { const { reunion: x } = await ver(); await ok('PATCH', `/eos/reuniones/${r}`, { paso: 6, de: x.paso }, ana); };
const pasos = async (r, u = ana) => { for (let i = 0; i < 8; i++) { const a = await ok('POST', `/eos/reuniones/${r}/repaso`, {}, u); if (a.estado !== 'procesando' || a.espera) return a; } assert.fail('no terminó'); };
const terminar = (r) => ok('POST', `/eos/reuniones/${r}/terminar`, {}, ana);
const A = '0: Entonces cambiamos el horario de corte desde el lunes y alguien tiene que avisar a los clientes grandes\n', B = '1: Sí, y lo de sumar otro proveedor de bolsas lo dejamos para la próxima porque hoy no llegamos a decidirlo\n0: El listado lo mando el quince\n';

test('graba una sola compu: quien conduce, y otra la sigue solo si la primera dejó de dar noticias', async () => {
  const r = await reunion();
  assert.equal((await ver()).puede_grabar, true);
  assert.equal((await grabar(r, 'compu-de-caro', caro)).status, 403, 'no conduce');
  assert.equal((await grabar(r, 'compu-de-dani', dani)).status, 404, 'no participa');
  const t1 = (await grabar(r, 'compu-de-ana')).data.tramo;
  assert.equal((await grabar(r, 'compu-de-beto', beto)).status, 409);
  assert.equal((await pedazo(r, t1, 0, 'x')).status, 200);
  assert.equal((await pedazo(r, t1, 999, 'x')).status, 400);
  assert.equal((await api('PUT', `/eos/reuniones/${r}/grabacion/${t1}/1`, new Uint8Array(0), ana)).status, 400);
  // Que se graba lo ven todos los del equipo, aunque no hayan ido; y lo pausa cualquiera.
  assert.deepEqual([(await ver(caro)).reunion.grabacion.estado, (await ver(caro)).reunion.grabacion.mia], ['grabando', false]);
  assert.ok((await ok('GET', `/eos/equipos/${eq}/pulso`, undefined, beto)).graba_at);
  await ok('POST', `/eos/reuniones/${r}/grabacion/pausar`, {}, beto);
  assert.equal((await ver()).reunion.grabacion.estado, 'pausada');
  const t2 = (await grabar(r, 'compu-de-ana')).data.tramo;
  assert.notEqual(t1, t2);
  assert.equal((await pedazo(r, t1, 1, 'x')).status, 409, 'el tramo de antes de la pausa ya se cerró');
  enLaBase(`UPDATE eos_grabaciones SET ultimo_at = '${new Date(Date.now() - 90_000).toISOString()}' WHERE reunion_id = ${r}`);
  assert.equal((await grabar(r, 'compu-de-beto', beto)).status, 200, 'hace más de un minuto que no llega nada');
  assert.equal((await pedazo(r, t2, 0, 'x')).status, 409);
  await ok('PATCH', `/eos/reuniones/${r}`, { pausa: true }, ana);
  assert.equal((await grabar(r, 'compu-de-beto', beto)).status, 409, 'con la reunión en pausa no se graba');
  await ok('PATCH', `/eos/reuniones/${r}`, { pausa: false }, ana);
  await ok('DELETE', `/eos/reuniones/${r}`, undefined, ana);
  assert.equal(JSON.parse(enLaBase(`SELECT COUNT(*) AS n FROM eos_tramos WHERE reunion_id = ${r}`))[0].results[0].n, 0, 'cancelar la reunión borra lo grabado');
});

test('el repaso: pasa a texto y borra el audio, propone solo lo que vale, y cada cosa se agrega como a mano', async () => {
  const todo = (await ok('POST', `/eos/equipos/${eq}/todos`, { titulo: 'Mandar el listado', duenio_id: beto.id, vence: sumarDias(hoy, 18) }, ana)).id;
  const num = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'Reclamos', duenio_id: beto.id, meta: 4, regla: 'max' }, ana)).id;
  await ok('PUT', `/eos/numeros/${num}/valor`, { valor: 3 }, beto);
  const r = await reunion(), t1 = (await grabar(r, 'compu-de-ana')).data.tramo;
  await pedazo(r, t1, 1, A.slice(40)); await pedazo(r, t1, 0, A.slice(0, 40));   // llegan en cualquier orden
  await cerrar(r, t1);
  assert.equal((await ok('POST', `/eos/reuniones/${r}/repaso`, {}, ana)).estado, 'grabando', 'mientras se graba solo se adelanta el texto');
  assert.equal(el.pedidos.length, 1);
  assert.deepEqual({ ...el.pedidos[0], audio: '' }, { clave: 'prueba', modelo: 'scribe_v3', idioma: 'es', voces: '3', audio: '' });
  assert.equal(el.pedidos[0].audio, A, 'los pedazos, juntos y en orden');
  assert.deepEqual(el.borrados, ['tr1'], 'en ElevenLabs no queda copia');
  const t2 = (await grabar(r, 'compu-de-ana')).data.tramo;
  await pedazo(r, t2, 0, B); await cerrar(r, t2);
  claude.contesta = () => ({
    voces: [{ voz: '1A', persona_id: ana.id }, { voz: '2B', persona_id: dani.id }, { voz: '9Z', persona_id: beto.id }],
    definir: [
      { tipo: 'todo', titulo: 'Avisar el nuevo horario de corte', detalle: 'Nadie quedó en avisar.', persona_id: ana.id, otra_persona_id: 0, vence: sumarDias(hoy, 3), lineas: [0] },
      { tipo: 'asunto', titulo: 'Decidir si sumamos otro proveedor', detalle: 'Pasaron de tema.', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [1, 1] },
      { tipo: 'uno', titulo: 'Cómo avisar las demoras', detalle: 'Lo ven aparte.', persona_id: ana.id, otra_persona_id: beto.id, vence: '', lineas: [2] },
      // Estas no pasan: nadie lo dijo, y alguien de otro equipo queda sin responsable.
      { tipo: 'asunto', titulo: 'Inventado', detalle: '', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [50] },
      { tipo: 'todo', titulo: 'De otra persona', detalle: '', persona_id: dani.id, otra_persona_id: 0, vence: '2001-01-01', lineas: [0] },
    ],
    corregir: [
      { cosa: 'todo', id: todo, campo: 'vence', valor: sumarDias(hoy, 15), detalle: 'Dijeron el quince.', lineas: [2] },
      { cosa: 'numero', id: num, campo: 'valor', valor: '5', detalle: 'Dijeron cinco.', lineas: [2] },
      { cosa: 'todo', id: 999999, campo: 'vence', valor: hoy, detalle: '', lineas: [2] },
    ],
    quedo: [{ texto: 'El listado', lineas: [2] }],
  });
  await cierre(r);
  assert.equal((await grabar(r, 'compu-de-ana')).status, 409, 'en el cierre no se graba');
  assert.equal((await pasos(r)).estado, 'lista');
  const leyo = claude.pedidos.at(-1);
  for (const x of ['Mandar el listado', 'Reclamos: 3, meta 4', '[0] 0\' 1A: Entonces cambiamos', '[1] 0\' 2B: Sí, y lo de sumar', '[2] 0\' 2A: El listado']) assert.ok(leyo.includes(x), x);
  const rep = await ok('GET', `/eos/reuniones/${r}/repaso`, undefined, beto), de = (t) => rep.propuestas.find((p) => p.titulo === t);
  assert.deepEqual(rep.propuestas.map((p) => p.titulo), ['Avisar el nuevo horario de corte', 'Decidir si sumamos otro proveedor', 'Cómo avisar las demoras', 'De otra persona', 'Mandar el listado', 'Reclamos']);
  assert.deepEqual(de('De otra persona').datos, { duenio_id: null, vence: null });
  assert.equal(de('Avisar el nuevo horario de corte').dicho[0].texto, A.slice(3).trim(), 'lo que se dijo sale del texto, no de Claude');
  assert.deepEqual([de('Avisar el nuevo horario de corte').dicho[0].user_id, de('Decidir si sumamos otro proveedor').dicho[0].user_id], [ana.id, null]);
  assert.deepEqual(rep.quedo, ['El listado']);
  // Quién lo ve: solo quien estuvo.
  for (const p of ['repaso', 'texto']) { assert.equal((await api('GET', `/eos/reuniones/${r}/${p}`, undefined, caro)).status, 403); assert.equal((await api('GET', `/eos/reuniones/${r}/${p}`, undefined, dani)).status, 404); }
  assert.equal((await api('POST', `/eos/propuestas/${rep.propuestas[0].id}`, { hacer: 'agregar' }, caro)).status, 403);
  assert.equal((await ver(caro)).reunion.grabacion.n, null);
  assert.equal((await ok('GET', `/eos/reuniones/${r}/texto`, undefined, beto)).lineas.length, 3);
  // Desde Claude, igual: quien estuvo lee y decide; quien no, no.
  const claudeDe = async (u, name, args) => {
    const { token } = await ok('POST', '/tokens', { name: `Repaso ${RUN}`, source: 'mcp', user_id: u.id }, jefe);
    const t = await (await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text();
    return JSON.parse(t.startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data:')).slice(5)).result;
  };
  const leido = JSON.parse((await claudeDe(beto, 'eos_repaso', { reunion: r, texto: true })).content[0].text);
  assert.deepEqual([leido.propuestas.length, leido.texto[0]], [6, `0' ${ana.id}: ${A.slice(3).trim()}`]);
  assert.equal((await claudeDe(caro, 'eos_repaso', { reunion: r })).isError, true);
  assert.ok(!(await claudeDe(beto, 'eos_repaso_decidir', { propuesta: rep.propuestas[1].id, hacer: 'agregar', titulo: 'Decidir lo del proveedor' })).isError);
  assert.ok((await ver()).asuntos.some((x) => x.titulo === 'Decidir lo del proveedor'));
  assert.ok(!(await claudeDe(beto, 'eos_repaso_decidir', { propuesta: rep.propuestas[1].id, hacer: 'deshacer' })).isError);
  // Agregar, con lo que se le cambie; dos a la vez no lo cargan dos veces.
  const uno = de('Avisar el nuevo horario de corte').id, dos = await Promise.all([ana, beto].map((u) => api('POST', `/eos/propuestas/${uno}`, { hacer: 'agregar', titulo: 'Avisar el horario nuevo', duenio_id: beto.id }, u)));
  assert.deepEqual(dos.map((x) => x.status).sort(), [200, 409]);
  let t = await ver();
  assert.deepEqual(t.todos.filter((x) => x.titulo === 'Avisar el horario nuevo').map((x) => [x.duenio_id, x.vence, x.reunion_id]), [[beto.id, sumarDias(hoy, 3), r]]);
  await ok('POST', `/eos/propuestas/${uno}`, { hacer: 'deshacer' }, ana);
  assert.ok(!(await ver()).todos.some((x) => x.titulo === 'Avisar el horario nuevo'));
  await ok('POST', `/eos/propuestas/${uno}`, { hacer: 'agregar' }, ana);
  assert.equal((await api('POST', `/eos/propuestas/${de('Cómo avisar las demoras').id}`, { hacer: 'agregar', b_id: null }, ana)).status, 400, 'falta con quién');
  await ok('POST', `/eos/propuestas/${de('Cómo avisar las demoras').id}`, { hacer: 'agregar' }, beto);
  await ok('POST', `/eos/propuestas/${de('De otra persona').id}`, { hacer: 'descartar' }, beto);
  await ok('POST', `/eos/propuestas/${de('Mandar el listado').id}`, { hacer: 'agregar' }, ana);
  await ok('POST', `/eos/propuestas/${de('Reclamos').id}`, { hacer: 'agregar' }, ana);
  t = await ver();
  assert.equal(t.uno.filter((x) => x.titulo === 'Cómo avisar las demoras').length, 1);
  assert.equal(t.todos.find((x) => x.id === todo).vence, sumarDias(hoy, 15));
  assert.equal(t.numeros.find((x) => x.id === num).valores[0], 5);
  await ok('POST', `/eos/propuestas/${de('Reclamos').id}`, { hacer: 'deshacer' }, ana);
  assert.equal((await ver()).numeros.find((x) => x.id === num).valores[0], 3, 'vuelve a lo que decía');
  assert.deepEqual(t.reunion.grabacion.n, { pendientes: 1, agregadas: 4, descartadas: 1 });
  // Vuelven para atrás y siguen hablando: el repaso se hace de nuevo sin repetir lo decidido.
  await ok('PATCH', `/eos/reuniones/${r}`, { paso: 5, de: 6 }, ana);
  const t3 = (await grabar(r, 'compu-de-ana')).data.tramo;
  await pedazo(r, t3, 0, '0: Y falta reservar la sala\n'); await cerrar(r, t3);
  claude.contesta = () => ({ voces: [], definir: [{ tipo: 'todo', titulo: 'Reservar la sala', detalle: '', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [3] }, { tipo: 'todo', titulo: 'De otra persona', detalle: '', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [0] }], corregir: [], quedo: [] });
  await cierre(r); await pasos(r);
  assert.ok(claude.pedidos.at(-1).includes('YA DECIDIDO EN EL REPASO'));
  const otra = (await ok('GET', `/eos/reuniones/${r}/repaso`, undefined, ana)).propuestas;
  assert.deepEqual(otra.filter((p) => p.estado === 'pendiente').map((p) => p.titulo).sort(), ['Reclamos', 'Reservar la sala'].slice(1));
  assert.equal(otra.find((p) => p.titulo === 'Reservar la sala').dicho[0].texto, 'Y falta reservar la sala');
  await terminar(r);
  const pasada = (await ok('GET', `/eos/equipos/${eq}/reuniones`, undefined, ana)).reuniones.find((x) => x.id === r);
  assert.equal(pasada.grabacion.hay_texto, true);
  // A los 90 días se borra lo que se habló y lo que no se agregó.
  enLaBase(`UPDATE eos_grabaciones SET iniciada_at = '${new Date(Date.now() - (DIAS_TEXTO + 1) * 864e5).toISOString()}' WHERE reunion_id = ${r}`);
  await cron('5-59/10 * * * *');
  for (let i = 0; i < 40 && (await api('GET', `/eos/reuniones/${r}/texto`, undefined, ana)).status !== 410; i++) await new Promise((z) => setTimeout(z, 250));
  assert.equal((await api('GET', `/eos/reuniones/${r}/texto`, undefined, ana)).status, 410);
  const queda = await ok('GET', `/eos/reuniones/${r}/repaso`, undefined, ana);
  assert.ok(queda.propuestas.every((p) => !p.dicho.length && !p.detalle && (p.estado === 'agregada' || !p.titulo)));
  assert.ok((await ver()).todos.some((x) => x.titulo === 'Avisar el horario nuevo'), 'lo agregado queda');
});

test('si algo falla se dice qué, y no se pierde lo grabado; sin nada para repasar, también', async () => {
  const r = await reunion(), t = (await grabar(r, 'compu-de-ana')).data.tramo;
  await pedazo(r, t, 0, A + B); await cerrar(r, t);
  await cierre(r);
  el.falla = [401, { detail: { status: 'missing_permissions' } }];
  const a = await ok('POST', `/eos/reuniones/${r}/repaso`, {}, ana);
  assert.equal(a.estado, 'error');
  assert.match((await ver()).reunion.grabacion.detalle, /permiso.*Speech to Text/);
  el.falla = null;
  claude.contesta = () => ({ voces: [], definir: [], corregir: [], quedo: [] });
  await ok('POST', `/eos/reuniones/${r}/repaso`, { otra: true }, ana);
  assert.equal((await pasos(r)).estado, 'lista');
  // Borrarla: quien conduce, y no queda nada.
  assert.equal((await api('DELETE', `/eos/reuniones/${r}/grabacion`, undefined, caro)).status, 403);
  await ok('DELETE', `/eos/reuniones/${r}/grabacion`, undefined, ana);
  assert.equal((await ver()).reunion.grabacion, null);
  assert.equal((await api('GET', `/eos/reuniones/${r}/texto`, undefined, ana)).status, 404);
  await terminar(r);
  const s = await reunion(), corto = (await grabar(s, 'compu-de-ana')).data.tramo;
  await pedazo(s, corto, 0, '0: Hola hola\n');   // se cerró la compu sin avisar
  await terminar(s);
  assert.equal((await pasos(s)).espera, true, 'espera lo último de la compu que graba');
  enLaBase(`UPDATE eos_grabaciones SET ultimo_at = '${new Date(Date.now() - 60_000).toISOString()}' WHERE reunion_id = ${s}`);
  const antes = claude.pedidos.length;
  assert.equal((await pasos(s)).estado, 'vacia');
  assert.equal(claude.pedidos.length, antes, 'sin palabras no se llama a Claude');
});
