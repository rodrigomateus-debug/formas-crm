// Email marketing, parte 7 (src/worker/seguimiento.ts; Rodrigo eligió el seguimiento propio del Hub el 21/12/2026):
// aperturas y clics. Cada mail real lleva un píxel y sus links pasan por /d/mk/l/… con firma; la baja y las preferencias
// no. Los antivirus (programas, HEAD, lo de los primeros 2 minutos, dos links en segundos) no cuentan. Métricas y «quiénes» para Marketing y
// Admin, también por el conector. La llave la cambia Admin y el pie del mail avisa que se mide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const crear = async (props) => {
  const r = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', ...props } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const mcp = async (u, method, params) => {
  const token = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  return (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
};
const sinSeguir = (u) => fetch(`${CRM}${u}`, { redirect: 'manual', headers: { 'user-agent': NAVEGADOR } });

test('campañas: aperturas y clics propios del Hub, sin antivirus, con métricas, quiénes y conector', async (t) => {
  const enviados = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.method === 'GET' && req.url === '/v2/email/account') {
        return res.end(JSON.stringify({ ProductionAccessEnabled: true, SendingEnabled: true, EnforcementStatus: 'HEALTHY', SendQuota: { Max24HourSend: 50000, MaxSendRate: 14, SentLast24Hours: 0 } }));
      }
      if (req.method === 'POST' && req.url === '/v2/email/outbound-emails') { enviados.push(JSON.parse(body)); return res.end(JSON.stringify({ MessageId: `seg-${enviados.length}-${RUN}` })); }
      res.end('{}');
    });
  });
  const libre = await new Promise((ok) => server.once('error', () => ok(false)).listen(8789, () => ok(true)));
  if (!libre) { t.diagnostic('el puerto 8789 está ocupado'); return; }
  try {
    const eva = await usuario('eva-seg', { perfiles: ['marketing'] });
    const mia = await usuario('mia-seg', { perfiles: ['marketing'] });
    const olga = await usuario('olga-seg', { profile: 'comercial' });
    const E = { 'x-dev-user': eva.email };
    assert.equal((await call('PUT', '/marketing/pie', { domicilio: 'Matienzo 1308, Florida' })).status, 200);
    assert.equal((await call('PUT', '/marketing/envio', { region: 'us-east-1', desde: 'novedades@mail.formas.ar', responder_a: 'marketing@formas.ar',
      config_set: 'hub-marketing', topic_arn: '', por_segundo: 5, por_dia: 1000, activo: true })).status, 200);

    // La llave: la ven Marketing y Admin, la cambia Admin. Prendida de entrada.
    assert.equal((await call('GET', '/marketing/seguimiento', undefined, { 'x-dev-user': olga.email })).status, 403);
    assert.equal((await call('GET', '/marketing/seguimiento', undefined, E)).data.prendido, true);
    assert.equal((await call('PUT', '/marketing/seguimiento', { prendido: false }, E)).status, 403);

    const marca = `Seg${RUN}`;
    const permiso = async (c) => assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas: ['catalogos'], motivo: 'cliente' }, E)).status, 200);
    const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-estado.com` });
    const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-estado.com` });
    await permiso(a); await permiso(b);
    const seg = (await call('POST', '/marketing/segmentos', { nombre: `Seg ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] } }, E)).data;
    const pl = (await call('POST', '/marketing/plantillas', { nombre: `Pl seg ${RUN}`, asunto: 'Novedades', bloques: [
      { tipo: 'titulo', texto: 'Hola {{nombre|a todos}}' },
      { tipo: 'boton', texto: 'Pedir presupuesto', url: 'https://formas.shop/presupuesto' },
      { tipo: 'boton', texto: 'Ver catálogo', url: 'https://formas.shop/catalogo' },
    ] }, E)).data;
    const k = (await call('POST', '/marketing/campanas', { nombre: `Seguimiento ${RUN}`, plantilla_id: pl.id, segmento_id: seg.id }, E)).data;
    const id = k.id;
    assert.equal((await call('PUT', `/marketing/campanas/${id}`, { tema: 'catalogos' }, E)).status, 200);

    // La vista previa ya muestra el aviso del pie.
    let vp = (await call('POST', `/marketing/campanas/${id}/vista-previa`, {}, E)).data;
    assert.match(vp.html, /registramos si abrís este mail/);

    assert.equal((await call('POST', `/marketing/campanas/${id}/revision`, {}, E)).status, 200);
    assert.equal((await call('POST', `/marketing/campanas/${id}/aprobar`, {}, { 'x-dev-user': mia.email })).status, 200);
    assert.equal((await call('POST', `/marketing/campanas/${id}/programar`, { ahora: true, confirmo_real: true }, E)).status, 200);
    let cam;
    for (let i = 0; i < 4; i++) {
      await call('POST', '/marketing/campanas/correr');
      cam = (await call('GET', `/marketing/campanas/${id}`, undefined, E)).data;
      if (cam.estado === 'enviada') break;
    }
    assert.equal(cam.estado, 'enviada', JSON.stringify(cam.envios));
    const mios = enviados.filter((m) => m.EmailTags.some((x) => x.Name === 'campana' && x.Value === String(id)));
    assert.equal(mios.length, 2);
    const html = mios.find((m) => m.Destination.ToAddresses[0] === `ana.${RUN}@empresa-estado.com`).Content.Simple.Body.Html.Data.replace(/&amp;/g, '&');

    // El mail: los dos botones pasan por el Hub (con el destino y sus UTM), la baja y las preferencias no; píxel y aviso en el pie.
    const links = [...html.matchAll(/href="https?:\/\/[^"/]+(\/d\/mk\/l\/[^"]+)"/g)].map((m) => m[1]);
    assert.equal(links.length, 2, html);
    assert.ok(/href="[^"]+\/d\/mk\/p\/\d+\.[A-Za-z0-9_-]{22}\?baja=1"/.test(html), 'la baja va directo');
    const pixel = html.match(/src="https?:\/\/[^"/]+(\/d\/mk\/o\/[^"]+\.gif)"/)[1];
    assert.match(html, /registramos si abrís este mail/);
    const presupuesto = links.find((l) => decodeURIComponent(l).includes('/presupuesto'));
    const catalogo = links.find((l) => decodeURIComponent(l).includes('/catalogo'));

    // Un link cambiado no redirige (nadie usa el Hub para mandar a otro lado).
    const otroDestino = presupuesto.replace(/\?u=.*/, `?u=${encodeURIComponent('https://otro-sitio.example/')}`);
    assert.equal((await sinSeguir(otroDestino)).status, 404);
    assert.equal((await sinSeguir(presupuesto.replace(/\/(\d+)\/([A-Za-z0-9_-]{16})\?/, (_m, n, f) => `/${n}/${f[0] === 'A' ? 'B' : 'A'}${f.slice(1)}?`))).status, 404);

    // Un antivirus apenas llega el mail: prueba los dos links. Redirige, pero no cuenta.
    for (const l of [presupuesto, catalogo]) {
      const r = await fetch(`${CRM}${l}`, { redirect: 'manual', headers: { 'user-agent': 'python-requests/2.31' } });
      assert.equal(r.status, 302);
    }
    // El filtro de correo de una empresa: con un navegador común, abre el mail y toca los dos links ni bien llega. Tampoco cuenta
    // (23/12/2026: 485 clics así en 200 mails).
    await fetch(`${CRM}${pixel}`, { headers: { 'user-agent': NAVEGADOR } });
    for (const l of [presupuesto, catalogo]) assert.equal((await sinSeguir(l)).status, 302);
    await new Promise((ok) => setTimeout(ok, 1500));
    const m0 = (await call('GET', `/marketing/campanas/${id}/metricas`, undefined, E)).data;
    assert.deepEqual([m0.abrieron, m0.clickearon, m0.clics], [0, 0, 0], 'lo de los primeros 2 minutos no cuenta');

    // Más tarde, Ana abre el mail y toca «Pedir presupuesto» dos veces.
    sql(`UPDATE mk_envios SET enviado_at = '${new Date(Date.now() - 3600_000).toISOString()}' WHERE campana_id = ${id}`);
    sql(`UPDATE mk_interacciones SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-1 hour') WHERE campana_id = ${id}`);
    const img = await fetch(`${CRM}${pixel}`, { headers: { 'user-agent': NAVEGADOR } });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/gif');
    assert.match(img.headers.get('cache-control'), /no-store/);
    let r = await sinSeguir(presupuesto);
    assert.equal(r.status, 302);
    const destino = new URL(r.headers.get('location'));
    assert.equal(destino.origin + destino.pathname, 'https://formas.shop/presupuesto');
    assert.equal(destino.searchParams.get('utm_medium'), 'email');
    await sinSeguir(presupuesto);
    // Y otro filtro, más lento, prueba los dos links del mail de Beto en segundos: el segundo delata también al primero.
    const deBeto = mios.find((x) => x.Destination.ToAddresses[0].startsWith('beto.')).Content.Simple.Body.Html.Data.replace(/&amp;/g, '&');
    const linksBeto = [...deBeto.matchAll(/href="https?:\/\/[^"/]+(\/d\/mk\/l\/[^"]+)"/g)].map((x) => x[1]);
    assert.equal(linksBeto.length, 2);
    for (const l of linksBeto) await sinSeguir(l);
    await new Promise((ok) => setTimeout(ok, 1500));   // la anotación va aparte

    // Las métricas (solo Marketing y Admin).
    assert.equal((await call('GET', `/marketing/campanas/${id}/metricas`, undefined, { 'x-dev-user': olga.email })).status, 403);
    const m = (await call('GET', `/marketing/campanas/${id}/metricas`, undefined, E)).data;
    assert.equal(m.seguimiento, true);
    assert.equal(m.enviados, 2);
    assert.equal(m.abrieron, 1);
    assert.equal(m.clickearon, 1);
    assert.equal(m.clics, 2);
    assert.equal(m.ctor, 100);
    assert.ok(m.descartados_antivirus >= 2, JSON.stringify(m));
    assert.deepEqual(m.links.map((l) => [l.url, l.clics, l.personas]), [['https://formas.shop/presupuesto', 2, 1]]);
    assert.ok(m.por_hora.length >= 1);
    assert.equal(m.links[0].clave, 'https://formas.shop/presupuesto');
    // El mail del mapa de calor: con los dos links (para ubicarlos en la pantalla), solo para Marketing y Admin.
    assert.equal((await call('GET', `/marketing/campanas/${id}/mapa`, undefined, { 'x-dev-user': olga.email })).status, 403);
    const mapa = (await call('GET', `/marketing/campanas/${id}/mapa`, undefined, E)).data;
    assert.match(mapa.html, /formas\.shop\/presupuesto/);
    assert.match(mapa.html, /formas\.shop\/catalogo/);

    const q = (await call('GET', `/marketing/campanas/${id}/quienes?que=clic`, undefined, E)).data.quienes;
    assert.equal(q.length, 1);
    assert.equal(q[0].contact_id, a.id);
    assert.equal(q[0].clics, 2);
    assert.deepEqual(q[0].links, ['https://formas.shop/presupuesto']);
    assert.equal((await call('GET', `/marketing/campanas/${id}/quienes?que=sin_abrir`, undefined, E)).data.quienes.length, 0, 'sin entregas confirmadas por SES');
    assert.equal((await call('GET', `/marketing/campanas/${id}/quienes?que=otra`, undefined, E)).status, 400);

    // Por estado del cliente: el de hoy de la empresa principal del contacto. El número y la lista coinciden siempre.
    const emp = await call('POST', '/records/company', { props: { name: `Empresa ${RUN}` }, associations: [a.id] });
    assert.equal(emp.status, 201, JSON.stringify(emp.data));
    sql(`UPDATE records SET props = json_set(props, '$.estado_cliente', 'Perdido') WHERE id = ${emp.data.id}`);
    // El Hub ya les había puesto a los dos la empresa de su dominio: la principal de Ana pasa a ser la nueva.
    sql(`UPDATE associations SET is_primary = (to_id = ${emp.data.id}) WHERE from_id = ${a.id} AND to_type = 'company'`);
    const pe = (await call('GET', `/marketing/campanas/${id}/metricas`, undefined, E)).data.por_estado;
    assert.deepEqual(pe.map((x) => [x.estado, x.enviados, x.apertura, x.clic, x.bajas]), [['Perdido', 1, 1, 1, 0], ['Sin estado', 1, 0, 0, 0]]);
    const lista = async (qs) => (await call('GET', `/marketing/campanas/${id}/quienes?${qs}`, undefined, E)).data.quienes;
    for (const x of pe) for (const k of ['enviados', 'apertura', 'clic', 'sin_abrir', 'por_confirmar', 'rebotes', 'bajas']) {
      assert.equal((await lista(`que=${k}&estado=${encodeURIComponent(x.estado)}`)).length, x[k], `${x.estado} ${k}`);
    }
    const [perdida] = await lista('que=clic&estado=Perdido');
    assert.deepEqual([perdida.contact_id, perdida.empresa_id, perdida.empresa, perdida.estado_cliente], [a.id, emp.data.id, `Empresa ${RUN}`, 'Perdido']);
    assert.ok('comercial_id' in perdida);
    assert.equal((await lista('que=enviados')).length, 2);
    assert.equal((await call('GET', `/marketing/campanas/${id}/quienes?que=clic&estado=Otro`, undefined, E)).status, 400);
    assert.equal((await call('GET', `/marketing/campanas/${id}/quienes?que=clic&estado=Perdido`, undefined, { 'x-dev-user': olga.email })).status, 403);

    // Qué salió: un negocio nuevo de Ana después de su clic cuenta; los pedidos, solo Admin.
    const neg = await call('POST', '/records/deal', { props: { dealname: `Negocio ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', amount: 150000 }, associations: [a.id] });
    assert.equal(neg.status, 201, JSON.stringify(neg.data));
    let qs = (await call('GET', `/marketing/campanas/${id}/que-salio`, undefined, E)).data;
    assert.equal(qs.negocios.cantidad, 1, JSON.stringify(qs));
    assert.equal(qs.negocios.monto, 150000);
    assert.equal(qs.pedidos, null, 'Marketing no ve pedidos');
    qs = (await call('GET', `/marketing/campanas/${id}/que-salio`)).data;
    assert.ok(qs.pedidos, 'Admin sí');
    assert.equal((await call('GET', `/marketing/campanas/${id}/que-salio`, undefined, { 'x-dev-user': olga.email })).status, 403);

    // El conector: mismas herramientas y permisos.
    const nombres = (await mcp(eva, 'tools/list', {})).tools.map((x) => x.name);
    for (const n of ['marketing_campana_metricas', 'marketing_campana_quienes', 'marketing_campana_que_salio', 'marketing_seguimiento']) assert.ok(nombres.includes(n), n);
    assert.ok(!(await mcp(olga, 'tools/list', {})).tools.some((x) => x.name === 'marketing_campana_metricas'));
    const porClaude = JSON.parse((await mcp(eva, 'tools/call', { name: 'marketing_campana_metricas', arguments: { id } })).content[0].text);
    assert.equal(porClaude.clickearon, 1);
    assert.equal(porClaude.por_estado[0].estado, 'Perdido');
    const quienesClaude = JSON.parse((await mcp(eva, 'tools/call', { name: 'marketing_campana_quienes', arguments: { id, que: 'clic', estado: 'Perdido' } })).content[0].text);
    assert.deepEqual(quienesClaude.quienes.map((x) => x.contact_id), [a.id]);
    const cambio = await mcp(eva, 'tools/call', { name: 'marketing_seguimiento', arguments: { prendido: false } });
    assert.ok(cambio.isError, 'Marketing no la apaga');

    // «Por confirmar»: entre los 2 y los 10 minutos, un clic con otra señal de antivirus queda aparte. Mail recibido hace 8 minutos.
    const hace = (min) => new Date(Date.now() - min * 60_000).toISOString();
    sql(`UPDATE mk_envios SET enviado_at = '${hace(8)}', abierto_at = NULL, clic_at = NULL WHERE campana_id = ${id}; DELETE FROM mk_interacciones WHERE campana_id = ${id}`);
    const abrir = () => fetch(`${CRM}${pixel}`, { headers: { 'user-agent': NAVEGADOR } });
    const anotado = () => new Promise((ok) => setTimeout(ok, 1500));
    const cuenta = async () => { await anotado(); const x = (await call('GET', `/marketing/campanas/${id}/metricas`, undefined, E)).data; return [x.abrieron, x.clickearon, x.por_confirmar, x.clics]; };
    await abrir(); await anotado(); await sinSeguir(presupuesto);
    assert.deepEqual(await cuenta(), [1, 1, 0, 1], 'Ana abrió y después tocó: es una persona');
    await sinSeguir(linksBeto[0]);
    assert.deepEqual(await cuenta(), [1, 0, 2, 0], 'Beto, de la misma empresa y sin abrir, casi a la vez: los dos quedan por confirmar');
    const dudosos = await lista('que=por_confirmar');
    assert.deepEqual(dudosos.map((x) => [x.contact_id, x.clics]).sort(), [[a.id, 1], [b.id, 1]].sort());
    assert.equal((await lista('que=clic')).length, 0);
    const dudososClaude = JSON.parse((await mcp(eva, 'tools/call', { name: 'marketing_campana_quienes', arguments: { id, que: 'por_confirmar' } })).content[0].text);
    assert.equal(dudososClaude.quienes.length, 2);
    // Con el clic de Beto 4 minutos antes ya no es a la vez: Ana vuelve a contar y Beto sigue en duda (nunca abrió).
    sql(`UPDATE mk_interacciones SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-240 seconds') WHERE campana_id = ${id} AND envio_id <> (SELECT id FROM mk_envios WHERE campana_id = ${id} AND contact_id = ${a.id})`);
    await sinSeguir(presupuesto);
    assert.deepEqual(await cuenta(), [1, 1, 1, 2]);
    // Una red que ya actuó como antivirus en otros tres mails de la campaña.
    const envioAna = `(SELECT id FROM mk_envios WHERE campana_id = ${id} AND contact_id = ${a.id})`;
    sql(`UPDATE mk_interacciones SET asn = 64500 WHERE envio_id = ${envioAna}; ${[1, 2, 3].map((i) => `INSERT INTO mk_interacciones (envio_id, campana_id, tipo, origen, asn) VALUES (${-i}, ${id}, 'clic', 'escaner', 64500);`).join(' ')}
      UPDATE mk_interacciones SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-61 seconds') WHERE envio_id = ${envioAna}`);
    await abrir();
    assert.deepEqual(await cuenta(), [1, 0, 2, 0], 'la red');
    // Si más tarde toca de verdad, cuenta como siempre.
    sql(`UPDATE mk_envios SET enviado_at = '${hace(60)}' WHERE campana_id = ${id} AND contact_id = ${b.id}`);
    await sinSeguir(linksBeto[0]);
    assert.equal((await cuenta())[1], 1);
    assert.equal((await lista('que=clic'))[0].contact_id, b.id);

    // Admin la apaga: la vista previa ya no avisa (y los mails salen sin píxel ni links del Hub).
    assert.equal((await call('PUT', '/marketing/seguimiento', { prendido: false })).data.prendido, false);
    vp = (await call('POST', `/marketing/campanas/${id}/vista-previa`, {}, E)).data;
    assert.ok(!/registramos si abrís este mail/.test(vp.html));
  } finally {
    await call('PUT', '/marketing/seguimiento', { prendido: true });
    await call('PUT', '/marketing/envio', { activo: false });
    server.close();
  }
});
