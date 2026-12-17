// Cuántos mensajes tiene cada PDV en Producción (Rodrigo 17/12/2026: «el iconito con la cantidad, como ClickUp»;
// produccion.ts, mensajesDePedidos). Cuenta la conversación del pedido y, solo para el equipo (Producción, Logística,
// Depósito y admin), el chat interno; sin los borrados. Lo mismo por el conector de Claude (produccion, con_mensajes).
// Arma el PDV en el Hub (réplica a ClickUp apagada) y deja la configuración como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(70000 + Math.floor(Math.random() * 9000));
const STAGE_CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body, como) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

let antes = null;
after(async () => { if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });

test('Producción: cuántos mensajes tiene cada PDV, por perfil y desde Claude', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const ceci = await usuario('ceci-msj', { profile: 'produccion' });
  const andrea = await usuario('andrea-msj', { profile: 'comercial' });

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Mensajes ${RUN}`, pdv_finnegans: NPDV, owner_id: andrea.id,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE_CONFIRMADO, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${RUN}', 'Gorra ${RUN}', 100)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async (como) => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1', undefined, como)).data.pdvs?.find((x) => x.npdv === NPDV);
  assert.ok(await pdv(), 'el PDV está en Producción');

  // Sin mensajes: nada (la pantalla no muestra el globito).
  assert.equal((await pdv()).mensajes, null);

  // Dos de todos, uno interno y uno borrado.
  const url = `/records/order/${p.id}/conversacion`;
  for (const body of ['¿Cuándo entra al impresor?', 'Mañana a la mañana']) assert.equal((await call('POST', url, { body }, ceci.email)).status, 201);
  assert.equal((await call('POST', url, { body: 'Vinieron 10 fallados', interno: true }, ceci.email)).status, 201);
  const borrado = await call('POST', url, { body: 'me equivoqué' }, ceci.email);
  assert.equal((await call('DELETE', `/mensajes/${borrado.data.id}`, undefined, ceci.email)).status < 300, true);

  // Producción (y admin): los de todos y el interno.
  const deCeci = (await pdv(ceci.email)).mensajes;
  assert.deepEqual([deCeci.total, deCeci.conversacion, deCeci.interno], [3, 2, 1], JSON.stringify(deCeci));
  assert.equal((await pdv()).mensajes.total, 3);
  // El comercial (dueño del pedido) mira Producción: solo los de todos; el interno ni se cuenta.
  const deAndrea = await pdv(andrea.email);
  if (deAndrea) assert.deepEqual([deAndrea.mensajes.total, deAndrea.mensajes.interno], [2, 0], JSON.stringify(deAndrea.mensajes));

  // Desde Claude: el mismo dato y «con_mensajes» (solo los que tienen, los de más discusión primero).
  const r = await mcp(await tokenDe(ceci), 'produccion', { cerrados: true, unidades: ['CORPORATE'], con_mensajes: true, limite: 200 });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  const lista = r.structuredContent.pdvs;
  assert.ok(lista.every((x) => x.mensajes?.total > 0), 'solo los que tienen mensajes');
  assert.ok(lista.every((x, i) => i === 0 || lista[i - 1].mensajes.total >= x.mensajes.total), 'los de más mensajes primero');
  assert.equal(lista.find((x) => x.npdv === NPDV)?.mensajes.total, 3);
});
