// Aviso a Producción de los pedidos listos para avanzar (produccionAvisos.ts): cuando el comercial pasa un pedido a «Listo
// para producción», a cada persona de Producción le llega «Pedido nuevo para producción» (una vez), y el recordatorio
// «Sigue sin avanzar» de los que esperan desde antes de hoy (una vez). Mandarlos a mano es de administradores, también
// desde el conector. Usa el Hub como fuente de Producción (réplica a ClickUp apagada) y deja la configuración como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(90000 + Math.floor(Math.random() * 9000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae', listo: '3725360f-519b-4b18-a593-494d60a29c9f' };
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u, source = 'api') => (await call('POST', '/tokens', { name: `T ${u.name}`, source, user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

let antes = null;
after(async () => {
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  // Los avisos que dejó esta prueba (el recordatorio va a todas las personas de Producción de las otras pruebas, por todos los
  // PDV que quedaron listos) no salen por mail: si quedaran pendientes, ocuparían la tanda de la próxima corrida de avisos
  // (200) y las pruebas que esperan su mail (remitos) no lo verían.
  sql("UPDATE avisos SET sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), error = 'prueba' WHERE sent_at IS NULL AND kind IN ('pdv_nuevo', 'pdv_sin_avanzar')");
});

test('aviso a Producción: pedido nuevo listo para producción, una vez, y el recordatorio de los que siguen sin avanzar', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  // El punto de partida del aviso (lo que ya esperaba antes no se avisa como nuevo).
  await call('POST', '/produccion/avisos-nuevos', {});
  const ceci = await usuario('ceci-aviso', { profile: 'produccion' });
  const vera = await usuario('vera-aviso', { profile: 'comercial' });
  const C = { authorization: `Bearer ${await tokenDe(ceci)}` };
  const V = { authorization: `Bearer ${await tokenDe(vera)}` };
  const deCeci = async (kind) => (await call('GET', '/notificaciones?limite=100', undefined, C)).data.items.filter((n) => n.kind === kind && n.record_id === p.id);

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Aviso ${RUN}`, pdv_finnegans: NPDV, unidad_de_negocio: 'CORPORATE',
    cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}', '$.cliente_clickup', 'Cliente ${RUN}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'AV${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'AW${RUN}', 'Taza ${RUN}', 50)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});   // el Hub arma el PDV

  // Confirmado todavía no: no hay aviso.
  await call('POST', '/produccion/avisos-nuevos', {});
  assert.equal((await deCeci('pdv_nuevo')).length, 0);

  // El comercial lo pasa a «Listo para producción»: a Ceci le llega enseguida, con el PDV, el cliente y cuántos productos.
  await call('PATCH', `/records/order/${p.id}`, { props: { hs_pipeline_stage: STAGE.listo } });
  let n = [];
  for (let i = 0; i < 20 && !n.length; i++) { await esperar(250); n = await deCeci('pdv_nuevo'); }
  assert.equal(n.length, 1, 'le llegó el aviso');
  assert.match(n[0].texto, new RegExp(`PDV ${NPDV} · Cliente ${RUN}.*2 productos`));
  // A una vendedora, no.
  assert.equal((await call('GET', '/notificaciones?limite=100', undefined, V)).data.items.filter((x) => x.kind === 'pdv_nuevo' && x.record_id === p.id).length, 0);
  // Una sola vez.
  await call('POST', '/produccion/avisos-nuevos', {});
  assert.equal((await deCeci('pdv_nuevo')).length, 1);

  // Pasó un día: el recordatorio (una vez).
  sql(`UPDATE changes SET changed_at = '${new Date(Date.now() - 2 * 86_400_000).toISOString()}' WHERE record_id = ${p.id} AND prop = 'hs_pipeline_stage'`);
  await call('POST', '/produccion/avisos-nuevos', {});
  await call('POST', '/produccion/avisos-nuevos', {});
  const r = await deCeci('pdv_sin_avanzar');
  assert.equal(r.length, 1);
  assert.match(r[0].texto, /^Sigue sin avanzar desde el/);

  // Mandarlos a mano es de administradores, también desde el conector.
  assert.equal((await call('POST', '/produccion/avisos-nuevos', {}, C)).status, 403);
  assert.equal((await mcpDe(await tokenDe(ceci, 'mcp'))('produccion_avisos_nuevos')).isError, true);
  const admin = (await call('GET', '/me')).data;
  const a = await mcpDe(await tokenDe(admin, 'mcp'))('produccion_avisos_nuevos');
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.ok(a.structuredContent.nuevos && a.structuredContent.recordatorio);
});
