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
let falla = false;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    avisos.push({ headers: req.headers, body: JSON.parse(body || '{}') });
    if (falla) { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"caído"}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'routine_fire', claude_code_session_id: `session_${avisos.length}`, claude_code_session_url: `https://claude.ai/code/session_${avisos.length}` }));
  });
});
await new Promise((r) => server.listen(8791, r));
after(async () => { asUser = null; await api('PUT', '/facturacion/config', { activa: false }); server.close(); });
const esperarAvisos = async (n) => { for (let i = 0; i < 40 && avisos.length < n; i++) await sleep(100); };

test('el Hub despierta al agente cuando hay algo para hacer', async () => {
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
