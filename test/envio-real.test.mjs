// Email marketing, parte 6 (src/worker/envio.ts; Rodrigo eligió Amazon SES el 04/12/2026): el envío real, contra un SES
// simulado en el puerto 8789 (SES_API_URL y claves de prueba en .dev.vars.example). Configuración solo de Admin, campaña
// que sale de verdad solo con confirmación, cada mail con sus datos y su baja en un clic, reintento cuando SES pide esperar,
// el que SES rechaza queda en error, y rebotes duros, quejas y bajas que van a la supresión.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const crear = async (props) => {
  const r = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', ...props } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramientas = async (u) => {
  const r = await (await fetch(`${CRM}/mcp/${await tokenDe(u)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })).json();
  return r.result.tools.map((t) => t.name);
};

test('envío real por SES: configuración, envío con baja en un clic, reintentos y avisos de SES', async (t) => {
  // SES simulado: guarda lo que le mandan. «rechazo» → MessageRejected; «lento» → la primera vez pide esperar (429).
  const enviados = [];
  let lentoVisto = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const auth = req.headers.authorization ?? '';
      if (!/^AWS4-HMAC-SHA256 Credential=prueba\/\d{8}\/us-east-1\/ses\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(auth)) {
        res.writeHead(403, { 'content-type': 'application/json', 'x-amzn-errortype': 'UnrecognizedClientException' });
        return res.end(JSON.stringify({ message: `firma: ${auth}` }));
      }
      if (req.method === 'GET' && req.url === '/v2/email/account') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ProductionAccessEnabled: false, SendingEnabled: true, EnforcementStatus: 'HEALTHY',
          SendQuota: { Max24HourSend: 200, MaxSendRate: 14, SentLast24Hours: 3 } }));
      }
      if (req.method === 'POST' && req.url === '/v2/email/outbound-emails') {
        const m = JSON.parse(body);
        const to = m.Destination.ToAddresses[0];
        if (to.includes('rechazo')) {
          res.writeHead(400, { 'content-type': 'application/json', 'x-amzn-errortype': 'MessageRejected' });
          return res.end(JSON.stringify({ message: 'Email address is not verified.' }));
        }
        if (to.includes('lento') && !lentoVisto) {
          lentoVisto = true;
          res.writeHead(429, { 'content-type': 'application/json', 'x-amzn-errortype': 'TooManyRequestsException' });
          return res.end(JSON.stringify({ message: 'Maximum sending rate exceeded.' }));
        }
        enviados.push(m);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ MessageId: `msg-${enviados.length}-${RUN}` }));
      }
      res.writeHead(404); res.end('{}');
    });
  });
  const libre = await new Promise((ok) => server.once('error', () => ok(false)).listen(8789, () => ok(true)));
  if (!libre) { t.diagnostic('el puerto 8789 está ocupado'); return; }
  const apagar = () => call('PUT', '/marketing/envio', { activo: false });
  try {
    const eva = await usuario('eva-ses', { perfiles: ['marketing'] });
    const mia = await usuario('mia-ses', { perfiles: ['marketing'] });
    const olga = await usuario('olga-ses', { profile: 'comercial' });
    const E = { 'x-dev-user': eva.email };
    const M = { 'x-dev-user': mia.email };

    // Quién ve y cambia la configuración (y las herramientas del conector, con los mismos permisos).
    assert.equal((await call('GET', '/marketing/envio', undefined, { 'x-dev-user': olga.email })).status, 403);
    let v = (await call('GET', '/marketing/envio', undefined, E)).data;
    assert.equal(v.activo, false);
    assert.equal(v.sns_url, null, 'la dirección de SNS lleva una clave: solo la ve Admin');
    assert.equal(v.claves, true);
    assert.equal((await call('PUT', '/marketing/envio', { por_dia: 50 }, E)).status, 403, 'la cambia Admin');
    assert.ok((await herramientas(eva)).includes('marketing_envio'));
    assert.ok(!(await herramientas(eva)).includes('marketing_guardar_envio'));
    assert.ok((await herramientas({ id: (await call('GET', '/me')).data.id, name: 'admin' })).includes('marketing_guardar_envio'));

    assert.equal((await call('PUT', '/marketing/envio', { desde: 'no-es-mail' })).status, 400);
    assert.equal((await call('PUT', '/marketing/envio', { por_segundo: 0 })).status, 400);
    let r = await call('PUT', '/marketing/envio', { activo: true, desde: '', responder_a: '', config_set: '' });
    assert.equal(r.status, 400, 'sin dirección, casilla ni configuration set no se prende');
    assert.match(r.data.error, /dirección de envío/);
    assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
    r = await call('PUT', '/marketing/envio', { region: 'us-east-1', desde: 'novedades@mail.formas.ar', responder_a: 'marketing@formas.ar', config_set: 'hub-marketing',
      topic_arn: '', por_segundo: 5, por_dia: 1000 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.faltan, []);
    assert.match(r.data.sns_url, /\/hooks\/ses\/[a-z0-9]{32}$/);
    const hook = new URL(r.data.sns_url).pathname;
    v = (await call('GET', '/marketing/envio?probar=1', undefined, E)).data;
    assert.equal(v.cuenta.produccion, false, 'en el sandbox');
    assert.equal(v.cuenta.por_segundo_max, 14);

    // La campaña: 4 que pueden recibir el tema (uno lo rechaza SES y otro pide esperar) y uno de otro tema.
    const marca = `Ses${RUN}`;
    const permiso = async (c, temas) => assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas, motivo: 'cliente' }, E)).status, 200);
    const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-ses.com` });
    const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-ses.com` });
    const c = await crear({ firstname: 'Ceci', lastname: marca, email: `rechazo.${RUN}@empresa-ses.com` });
    const d = await crear({ firstname: 'Dani', lastname: marca, email: `lento.${RUN}@empresa-ses.com` });
    const e = await crear({ firstname: 'Ema', lastname: marca, email: `ema.${RUN}@empresa-ses.com` });
    await permiso(a, ['catalogos']); await permiso(b, ['catalogos', 'eventos']); await permiso(c, ['catalogos']); await permiso(d, ['catalogos']); await permiso(e, ['eventos']);
    const seg = (await call('POST', '/marketing/segmentos', { nombre: `Ses ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] } }, E)).data;
    const pl = (await call('POST', '/marketing/plantillas', { nombre: `Pl ses ${RUN}`, asunto: 'Novedades para {{empresa}}', preheader: 'Lo nuevo',
      bloques: [{ tipo: 'titulo', texto: 'Hola {{nombre|a todos}}' }, { tipo: 'boton', texto: 'Ver más', url: 'https://formas.shop/novedades' }] }, E)).data;
    const k = (await call('POST', '/marketing/campanas', { nombre: `Real ${RUN}`, plantilla_id: pl.id, segmento_id: seg.id }, E)).data;
    const id = k.id;
    const P = (accion, body = {}, h = E) => call('POST', `/marketing/campanas/${id}/${accion}`, body, h);
    assert.equal((await call('PUT', `/marketing/campanas/${id}`, { tema: 'catalogos', remitente_user_id: eva.id }, E)).status, 200);
    assert.equal((await P('revision')).status, 200);
    assert.equal((await P('aprobar', {}, M)).status, 200);

    // Prender el envío real (Admin). Desde ahí, programar pide confirmar que sale de verdad.
    r = await call('PUT', '/marketing/envio', { activo: true });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.activo, true);
    assert.equal((await call('GET', `/marketing/campanas/${id}`, undefined, E)).data.envio_real, true);
    r = await P('programar', { ahora: true });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /de verdad/);
    r = await P('programar', { ahora: true, confirmo_real: true });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.modo, 'real');
    assert.equal(r.data.estado, 'programada', 'el envío real lo arranca el cron, no el botón');

    // Primera corrida: SES pide esperar con Dani; lo que falta queda para la próxima.
    assert.equal((await call('POST', '/marketing/campanas/correr')).status, 200);
    let cam = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
    assert.equal(cam.estado, 'enviando');
    assert.ok(cam.eventos.some((x) => x.accion === 'en_espera' && /esperar/.test(x.detalle)), JSON.stringify(cam.eventos));
    // Segunda corrida: sale el resto.
    for (let i = 0; i < 3 && cam.estado === 'enviando'; i++) {
      await call('POST', '/marketing/campanas/correr');
      cam = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
    }
    assert.equal(cam.estado, 'enviada', JSON.stringify(cam.envios));
    assert.equal(cam.envios.enviado, 3, 'Ana, Beto y Dani');
    assert.equal(cam.envios.error, 1, 'SES rechazó a Ceci');
    assert.equal(cam.resumen.excluidos.sin_tema, 1, 'Ema es de otro tema');
    const errores = (await call('GET', `/marketing/campanas/${id}/envios?estado=error`, undefined, E)).data.envios;
    assert.match(errores[0].error, /MessageRejected/);

    // Cada mail: con sus datos, desde la dirección configurada, respuestas a quien firma, y la baja en un clic.
    const mios = enviados.filter((m) => m.EmailTags.some((x) => x.Name === 'campana' && x.Value === String(id)));
    assert.equal(mios.length, 3);
    const deAna = mios.find((m) => m.Destination.ToAddresses[0] === `ana.${RUN}@empresa-ses.com`);
    assert.equal(deAna.FromEmailAddress, '"eva-ses de Formas" <novedades@mail.formas.ar>');
    assert.deepEqual(deAna.ReplyToAddresses, [eva.email]);
    assert.equal(deAna.ConfigurationSetName, 'hub-marketing');
    assert.match(deAna.Content.Simple.Body.Html.Data, /Hola Ana/);
    // Con la medición de aperturas y clics (parte 7) el link pasa por el Hub y el destino (con UTM) va en ?u=.
    assert.match(deAna.Content.Simple.Body.Html.Data, /utm_campaign(=|%3D)/);
    assert.match(deAna.Content.Simple.Body.Text.Data, /Darme de baja: https?:\/\/[^\s]+\/d\/mk\/p\/\d+\.[A-Za-z0-9_-]{22}\?baja=1/);
    assert.ok(!/\/d\/mk\/p\/[^"\s]*utm_/.test(deAna.Content.Simple.Body.Html.Data), 'los links de baja no llevan UTM');
    const lu = deAna.Content.Simple.Headers.find((h) => h.Name === 'List-Unsubscribe').Value;
    assert.deepEqual(deAna.Content.Simple.Headers.find((h) => h.Name === 'List-Unsubscribe-Post'), { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' });
    const bajaAna = new URL(lu.slice(1, -1)).pathname;
    assert.match(bajaAna, /^\/d\/mk\/baja\/\d+\.[A-Za-z0-9_-]{22}$/);

    // Baja en un clic (POST, como Gmail): al instante, a la supresión. Un link cambiado no sirve.
    const roto = bajaAna.replace(/\.(.)/, (_m, x) => `.${x === 'A' ? 'B' : 'A'}`);
    assert.equal((await fetch(`${CRM}${roto}`, { method: 'POST' })).status, 404);
    const otroId = bajaAna.replace(/baja\/(\d+)\./, (_m, n) => `baja/${Number(n) + 1}.`);
    assert.equal((await fetch(`${CRM}${otroId}`, { method: 'POST' })).status, 404, 'cambiar el número no da de baja a otro');
    assert.equal((await fetch(`${CRM}${bajaAna}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' })).status, 200);
    let mk = (await call('GET', `/records/contact/${a.id}/marketing`, undefined, E)).data;
    assert.equal(mk.estado, 'baja');
    const pag = await (await fetch(`${CRM}${bajaAna.replace('/baja/', '/p/')}`)).text();
    assert.match(pag, /no te vamos a mandar más/);

    // Elegir qué recibir (Beto): deja solo Eventos.
    const deBeto = mios.find((m) => m.Destination.ToAddresses[0] === `beto.${RUN}@empresa-ses.com`);
    const prefBeto = new URL(deBeto.Content.Simple.Body.Text.Data.match(/Elegir qué recibir: (\S+)/)[1]).pathname;
    let html = await (await fetch(`${CRM}${prefBeto}`)).text();
    assert.match(html, /value="catalogos" checked/);
    const form = new URLSearchParams([['accion', 'temas'], ['tema', 'eventos']]);
    html = await (await fetch(`${CRM}${prefBeto}`, { method: 'POST', body: form })).text();
    assert.match(html, /guardamos lo que elegiste/);
    mk = (await call('GET', `/records/contact/${b.id}/marketing`, undefined, E)).data;
    assert.deepEqual(mk.temas, ['eventos']);
    assert.ok(mk.historial.some((h) => h.origen === 'contacto' && h.campo === 'temas'));

    // Lo que avisa SES por SNS: clave equivocada no; rebote duro y queja (con la dirección tapada) a la supresión; entregas.
    const sns = (mensaje) => fetch(`${CRM}${hook}`, { method: 'POST', body: JSON.stringify({ Type: 'Notification', TopicArn: 'arn:aws:sns:us-east-1:123456789012:hub', Message: JSON.stringify(mensaje) }) });
    const envioDe = (m) => m.EmailTags.find((x) => x.Name === 'envio').Value;
    const deDani = mios.find((m) => m.Destination.ToAddresses[0] === `lento.${RUN}@empresa-ses.com`);
    assert.equal((await fetch(`${CRM}/hooks/ses/otra-clave`, { method: 'POST', body: '{}' })).status, 404);
    assert.equal((await sns({ eventType: 'Delivery', mail: { messageId: 'x', tags: { envio: [envioDe(deBeto)] } } })).status, 200);
    assert.equal((await sns({ eventType: 'Bounce', mail: { messageId: 'x', tags: { envio: [envioDe(deDani)] } },
      bounce: { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: `lento.${RUN}@empresa-ses.com`, diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] } })).status, 200);
    assert.equal((await sns({ eventType: 'Complaint', mail: { messageId: 'x', tags: { envio: [envioDe(deBeto)] } }, complaint: { complainedRecipients: [] } })).status, 200);
    mk = (await call('GET', `/records/contact/${d.id}/marketing`, undefined, E)).data;
    assert.equal(mk.estado, 'rebotado');
    mk = (await call('GET', `/records/contact/${b.id}/marketing`, undefined, E)).data;
    assert.equal(mk.estado, 'queja');
    cam = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
    assert.equal(cam.envios.entregados, 1);
    assert.equal(cam.envios.rebotes, 1);
    assert.equal(cam.envios.quejas, 1);
    v = (await call('GET', '/marketing/envio')).data;
    assert.ok(v.numeros.enviados_30d >= 3);
  } finally {
    await apagar();
    server.close();
  }
});
