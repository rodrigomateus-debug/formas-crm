// Despertar al agente de facturación (facturacionDisparo.ts, docs/FACTURACION.md): el Hub le hace un POST a la tarea
// programada de Claude (simulada en el puerto 8791) cuando hay algo para hacer, con espera entre avisos y reintento.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// La «Fire URL» de Claude, simulada: guarda cada aviso y contesta como la API (o falla, si se le pide).
const avisos = [];
const dispatches = [];
let falla = false;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    if (req.url.startsWith('/github/')) {
      dispatches.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
      res.writeHead(falla ? 500 : 204); res.end(); return;
    }
    avisos.push({ headers: req.headers, body: JSON.parse(body || '{}') });
    if (falla) { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"caído"}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'routine_fire', claude_code_session_id: `session_${avisos.length}`, claude_code_session_url: `https://claude.ai/code/session_${avisos.length}` }));
  });
});
await new Promise((r) => server.listen(8791, r));
after(async () => { asUser = null; await api('PUT', '/facturacion/config', { activa: false }); server.close(); });
const esperarAvisos = async (n) => { for (let i = 0; i < 40 && avisos.length < n; i++) await sleep(100); };

// Con la tarea programada configurada (FACT_AGENTE_URL y FACT_AGENTE_TOKEN en .dev.vars) se despierta por ahí; sin ella, por
// GitHub Actions (como en producción). Cada prueba corre solo con su configuración.
const canal = (await api('GET', '/facturacion/config')).data.disparo?.canal;

test('el Hub despierta al agente cuando hay algo para hacer', { skip: canal !== 'rutina' && 'sin tarea programada en .dev.vars' }, async () => {
  sql("DELETE FROM settings WHERE key = 'facturacion_disparo'");
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 200);
  let cfg = (await api('GET', '/facturacion/config')).data;
  assert.equal(cfg.disparo.configurado, true);

  // Pedir la factura lo despierta, con el token y los encabezados de la API de Claude.
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Disparo ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 7${String(Date.now()).slice(-6)}') WHERE id = ${Number(pedido.id)}`);
  const f = (await api('POST', `/records/order/${pedido.id}/facturacion`, { nota: 'prueba del disparo' })).data;
  await esperarAvisos(1);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].headers.authorization, 'Bearer prueba');
  assert.equal(avisos[0].headers['anthropic-beta'], 'experimental-cc-routine-2026-04-01');
  assert.match(avisos[0].body.text, new RegExp(`#${f.id} solicitada`));
  cfg = (await api('GET', '/facturacion/config')).data;
  assert.equal(cfg.disparo.ok, true);
  assert.equal(cfg.disparo.sesion_url, 'https://claude.ai/code/session_1');
  // El link a la sesión queda en la solicitud.
  const v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.agente_sesion, 'https://claude.ai/code/session_1');

  // Otro paso enseguida no lo vuelve a despertar (esa corrida repasa la cola entera).
  await api('POST', `/facturaciones/${f.id}/cancelar`, { texto: 'fin de la prueba' });
  const p2 = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Disparo2 ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 8${String(Date.now()).slice(-6)}') WHERE id = ${Number(p2.id)}`);
  const f2 = (await api('POST', `/records/order/${p2.id}/facturacion`, {})).data;
  await sleep(1500);
  assert.equal(avisos.length, 1);

  // «Probar el agente» lo despierta siempre (solo superadmins).
  assert.equal((await api('POST', '/facturacion/despertar', {})).data.disparado, true);
  assert.equal(avisos.length, 2);

  // Si Claude falla, queda el error a la vista y «Probar» devuelve 502.
  falla = true;
  const r = await api('POST', '/facturacion/despertar', {});
  assert.equal(r.status, 502);
  cfg = (await api('GET', '/facturacion/config')).data;
  assert.equal(cfg.disparo.ok, false);
  assert.match(cfg.disparo.error, /HTTP 500/);
  falla = false;

  // Apagada la facturación, no se despierta nada.
  await api('POST', `/facturaciones/${f2.id}/cancelar`, {});
  await api('PUT', '/facturacion/config', { activa: false });
  assert.equal((await api('POST', '/facturacion/despertar', {})).data.motivo, 'apagada');
});

test('«Urgente: revisarla ya» dispara al agente en GitHub Actions', async () => {
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 200);
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Urgente ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 6${String(Date.now()).slice(-6)}') WHERE id = ${Number(pedido.id)}`);
  const f = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data;
  assert.equal((await api('GET', `/records/order/${pedido.id}/facturacion`)).data.urgente, true);
  await sleep(1000);   // sin tarea programada, pedirla ya despertó al agente por GitHub: se cuenta desde acá
  const base = dispatches.length;

  // Una vendedora que no la pidió no puede.
  const vend = (await api('POST', '/users', { email: `vend.urg.${RUN}@formas.ar`, name: `Vale ${RUN}`, profile: 'comercial', role: 'member' })).data;
  asUser = vend.email;
  assert.ok([403, 404].includes((await api('POST', `/facturaciones/${f.id}/urgente`, {})).status));
  asUser = null;

  const r = await api('POST', `/facturaciones/${f.id}/urgente`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(dispatches.length, base + 1);
  assert.match(dispatches.at(-1).url, /\/github\/repos\/rodrigomateus-debug\/formas-facturacion-agente\/actions\/workflows\/agente\.yml\/dispatches$/);
  assert.equal(dispatches.at(-1).headers.authorization, 'Bearer prueba');
  assert.deepEqual(dispatches.at(-1).body, { ref: 'main', inputs: { solicitud: String(f.id) } });
  // Queda en el historial y no se repite enseguida.
  const v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.ok(v.actual.eventos.some((e) => e.tipo === 'urgente'));
  assert.equal((await api('POST', `/facturaciones/${f.id}/urgente`, {})).status, 429);
  assert.equal(dispatches.length, base + 1);

  // Con una pregunta abierta, no: primero hay que contestar.
  sql(`UPDATE facturaciones SET estado = 'con_preguntas', pregunta = '{"texto":"¿Mes anterior?"}' WHERE id = ${f.id}`);
  assert.equal((await api('POST', `/facturaciones/${f.id}/urgente`, {})).status, 409);

  // Si GitHub falla, se avisa y no queda registrado.
  const p2 = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Urgente2 ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 5${String(Date.now()).slice(-6)}') WHERE id = ${Number(p2.id)}`);
  const f2 = (await api('POST', `/records/order/${p2.id}/facturacion`, {})).data;
  falla = true;
  assert.equal((await api('POST', `/facturaciones/${f2.id}/urgente`, {})).status, 502);
  falla = false;
  await api('POST', `/facturaciones/${f.id}/cancelar`, {});
  await api('POST', `/facturaciones/${f2.id}/cancelar`, {});
});

// Pedido de Rodrigo (07/12/2026): «Facturar» dispara al agente y «Aprobar» hace que facture en el momento, sin esperar la tanda.
test('sin tarea programada, «Facturar» y «Aprobar» despiertan al agente por GitHub en el momento', { skip: canal !== 'github' && 'con tarea programada en .dev.vars' }, async () => {
  sql("DELETE FROM settings WHERE key = 'facturacion_disparo'");
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 200);
  const antes = dispatches.length;
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Al instante ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 4${String(Date.now()).slice(-6)}') WHERE id = ${Number(pedido.id)}`);
  const f = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data;
  for (let i = 0; i < 40 && dispatches.length === antes; i++) await sleep(100);
  assert.equal(dispatches.length, antes + 1);
  assert.ok(dispatches.at(-1).body.inputs.solicitud.split(',').includes(String(f.id)));   // la corrida repasa toda la cola
  let v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.eventos.at(-1).tipo, 'disparo');
  assert.equal((await api('GET', '/facturacion/config')).data.disparo.ok, true);

  // El agente la toma y propone (simulado): después, aprobar la despierta otra vez enseguida, aunque la haya tomado hace un minuto.
  sql(`UPDATE facturaciones SET estado = 'para_aprobar', tomada_at = NULL, huella = 'h-${RUN}', propuesta = '{"tabla":[],"body":{}}' WHERE id = ${f.id}`);
  const r = await api('POST', `/facturaciones/${f.id}/aprobar`, { huella: `h-${RUN}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (let i = 0; i < 40 && dispatches.length === antes + 1; i++) await sleep(100);
  assert.equal(dispatches.length, antes + 2);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.estado, 'aprobada');
  assert.equal(v.actual.eventos.at(-1).tipo, 'disparo');

  // Si GitHub falla, la aprobación igual queda y el error se ve en Configuración.
  falla = true;
  await api('POST', '/facturacion/despertar', {});
  falla = false;
  const cfg = (await api('GET', '/facturacion/config')).data;
  assert.equal(cfg.disparo.ok, false);
  assert.match(cfg.disparo.error, /GitHub HTTP 500/);
  await api('POST', `/facturaciones/${f.id}/cancelar`, {});
});
