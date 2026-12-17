// «EOS - KPIs» del Inicio comercial (pedido de Rodrigo del 17/12/2026; src/worker/eos.ts, web/src/pages/Eos.tsx): por unidad
// (Formas Shop, NoEstres y Corporate), estimación de los próximos 7 días, pedidos y ventas de los últimos 7 días. Las cuentas de atípicos
// se prueban solas; lo demás, con el CRM corriendo (npm run dev).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cuartil, topeAtipicos } from '../src/worker/eosCalc.ts';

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
const SHOP = 57132078, NOESTRES = 57393663, CORPORATE = 58079782;
const usuario = async (nombre, extra) => {
  const r = await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const diaAr = (dias) => new Date(Date.now() - 3 * 3_600_000 - dias * 86_400_000).toISOString().slice(0, 10);
// La fecha del pedido viene de Finnegans y es de solo lectura: se pone directo en la base local.
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const pedido = async (owner, unidad, monto, dias, extra = {}) => {
  const r = await call('POST', '/records/order', { props: { hs_order_name: `EOS ${RUN} ${unidad} ${dias}`, unidad_de_negocio: unidad, hs_total_price: monto, owner_id: owner, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  sql(`UPDATE records SET props = json_set(props, '$.fecha_pedido', '${diaAr(dias)}') WHERE id = ${Number(r.data.id)}`);
  return r.data;
};

test('atípicos: cuartiles y tope de Tukey (Q3 + 1,5 × IQR, en logaritmo)', () => {
  assert.equal(cuartil([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(cuartil([1, 2, 3, 4], 0.25), 1.75);
  assert.equal(cuartil([], 0.5), null);
  // Ocho tickets normales y uno enorme: el tope deja afuera solo el enorme.
  const montos = [100, 120, 130, 150, 160, 180, 200, 210, 5000];
  const tope = topeAtipicos(montos);
  assert.ok(tope > 210 && tope < 5000, String(tope));
  // Con menos de 8 montos (o sin monto) no se filtra nada.
  assert.equal(topeAtipicos([100, 200, 0, 0, 0, 0, 0, 0, 0]), null);
  // Tickets asimétricos (muchos chicos, algunos grandes, como en Shop): los grandes normales no quedan afuera.
  const shop = [200, 250, 300, 300, 400, 450, 500, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000, 20000];
  const t = topeAtipicos(shop);
  assert.ok(t > 3000 && t < 20000, String(t));
});

test('KPIs EOS: un bloque por unidad de la persona, pedidos y ventas de los últimos 7 días', async () => {
  const luli = await usuario('luli-eos', { teams: [SHOP, NOESTRES] });
  const ana = await usuario('ana-eos', { teams: [SHOP] });
  const corp = await usuario('corp-eos', { teams: [CORPORATE] });
  const L = { 'x-dev-user': luli.email };
  await pedido(luli.id, 'FORMAS SHOP', 1000, 0);
  await pedido(luli.id, 'FORMAS SHOP', 2000, 6);
  await pedido(luli.id, 'FORMAS SHOP', 400, 9);                                    // semana anterior
  await pedido(luli.id, 'FORMAS SHOP', 9999, 20);                                  // fuera de las dos semanas
  await pedido(luli.id, 'NO ESTRÉS', 500, 2);
  await pedido(luli.id, 'CORPORATE', 7777, 1);                                     // otra unidad: no cuenta
  await pedido(luli.id, 'FORMAS SHOP', 3000, 1, { hs_pipeline_stage: '3c85a297-e9ce-400b-b42e-9f16853d69d6' });   // anulado

  const r = await call('GET', '/dashboard/eos', undefined, L);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.unidades.map((u) => u.unidad), ['shop', 'noestres'], 'las dos, Shop arriba');
  const [shop, ne] = r.data.unidades;
  assert.deepEqual(shop.pedidos, { n: 2, monto: 3000 });
  assert.deepEqual([shop.semana_anterior.n, shop.semana_anterior.monto], [1, 400]);
  assert.deepEqual(ne.pedidos, { n: 1, monto: 500 });
  assert.equal(typeof shop.estimacion.monto, 'number');

  // Ventas no ve los de otra persona: pide los de Ana y le da los suyos.
  const otra = await call('GET', `/dashboard/eos?owner=${ana.id}`, undefined, L);
  assert.deepEqual(otra.data.unidades.map((u) => u.pedidos), r.data.unidades.map((u) => u.pedidos));
  // Ana es solo de Shop; la de Corporate ve su bloque de Corporate (desde el 17/12/2026).
  assert.deepEqual((await call('GET', '/dashboard/eos', undefined, { 'x-dev-user': ana.email })).data.unidades.map((u) => u.unidad), ['shop']);
  assert.deepEqual((await call('GET', '/dashboard/eos', undefined, { 'x-dev-user': corp.email })).data.unidades.map((u) => u.unidad), ['corporate']);
  // Admin: los de la vendedora que elija, filtrando unidades; y los de todo el equipo, las dos.
  const deLuli = await call('GET', `/dashboard/eos?owner=${luli.id}&unidades=noestres`);
  assert.deepEqual(deLuli.data.unidades.map((u) => [u.unidad, u.pedidos.n]), [['noestres', 1]]);
  const todos = await call('GET', '/dashboard/eos?owner=all');
  assert.deepEqual(todos.data.unidades.map((u) => u.unidad), ['shop', 'noestres', 'corporate']);
  // Ventas sin equipo a cargo no puede pedir «equipo».
  assert.equal((await call('GET', '/dashboard/eos?owner=equipo', undefined, L)).status, 403);
  assert.ok(todos.data.unidades[0].pedidos.n >= 2);
  // Marketing y Producción: no (no ven pedidos ni ventas).
  const mkt = await usuario('mkt-eos', { perfiles: ['marketing'], teams: [SHOP] });
  assert.equal((await call('GET', '/dashboard/eos', undefined, { 'x-dev-user': mkt.email })).status, 403);
  const prod = await usuario('prod-eos', { profile: 'produccion', perfiles: ['produccion'], teams: [SHOP] });
  assert.equal((await call('GET', '/dashboard/eos', undefined, { 'x-dev-user': prod.email })).status, 403);
});

test('KPIs EOS: negocios con monto atípico no entran en la estimación y se listan aparte', async () => {
  const vera = await usuario('vera-eos', { teams: [SHOP] });
  // Nueve ganados con ticket normal (para que haya tope) y uno abierto enorme.
  const etapas = (await call('GET', '/meta')).data.pipelines.find((p) => p.id === 'default').stages;
  const ganada = etapas.find((s) => s.is_won).id;
  for (let i = 0; i < 9; i++) {
    const r = await call('POST', '/records/deal', { props: { dealname: `EOS ganado ${RUN} ${i}`, pipeline: 'default', dealstage: ganada, amount: 100000 + i * 10000, closedate: diaAr(10 + i), owner_id: vera.id } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  const grande = await call('POST', '/records/deal', { props: { dealname: `EOS enorme ${RUN}`, pipeline: 'default', dealstage: 'decisionmakerboughtin', amount: 900_000_000_000, owner_id: vera.id } });
  assert.equal(grande.status, 201, JSON.stringify(grande.data));
  const r = await call('GET', `/dashboard/eos?owner=${vera.id}`);
  const e = r.data.unidades[0].estimacion;
  assert.ok(e.atipicos.tope > 0, JSON.stringify(e.atipicos));
  assert.ok(e.atipicos.negocios.some((n) => n.id === grande.data.id), 'el enorme está entre los atípicos');
  assert.ok(e.monto < 900_000_000_000, 'y no suma a la estimación');
});

test('KPIs EOS: la gerencia ve los de todo su equipo, o los de alguien de su equipo, y no los de otro equipo', async () => {
  const jefa = await usuario('jefa-eos', { teams: [NOESTRES] });
  assert.equal((await call('PATCH', `/users/${jefa.id}`, { gerencia_team: NOESTRES })).status, 200);
  const una = await usuario('una-eos', { teams: [NOESTRES] });
  const afuera = await usuario('afuera-eos', { teams: [SHOP] });
  const J = { 'x-dev-user': jefa.email };
  await pedido(una.id, 'NO ESTRÉS', 1500, 1);
  await pedido(afuera.id, 'FORMAS SHOP', 8000, 1);
  try {
    // Sin elegir: todo su equipo (la unidad que gerencia), igual que «equipo» y que lo que ve un administrador de la unidad.
    const def = await call('GET', '/dashboard/eos', undefined, J);
    assert.equal(def.status, 200, JSON.stringify(def.data));
    assert.equal(def.data.owner, 'equipo');
    assert.deepEqual(def.data.unidades.map((u) => u.unidad), ['noestres']);
    const admin = (await call('GET', '/dashboard/eos?owner=all&unidades=noestres')).data.unidades[0];
    assert.deepEqual(def.data.unidades[0].pedidos, admin.pedidos);
    assert.ok(def.data.unidades[0].pedidos.n >= 1);
    // Alguien de su equipo: sus números.
    const deUna = await call('GET', `/dashboard/eos?owner=${una.id}`, undefined, J);
    assert.deepEqual(deUna.data.unidades.map((u) => [u.unidad, u.pedidos.n, u.pedidos.monto]), [['noestres', 1, 1500]]);
    // Alguien de otro equipo: no; le da los suyos.
    const deAfuera = await call('GET', `/dashboard/eos?owner=${afuera.id}`, undefined, J);
    assert.equal(deAfuera.data.owner, jefa.id);
    assert.deepEqual(deAfuera.data.unidades.map((u) => u.pedidos.n), [0]);
    // «all» no es para la gerencia: lo suyo.
    assert.equal((await call('GET', '/dashboard/eos?owner=all', undefined, J)).data.owner, jefa.id);
    // Por el conector, lo mismo.
    const tok = (await call('POST', '/tokens', { name: `MCP ${jefa.name}`, source: 'mcp', user_id: jefa.id })).data.token;
    const mcp = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kpis_eos', arguments: {} } }) })).json();
    assert.deepEqual(mcp.result.structuredContent, def.data);
  } finally {
    await call('PATCH', `/users/${jefa.id}`, { gerencia_team: null });
  }
});
