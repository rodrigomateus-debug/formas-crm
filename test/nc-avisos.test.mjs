// No conformidades, parte 2 (src/worker/ncAvisos.ts): avisos al área en la campanita y por mail con las reglas de Formas
// Studio (al cargarla, al cambiar de área, al pasar a Grave o Crítica y al cerrarse), quién los configura, «La tomo» con su
// tarea y el conector. Gmail simulado en el puerto 8799, como test/avisos.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const avisosNc = async (u, id) => (await call('GET', '/notificaciones?limite=100', undefined, como(u))).data.items.filter((n) => n.kind === 'nc' && n.nc_id === id);

const sent = [];
let server;
const st = {};
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/token') {
      const jwt = new URLSearchParams(body).get('assertion').split('.')[1];
      const claims = JSON.parse(Buffer.from(jwt, 'base64url').toString());
      return send({ access_token: `tok:${claims.sub}:${claims.scope}`, expires_in: 3600 });
    }
    if (req.url === '/gmail/v1/users/me/messages/send') { sent.push(Buffer.from(JSON.parse(body).raw, 'base64url').toString()); return send({ id: `s${sent.length}` }); }
    if (req.url.startsWith('/gmail/v1/users/me/messages')) return send({ messages: [] });
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(8799, r));
  for (const [k, extra] of [['ana', { profile: 'comercial' }], ['bea', { profile: 'comercial' }], ['wanda', { profile: 'comercial' }], ['martin', { profile: 'comercial' }],
    ['ale', { perfiles: ['backoffice'] }], ['pia', { profile: 'produccion' }], ['ceci', { profile: 'produccion' }]]) st[k] = await usuario(`${k}-ncav`, extra);
  const npdv = String(70000 + Math.floor(Math.random() * 9999));
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Avisos ${RUN}`, pdv_finnegans: npdv, owner_id: st.ana.id, unidad_de_negocio: 'CORPORATE' } })).data;
  st.antes = (await call('GET', '/no-conformidades/avisos')).data;
});
after(async () => {
  server.close();
  if (st.antes) await call('PUT', '/no-conformidades/avisos', st.antes);
});

test('avisos: quién los configura y a quién le llegan, en la campanita y por mail', async (t) => {
  // Solo administradores.
  assert.equal((await call('PUT', '/no-conformidades/avisos', { produccion: [st.pia.id] }, como(st.pia))).status, 403);
  assert.equal((await call('PUT', '/no-conformidades/avisos', { produccion: [999999999] })).status, 400);
  const cfg = await call('PUT', '/no-conformidades/avisos', { administracion: [st.ale.id], produccion: [st.pia.id, st.ceci.id], ventas_corporate: [st.wanda.id], ventas_shop: [], grave: [st.martin.id] });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));

  // Ana la carga para Producción: les avisa a Pía y Ceci (no a ella misma, ni a Martín: es Leve).
  const nc = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Faltan 10 gorras ${RUN}`, causa: 'Faltaron unidades', severidad: 'Leve' }, como(st.ana))).data;
  st.nc = nc;
  assert.ok(nc.id, JSON.stringify(nc));
  assert.equal((await avisosNc(st.pia, nc.id)).length, 1);
  assert.match((await avisosNc(st.pia, nc.id))[0].texto, new RegExp(`${nc.codigo}.*Para Producción.*Faltaron unidades`));
  assert.equal((await avisosNc(st.ceci, nc.id)).length, 1);
  assert.equal((await avisosNc(st.ana, nc.id)).length, 0);
  assert.equal((await avisosNc(st.martin, nc.id)).length, 0);
  // Cambiar otra cosa no repite el aviso.
  await call('PATCH', `/no-conformidades/${nc.id}`, { descripcion: `Faltan 12 gorras ${RUN}` }, como(st.ana));
  assert.equal((await avisosNc(st.pia, nc.id)).length, 1);

  // Pía la pasa a Grave y al área Ventas: Martín (grave), Ana (ejecutiva) y Wanda (Ventas, Corporate).
  assert.equal((await call('PATCH', `/no-conformidades/${nc.id}`, { severidad: 'Grave', area: 'Ventas' }, como(st.pia))).status, 200);
  for (const u of ['martin', 'ana', 'wanda']) assert.equal((await avisosNc(st[u], nc.id)).length, 1, u);
  assert.equal((await avisosNc(st.ale, nc.id)).length, 0, 'Administración no');
  // Wanda no ve los pedidos de Ana, pero la no conformidad que le avisaron sí.
  assert.equal((await call('GET', `/no-conformidades/${nc.id}`, undefined, como(st.wanda))).status, 200);
  assert.equal((await call('GET', `/no-conformidades/${nc.id}`, undefined, como(st.bea))).status, 403);
  // El historial dice a quién se avisó.
  const h = (await call('GET', `/no-conformidades/${nc.id}`)).data.historial.filter((x) => x.campo === 'aviso');
  assert.equal(h.length, 2);
  assert.match(h[1].a, /Es Grave/);

  // El mail sale aunque no tengan «Avisos por mail» prendido.
  const tok = (await call('POST', '/tokens', { name: `Avisos NC ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  if (!(await call('GET', '/hooks/avisos', undefined, H)).data.has_credentials) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  await call('PUT', '/hooks/avisos', { enabled: true }, H);
  sent.length = 0;
  // Cada corrida manda hasta 200 avisos pendientes (por persona): con otras pruebas antes, puede hacer falta más de una.
  const quienes = ['pia', 'ceci', 'martin', 'wanda', 'ana'];
  for (let i = 0; i < 10 && !quienes.every((u) => sent.some((m) => m.includes(`<${st[u].email}>`))); i++) await call('POST', '/hooks/avisos/enviar', undefined, H);
  for (const u of quienes) assert.ok(sent.some((m) => m.includes(`<${st[u].email}>`)), `le llega a ${u}`);
  const a = sent.find((m) => m.includes(`<${st.martin.email}>`));
  assert.ok(a.includes('=?UTF-8?B?'), 'asunto codificado');
  assert.ok(Buffer.from(a.split('Subject: =?UTF-8?B?')[1].split('?=')[0], 'base64').toString().includes(nc.codigo));
});

test('«La tomo»: queda de responsable con una tarea, y al cerrarse avisa y la tarea queda hecha', async () => {
  const id = st.nc.id;
  // Bea no la ve; Martín recibió el aviso y la puede tomar.
  assert.equal((await call('POST', `/no-conformidades/${id}/tomar`, undefined, como(st.bea))).status, 403);
  assert.equal((await call('GET', `/no-conformidades/${id}`, undefined, como(st.martin))).data.puede.tomar, true);
  // Ceci (Producción) la toma: la aprueba (En proceso) y le queda la tarea, en el pedido.
  const r = await call('POST', `/no-conformidades/${id}/tomar`, undefined, como(st.ceci));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.responsable_id, st.ceci.id);
  assert.equal(r.data.estado, 'En proceso');
  const tareaId = Number(String(sql(`SELECT tarea_id FROM no_conformidades WHERE id = ${id}`)).match(/"tarea_id":\s*(\d+)/)?.[1]);
  assert.ok(tareaId);
  const tarea = (await call('GET', `/activities/${tareaId}`, undefined, como(st.ceci))).data;
  assert.match(tarea.subject, new RegExp(`Resolver ${st.nc.codigo}`));
  assert.equal(tarea.owner_id, st.ceci.id);
  assert.ok(tarea.links.some((l) => l.id === st.pedido.id), 'en el pedido');
  // Ya tiene responsable: Martín ya no la puede tomar.
  assert.equal((await call('POST', `/no-conformidades/${id}/tomar`, undefined, como(st.martin))).status, 409);
  assert.equal((await call('POST', `/no-conformidades/${id}/tomar`, undefined, como(st.ceci))).status, 409, 'ya es suya');

  // Se cierra: a Ana (la cargó y es la ejecutiva: un solo aviso) y la tarea queda hecha.
  const antes = (await avisosNc(st.ana, id)).length;
  const cierre = await call('PATCH', `/no-conformidades/${id}`, { estado: 'Cerrada', verificacion: 'Eficaz', accion: 'Reponer', origen_falla: 'Producción', porques: ['Se usó otro archivo', 'No se comparó con el boceto', 'No hay control antes de imprimir'], no_detectado: 'No hay control de salida', correctiva_motivo: 'Prueba' }, como(st.ceci));
  assert.equal(cierre.status, 200, JSON.stringify(cierre.data));
  const ahora = await avisosNc(st.ana, id);
  assert.equal(ahora.length, antes + 1);
  assert.match(ahora[0].texto, /Se cerró/);
  assert.equal((await call('GET', `/activities/${tareaId}`, undefined, como(st.ceci))).data.status, 'COMPLETED');
  // Reabierta y cerrada otra vez: vuelve a avisar el cierre.
  await call('PATCH', `/no-conformidades/${id}`, { estado: 'Reabierta' }, como(st.ceci));
  await call('PATCH', `/no-conformidades/${id}`, { estado: 'Cerrada' }, como(st.ceci));
  assert.equal((await avisosNc(st.ana, id)).length, antes + 2);
});

test('conector: tomar y la configuración de avisos (solo administradores)', async () => {
  const nombres = async (u) => (await mcpDe(await tokenDe(u))('tools/list', {})).tools.map((x) => x.name);
  assert.ok((await nombres(st.pia)).includes('no_conformidad_tomar'));
  assert.ok(!(await nombres(st.pia)).includes('no_conformidades_avisos'));
  const yo = (await call('GET', '/me')).data;
  const admin = await mcpDe(await tokenDe({ id: yo.id, name: 'admin' }));
  const cfg = JSON.parse((await admin('tools/call', { name: 'no_conformidades_avisos', arguments: {} })).content[0].text);
  assert.deepEqual(cfg.grave, [st.martin.id]);
  const nc = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Administración', descripcion: `Factura mal ${RUN}` }, como(st.ana))).data;
  assert.equal((await avisosNc(st.ale, nc.id)).length, 1, 'Administración: a Ale');
  const deAle = await mcpDe(await tokenDe(st.ale));
  const r = await deAle('tools/call', { name: 'no_conformidad_tomar', arguments: { id: nc.id } });
  assert.ok(!r.isError, r.content[0].text);
  const n = JSON.parse(r.content[0].text);
  assert.equal(n.responsable_id, st.ale.id);
  assert.equal(n.estado, 'Pendiente de aprobación', 'Back office la toma pero no la aprueba');
});
