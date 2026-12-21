// Pruebas locales de cambios entre tandas. El servidor de prueba hace de SES.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const C = '/marketing/campanas', S = '/marketing/segmentos';
async function api(method, path, body, email, expected) {
  const res = await fetch(CRM + '/api' + path, {
    method, headers: { 'content-type': 'application/json', ...(email ? { 'x-dev-user': email } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  assert.ok(expected ? res.status === expected : res.ok, `${method} ${path}: ${res.status} ${data?.error ?? ''}`);
  return data;
}
const get = (path) => api('GET', path);
const post = (path, body = {}, email) => api('POST', path, body, email);
const put = (path, body) => api('PUT', path, body);
const mk = (c) => `/records/contact/${c.id}/marketing`;
const nuevo = async (name) => {
  const email = `${name}.${RUN}@example.test`;
  const { id } = await post('/records/contact', { props: { firstname: name, lastname: RUN, email, origen_del_contacto: 'Linkedin' } });
  await api('PATCH', mk({ id }), { estado: 'puede_recibir', base: 'evento', temas: ['catalogos'], motivo: 'Prueba' });
  return { id, email };
};
const lista = async (nombre, personas, excluir = []) => {
  const s = await post(S, { nombre: nombre + RUN, tipo: 'fijo', exclusiones: { segmentos: excluir } });
  await post(`${S}/${s.id}/contactos`, { ids: personas.map((x) => x.id) });
  return s.id;
};

test('marketing: solo sale la tanda vigente, sin reintentar mensajes dudosos ni pisar rechazos', async (t) => {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(CRM).hostname));
  assert.ok(/^SES_API_URL=http:\/\/localhost:8789\s*$/m.test(readFileSync('.dev.vars', 'utf8')), 'Se requiere el SES de prueba local');
  const mails = [];
  const propias = new Set();
  let alRecibir = null;
  let errorServidor;
  const server = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ SendingEnabled: true, EnforcementStatus: 'HEALTHY' }));
    let body = '';
    for await (const chunk of req) body += chunk;
    const mail = JSON.parse(body);
    if (!propias.has(mail.EmailTags.find(x => x.Name === 'campana')?.Value)) {
      return res.end(JSON.stringify({ MessageId: 'ajena-' + RUN }));
    }
    mails.push(mail);
    const accion = alRecibir;
    alRecibir = null;
    try {
      if (accion && await accion(mail) === 'cortar') return res.destroy();
    } catch (e) { errorServidor = e; }
    res.end(JSON.stringify({ MessageId: 'qa-' + RUN + '-' + mails.length }));
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(8789, ok));
  t.after(async () => { try { await put('/marketing/envio', { activo: false }); } finally { server.close(); } });
  const aprobador = await post('/users', { name: 'Prueba ' + RUN, email: `aprueba.${RUN}@formas.ar`, role: 'member', perfiles: ['marketing'] });
  await put('/marketing/pie', { domicilio: 'Domicilio de prueba' });
  const config = await put('/marketing/envio', { activo: true, por_segundo: 1, por_dia: 1000, desde: 'prueba@example.test',
    responder_a: 'respuesta@example.test', config_set: 'pruebas', region: 'us-east-1', topic_arn: '' });
  const plantilla = await post('/marketing/plantillas', { nombre: 'Prueba ' + RUN, asunto: 'Novedades', bloques: [{ tipo: 'titulo', texto: 'Hola' }] });
  const hacer = async (nombre, segmento_id) => {
    const c = await post(C, { nombre: nombre + RUN, plantilla_id: plantilla.id, tema: 'catalogos', segmento_id });
    propias.add(String(c.id));
    const ruta = C + '/' + c.id;
    await post(ruta + '/revision');
    await post(ruta + '/aprobar', {}, aprobador.email);
    await api('POST', ruta + '/programar', { version: c.updated_at, ahora: true, confirmo_real: true }, undefined, 409);
    await post(ruta + '/programar', { ahora: true, confirmo_real: true });
    return ruta;
  };
  const correr = async ruta => {
    await post(C + '/correr');
    if (errorServidor) throw errorServidor;
    return get(ruta);
  };
  const grupo = await Promise.all(['uno', 'dos', 'tres'].map(nuevo));
  const id = await lista('Cancelar', grupo);
  const cancelar = await hacer('Cancelar', id);
  await api('DELETE', S + '/' + id, undefined, undefined, 409);
  alRecibir = () => post(cancelar + '/cancelar');
  let r = await correr(cancelar);
  assert.equal(r.estado, 'cancelada');
  assert.equal(r.envios.cancelado, 2);
  assert.equal(r.envios.enviado, 1);
  assert.ok(!r.eventos.some(x => x.accion === 'terminada'));
  assert.equal(mails.length, 1);

  // Una baja en el medio se controla aunque nadie cancele la campaña.
  const dos = await Promise.all(['baja1', 'baja2'].map(nuevo));
  const baja = await hacer('Baja', await lista('Baja', dos));
  alRecibir = (mail) => post(mk(dos.find(x => x.email !== mail.Destination.ToAddresses[0])) + '/baja', { motivo: 'Lo pidió' });
  r = await correr(baja);
  assert.equal(r.envios.enviado, 1);
  assert.equal(r.envios.salteados.suprimido, 1);
  assert.equal(mails.length, 2);

  const excluidos = await lista('Excluir', [grupo[2]]);
  const audiencia = await lista('Filtrar', grupo, [excluidos]);
  const filtro = await hacer('Filtrar', audiencia);
  await api('DELETE', S + '/' + excluidos, undefined, undefined, 409);
  alRecibir = async mail => {
    await put('/marketing/envio', { activo: false });
    const tag = mail.EmailTags.find(x => x.Name === 'envio').Value;
    const aviso = { eventType: 'Reject', mail: { tags: { envio: [tag] } }, reject: { reason: 'Prueba' } };
    const ack = await fetch(CRM + new URL(config.sns_url).pathname, { method: 'POST', body: JSON.stringify({ Type: 'Notification', Message: JSON.stringify(aviso) }) });
    assert.equal(ack.status, 200);
  };
  r = await correr(filtro);
  assert.equal(r.envios.error, 1);
  assert.equal(r.envios.pendiente, 1);
  assert.equal(mails.length, 3);
  await put('/marketing/envio', { activo: true });
  r = await correr(filtro);
  assert.equal(r.envios.enviado, 1);
  assert.equal(r.envios.error, 1);
  const pagina = await get(filtro + '/envios?limite=1');
  assert.ok(pagina.siguiente);
  const ultima = await get(filtro + '/envios?limite=1&despues=' + pagina.siguiente);
  assert.equal(ultima.siguiente, null);
  assert.notEqual(pagina.envios[0].email, ultima.envios[0].email);
  assert.ok(![...pagina.envios, ...ultima.envios].some(x => x.email === grupo[2].email));

  const original = await nuevo('cambio');
  const perdida = await hacer('Sin acuse', await lista('Acuse', [original]));
  alRecibir = () => 'cortar';
  r = await correr(perdida);
  assert.equal(r.envios.dudoso, 1);
  await correr(perdida);
  assert.equal(mails.filter(m => m.Destination.ToAddresses[0] === original.email).length, 1);
  const envio = mails.at(-1).EmailTags.find(x => x.Name === 'envio').Value;
  const evento = { eventType: 'Delivery', mail: { messageId: 'confirmado-' + RUN, tags: { envio: [envio] } }, delivery: { timestamp: new Date().toISOString() } };
  const confirmado = await fetch(CRM + new URL(config.sns_url).pathname, { method: 'POST', body: JSON.stringify({ Type: 'Notification', Message: JSON.stringify(evento) }) });
  assert.equal(confirmado.status, 200);
  assert.equal((await get(perdida + '/envios?estado=entregado')).envios.length, 1);
  assert.equal((await get(perdida)).envios.dudoso, 0);
  const preferencias = new URL(mails.at(-1).Content.Simple.Body.Text.Data.match(/Elegir qué recibir: (\S+)/)[1]).pathname;
  await api('PATCH', '/records/contact/' + original.id, { props: { email: 'nueva.' + RUN + '@example.test' } });
  await fetch(CRM + preferencias, { method: 'POST', body: new URLSearchParams({ accion: 'temas', tema: 'eventos' }) });
  await api('PATCH', mk(original), { email: original.email, estado: 'puede_recibir', base: 'evento', temas: ['eventos'], motivo: 'Ficha anterior' }, undefined, 409);
  const actual = await get(mk(original));
  assert.equal(actual.estado, 'sin_permiso');
  assert.deepEqual(actual.temas, []);
});
