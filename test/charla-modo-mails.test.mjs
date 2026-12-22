// Charla semanal: el modo (con validación o automático) y los mails que se piden en la charla, desde la casilla de quien la hizo
// (src/worker/charlas.ts, docs/CHARLAS.md; pedido del 21/12/2026). ElevenLabs y Claude simulados en el 8797 y Gmail en el 8799,
// como test/charlas.test.mjs. Datos inventados.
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
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const enDias = (n) => new Date(Date.now() - 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const prop = (tipo, x) => ({ tipo, record_id: null, tarea_id: null, stage_id: '', fecha: '', monto: null, texto: '', titulo: '', motivo: 'Lo pidió', datos_etapa: [], para: '', para_nombre: '', falta: '', ...x });

const conversaciones = new Map();
const pedidos = [];
let respuesta = [];
const mails = [];
let demoraGmail = 0;
let server, gmail, antes;
before(async () => {
  const leer = async (req) => { let b = ''; for await (const ch of req) b += ch; return b; };
  server = http.createServer(async (req, res) => {
    const body = await leer(req);
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/get-signed-url')) return res.end(JSON.stringify({ signed_url: 'wss://simulado' }));
    const m = req.url.match(/\/convai\/conversations\/([^/?]+)$/);
    if (m && conversaciones.has(m[1])) return res.end(JSON.stringify(conversaciones.get(m[1])));
    if (!req.url.startsWith('/anthropic/v1/messages')) { res.statusCode = 404; return res.end('{}'); }
    const p = JSON.parse(body);
    pedidos.push(p.messages[0].content);
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ resumen: 'Charla.', puntos: [], ayuda: [], propuestas: respuesta }) }] }));
  });
  gmail = http.createServer(async (req, res) => {
    const body = await leer(req);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') return res.end(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
    if (req.url !== '/gmail/v1/users/me/messages/send') { res.statusCode = 404; return res.end('{}'); }
    await espera(demoraGmail);
    mails.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString());
    res.end(JSON.stringify({ id: `m${mails.length}` }));
  });
  await Promise.all([new Promise((r) => server.listen(8797, r)), new Promise((r) => gmail.listen(8799, r))]);
  antes = (await call('GET', '/charlas/config')).data;
  assert.equal((await call('PUT', '/charlas/config', { agent_id: `agent_modo_${RUN}`, resumen_a: { shop: [], corporate: [], noestres: [] } })).status, 200);
});
after(async () => {
  if (antes) await call('PUT', '/charlas/config', { activa: antes.activa, agent_id: antes.agent_id, resumen_a: antes.resumen_a });
  server?.close(); gmail?.close();
});

async function vendedora(nombre) {
  const u = (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const yo = { 'x-dev-user': u.email };
  const etapa = (await call('GET', '/meta')).data.pipelines.find((p) => p.id === 'default').stages.find((s) => s.label === 'Envío de cotización').id;
  const crear = async (tipo, props) => { const r = await call('POST', `/records/${tipo}`, { props: { ...props, owner_id: u.id } }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.id; };
  const deal = await crear('deal', { dealname: `Botellas ${nombre} ${RUN}`, pipeline: 'default', dealstage: etapa, amount: 700000, closedate: enDias(6) });
  const contacto = await crear('contact', { firstname: 'Juana', lastname: `Prueba ${nombre} ${RUN}`, email: `juana.${nombre}.${RUN}@ejemplo.com`, origen_del_contacto: 'Contacto por Whatsapp' });
  const v = await call('POST', '/associations', { from_id: deal, to_id: contacto });
  assert.ok(v.status < 300, JSON.stringify(v.data));
  return { u, yo, deal, contacto, email: `juana.${nombre}.${RUN}@ejemplo.com` };
}
// Hace la charla entera (sin voz) y espera a que terminen las propuestas y, en automático, a que se guarden.
async function hacer(v, propuestas, modo) {
  respuesta = propuestas;
  const mia = (await call('GET', '/charlas/mia', undefined, v.yo)).data;
  const ini = await call('POST', `/charlas/${mia.id}/iniciar`, modo ? { modo } : undefined, v.yo);
  assert.equal(ini.status, 200, JSON.stringify(ini.data));
  const conv = `conv_${mia.id}_${RUN}`;
  conversaciones.set(conv, { agent_id: `agent_modo_${RUN}`, status: 'done', metadata: { call_duration_secs: 200 }, conversation_initiation_client_data: { dynamic_variables: { charla_id: String(mia.id) } },
    transcript: [{ role: 'user', message: 'Cierra la semana que viene.' }, { role: 'agent', message: '¿Algo más?' }, { role: 'user', message: 'Mandale un mail a Juana.' }] });
  assert.equal((await call('POST', `/charlas/${mia.id}/terminar`, { conversation_id: conv }, v.yo)).status, 200);
  for (let i = 0; i < 40; i++) {
    const c = (await call('GET', `/charlas/${mia.id}`, undefined, v.yo)).data;
    if (c.estado !== 'procesando' && !c.aplicando) return { c, ini: ini.data };
    await espera(500);
  }
  throw new Error('la charla no terminó de procesarse');
}
const para = (email) => mails.filter((m) => m.includes(`To: <${email}>`));

test('con validación (por defecto): el mail espera, se corrige y sale una sola vez, solo desde su casilla', async () => {
  const v = await vendedora('ana-modo');
  const mia = (await call('GET', '/charlas/mia', undefined, v.yo)).data;
  assert.equal(mia.modo, 'validacion');
  const { c, ini } = await hacer(v, [
    prop('mail', { record_id: v.deal, para: `contacto:${v.contacto}`, titulo: 'Tu cotización', texto: 'Hola Juana, ¿pudiste ver la cotización?\n\nAna' }),
    prop('mail', { record_id: v.deal, para: 'contacto:999999999', para_nombre: 'Juana', titulo: 'Otra cosa', texto: 'Hola.' }),
    prop('mail', { titulo: '', para: `contacto:${v.contacto}`, texto: 'sin asunto' }),
  ]);
  assert.match(ini.dynamic_variables.agenda, /mandes un mail/);
  assert.match(ini.dynamic_variables.agenda, /Modo con validación/);
  assert.ok(pedidos.at(-1).includes(`contacto:${v.contacto} Juana`), 'Claude recibe los contactos del negocio');
  assert.ok(!pedidos.at(-1).includes(v.email), 'sin las direcciones');
  assert.deepEqual([c.modo, c.estado, c.propuestas.length], ['validacion', 'para_revisar', 2]);
  assert.equal(para(v.email).length, 0, 'no salió nada sin su OK');
  const [claro, dudoso] = c.propuestas;
  assert.equal(claro.datos.email, v.email);
  assert.equal(claro.datos.revisar, undefined);
  assert.match(dudoso.datos.revisar, /Revisá que sea/, 'un id inventado no vale: queda el contacto del negocio, para revisar');

  // Un administrador puede revisar lo demás, pero no mandar desde la casilla de ella.
  assert.equal((await call('POST', `/charlas/propuestas/${claro.id}`, { accion: 'aprobar' })).status, 403);
  const todasAdmin = await call('POST', `/charlas/${c.id}/aprobar-todas`);
  assert.deepEqual([todasAdmin.data.guardados, todasAdmin.data.errores.length], [0, 2]);
  assert.equal(para(v.email).length, 0);

  // Sin dirección o sin texto no sale (y no vuelve al texto original).
  assert.equal((await call('POST', `/charlas/propuestas/${claro.id}`, { accion: 'aprobar', datos: { texto: '' } }, v.yo)).status, 400);
  assert.equal((await call('POST', `/charlas/propuestas/${claro.id}`, { accion: 'aprobar', datos: { email: 'no-es-un-mail' } }, v.yo)).status, 400);
  assert.equal(para(v.email).length, 0);

  // Doble clic: sale uno solo, con lo corregido, desde su casilla, y queda en el negocio y en el contacto.
  demoraGmail = 600;
  const dos = await Promise.all([1, 2].map(() => call('POST', `/charlas/propuestas/${claro.id}`, { accion: 'aprobar', datos: { asunto: `Cotización corregida ${RUN}` } }, v.yo)));
  demoraGmail = 0;
  assert.deepEqual(dos.map((r) => r.status).sort(), [200, 409], JSON.stringify(dos.map((r) => r.data)));
  assert.equal(para(v.email).length, 1);
  assert.match(para(v.email)[0], new RegExp(`From: .*<${v.u.email}>`));
  for (const [tipo, id] of [['deal', v.deal], ['contact', v.contacto]]) {
    const act = JSON.stringify((await call('GET', `/records/${tipo}/${id}/timeline`, undefined, v.yo)).data);
    assert.ok(act.includes(`Cotización corregida ${RUN}`), `en la ficha: ${tipo}`);
  }
  // «Hacer todos»: el dudoso no sale sin mirarlo; con la corrección, sí.
  const sin = await call('POST', `/charlas/${c.id}/aprobar-todas`, undefined, v.yo);
  assert.deepEqual([sin.data.guardados, sin.data.errores.length], [0, 1]);
  const con = await call('POST', `/charlas/${c.id}/aprobar-todas`, { datos: { [dudoso.id]: { email: `otra.${RUN}@ejemplo.com` } } }, v.yo);
  assert.deepEqual([con.data.guardados, con.data.errores.length, con.data.estado], [1, 0, 'revisada'], JSON.stringify(con.data.errores));
  assert.equal(para(`otra.${RUN}@ejemplo.com`).length, 1);
  assert.equal(con.data.propuestas.find((p) => p.id === dudoso.id).datos.nombre, '', 'no queda a nombre de otra persona');
});

test('automático: al terminar se guarda todo lo claro y salen los mails; lo dudoso espera, y queda elegido', async () => {
  const v = await vendedora('bea-modo');
  assert.equal((await call('PUT', '/charlas/modo', { modo: 'otro' }, v.yo)).status, 400);
  const { c, ini } = await hacer(v, [
    prop('cierre', { record_id: v.deal, fecha: '2099-03-10' }),
    prop('mail', { record_id: v.deal, para: `contacto:${v.contacto}`, titulo: `Seguimos ${RUN}`, texto: 'Hola Juana, seguimos la semana que viene.\n\nBea' }),
    prop('mail', { record_id: v.deal, para: `contacto:${v.contacto}`, titulo: 'Va el catálogo', texto: 'Te adjunto el catálogo.', falta: 'el catálogo adjunto' }),
    prop('mail', { para_nombre: `Nadie Conocido ${RUN}`, titulo: 'Hola', texto: 'Hola.' }),
  ], 'automatico');
  assert.match(ini.dynamic_variables.agenda, /Modo automático/);
  assert.equal(c.modo, 'automatico');
  assert.deepEqual(c.propuestas.map((p) => p.estado), ['aprobada', 'aprobada', 'pendiente', 'pendiente'], JSON.stringify(c.propuestas));
  assert.match(c.propuestas[2].datos.revisar, /catálogo adjunto/);
  assert.match(c.propuestas[3].datos.revisar, /No quedó claro a quién va/);
  assert.equal(c.estado, 'para_revisar');
  assert.equal(para(v.email).length, 1);
  const d = (await call('GET', `/records/deal/${v.deal}`)).data.record;
  assert.equal(String(d.props.closedate).slice(0, 10), '2099-03-10');
  const av = (await call('GET', '/notificaciones', undefined, v.yo)).data.items.filter((n) => n.kind === 'charla');
  assert.equal(av.length, 1);
  assert.match(JSON.stringify(av[0]), /se hicieron 2 cambios y quedan 2 para revisar/);
  assert.equal((await call('GET', '/me', undefined, v.yo)).data.charla_modo ?? 'automatico', 'automatico');
  // Volver a mirarla no repite nada, y el modo queda para la próxima.
  await call('GET', `/charlas/${c.id}`, undefined, v.yo);
  await espera(500);
  assert.equal(para(v.email).length, 1);
  // Por el conector: ve y cambia el suyo.
  const token = (await call('POST', '/tokens', { name: `MCP ${v.u.name}`, source: 'mcp', user_id: v.u.id })).data.token;
  const r = await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'charla_modo', arguments: { modo: 'validacion' } } }) })).json();
  assert.equal(r.result.structuredContent.modo, 'validacion', JSON.stringify(r));
});
