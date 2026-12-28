// No conformidades, parte 5 (src/worker/ncPlazos.ts, ncNumeros.ts): plazos por paso en días hábiles con feriados, el motivo
// al cambiar la fecha comprometida, el recordatorio de cada mañana con su escalamiento, los números y el conector.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => JSON.parse(enLaBase(command))[0].results;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const avisosNc = async (u, id) => (await call('GET', '/notificaciones?limite=100', undefined, como(u))).data.items.filter((n) => n.kind === 'nc' && n.nc_id === id);
// De a 100: ninguno se repite, ni con los que pone el Hub, que siempre usa el siguiente al más alto.
let ultimo = 960000 + Math.floor(Math.random() * 30000);
const nueva = (extra) => {
  const numero = (ultimo += 100);
  const cols = { numero, fecha_reclamo: '2026-12-24', canal: 'Cliente', destino: 'Producción', descripcion: `Plazos ${RUN}`, estado: 'Pendiente de aprobación', origen: 'hub',
    created_at: '2026-12-24T15:00:00.000Z', updated_at: '2026-12-24T15:00:00.000Z', ...extra };
  const k = Object.keys(cols);
  return sql(`INSERT INTO no_conformidades (${k.join(', ')}) VALUES (${k.map((x) => (cols[x] == null ? 'NULL' : typeof cols[x] === 'number' ? cols[x] : `'${cols[x]}'`)).join(', ')}) RETURNING id`)[0].id;
};

const st = {};
before(async () => {
  st.ana = await usuario('ana-ncpl', { profile: 'comercial' });
  st.pia = await usuario('pia-ncpl', { profile: 'produccion' });
  st.martin = await usuario('martin-ncpl', { profile: 'comercial' });
  st.antes = (await call('GET', '/no-conformidades/avisos')).data;
  await call('PUT', '/no-conformidades/avisos', { ...st.antes, produccion: [st.pia.id], grave: [st.martin.id] });
});
after(async () => { if (st.antes) await call('PUT', '/no-conformidades/avisos', st.antes); });

test('plazos por paso, en días hábiles y sin feriados', async () => {
  // Cargada el jueves 24/12/2026: el 25 es feriado y el 26 y 27 fin de semana, así que tomarla vence el lunes 28.
  const id = nueva({ severidad: 'Crítica' });
  let d = (await call('GET', `/no-conformidades/${id}`)).data;
  assert.equal(d.etapa, 'tomar');
  assert.equal(d.vence, '2026-12-28');
  // Crítica: 2 días hábiles desde el reclamo para el cliente (28 y 29).
  assert.equal(d.vence_cliente, '2026-12-29');
  // Con responsable, el paso es decidir qué hacemos (3 hábiles desde la carga: 28, 29 y 30); con la acción, resolverla.
  sql(`UPDATE no_conformidades SET responsable_id = ${st.pia.id} WHERE id = ${id}`);
  d = (await call('GET', `/no-conformidades/${id}`)).data;
  assert.equal(d.etapa, 'proponer');
  assert.equal(d.vence, '2026-12-30');
  sql(`UPDATE no_conformidades SET accion = 'Reponer' WHERE id = ${id}`);
  d = (await call('GET', `/no-conformidades/${id}`)).data;
  assert.equal(d.etapa, 'resolver');
  assert.equal(d.vence, '2026-12-29');
  sql(`UPDATE no_conformidades SET deleted_at = '2026-12-24' WHERE id = ${id}`);
});

test('cambiar la fecha comprometida pide el motivo, que queda en el historial', async () => {
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `Plazos ${RUN}`, owner_id: st.ana.id } })).data;
  const n = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Fecha ${RUN}`, severidad: 'Leve' }, como(st.ana))).data;
  assert.equal(n.etapa, 'tomar');
  assert.equal(n.vencida, false);
  assert.equal((await call('PATCH', `/no-conformidades/${n.id}`, { fecha_solucion: '2027-01-15' }, como(st.pia))).status, 200, 'la primera vez, sin motivo');
  const r = await call('PATCH', `/no-conformidades/${n.id}`, { fecha_solucion: '2027-01-20' }, como(st.pia));
  assert.equal(r.status, 400);
  assert.match(r.data.error, /motivo_fecha/);
  const ok = await call('PATCH', `/no-conformidades/${n.id}`, { fecha_solucion: '2027-01-20', motivo_fecha: 'El proveedor reprogramó la entrega' }, como(st.pia));
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.historial.some((h) => h.campo === 'motivo del cambio de fecha' && h.a === 'El proveedor reprogramó la entrega'));
});

test('el recordatorio: al responsable o al área, y lo atrasado y grave sube una sola vez', async () => {
  // Una Grave sin tomar, de hace mucho: el aviso va al área (Pía) y sube a Martín.
  const id = nueva({ severidad: 'Grave', fecha_reclamo: '2026-10-01', created_at: '2026-10-01T15:00:00.000Z' });
  st.vieja = id;
  assert.equal((await call('POST', '/no-conformidades/recordatorios', undefined, como(st.pia))).status, 403);
  const r = await call('POST', '/no-conformidades/recordatorios');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const aPia = await avisosNc(st.pia, id), aMartin = await avisosNc(st.martin, id);
  assert.equal(aPia.length, 1);
  assert.match(aPia[0].texto, /Recordatorio · tomarla, venció el 02\/10/);
  assert.equal(aMartin.length, 1);
  assert.match(aMartin[0].texto, /Atrasada · tomarla/);
  // Al día siguiente: el recordatorio vuelve, el escalamiento no (misma etapa).
  await call('POST', '/no-conformidades/recordatorios');
  assert.equal((await avisosNc(st.pia, id)).length, 2);
  assert.equal((await avisosNc(st.martin, id)).length, 1);
  // La lista filtra las vencidas.
  assert.ok((await call('GET', '/no-conformidades?vencidas=1', undefined, como(st.pia))).data.items.some((n) => n.id === id));
});

test('números: cada uno los de lo que ve; el conector da lo mismo', async () => {
  const deP = await call('GET', '/no-conformidades/numeros?desde=2026-10-01&hasta=2026-10-31', undefined, como(st.pia));
  assert.equal(deP.status, 200, JSON.stringify(deP.data));
  assert.ok(deP.data.nuevas >= 1);
  assert.ok(deP.data.graves_atrasadas.some((a) => a.id === st.vieja));
  const deA = (await call('GET', '/no-conformidades/numeros?desde=2026-10-01&hasta=2026-10-31', undefined, como(st.ana))).data;
  assert.ok(!deA.graves_atrasadas.some((a) => a.id === st.vieja), 'Ana no la ve');
  assert.equal((await call('GET', '/no-conformidades/numeros?desde=2026-11-01&hasta=2026-10-01', undefined, como(st.pia))).status, 400);
  const pia = mcpDe(await tokenDe(st.pia));
  const m = await pia('tools/call', { name: 'no_conformidades_numeros', arguments: { desde: '2026-10-01', hasta: '2026-10-31' } });
  assert.ok(!m.isError, JSON.stringify(m));
  const v = JSON.parse(m.content[0].text);
  assert.equal(v.nuevas, deP.data.nuevas);
  sql(`UPDATE no_conformidades SET deleted_at = '2026-12-24' WHERE id = ${st.vieja}`);
});
