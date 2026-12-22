// Responsable de Producción automático (produccionAsignar.ts): apenas el PDV de un pedido entra a Producción (desde el
// 21/12/2026; antes, al pasar a «Listo para producción»), el PDV y
// sus productos sin nadie quedan asignados a la persona de Producción de su unidad (Formas Shop y NoEstres a una,
// Corporate a otra), una sola vez: si después lo reasignan o le sacan la asignación, no se vuelve a pisar. La configuración
// la cambian Producción y los administradores; completar los de antes, solo administradores; lo mismo desde el conector.
// Usa el Hub como fuente de Producción (réplica a ClickUp apagada) y deja la configuración como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
// Rango propio (300000 a 389999): varias pruebas sortean su PDV entre 80000 y 89999 y, si salía el mismo número, el Hub no
// armaba el PDV de este pedido (PDV_EN_OTRO_PEDIDO_SQL).
const BASE = 300000 + Math.floor(Math.random() * 90000);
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

let antes = null, antesAsignar = null;
after(async () => {
  // Directo en la base: los responsables de antes pueden no ser válidos acá (la ruta los rechazaría).
  if (antesAsignar) sql(`INSERT OR REPLACE INTO settings (key, value) VALUES ('produccion_asignar', '${JSON.stringify({ por_unidad: antesAsignar.por_unidad, desde: antesAsignar.desde }).replace(/'/g, "''")}')`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  sql("UPDATE avisos SET sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), error = 'prueba' WHERE sent_at IS NULL AND kind IN ('pdv_nuevo', 'pdv_sin_avanzar')");
});

// Un pedido de Finnegans con dos productos y su PDV armado por el Hub.
async function pedido(n, unidad, etapa = STAGE.confirmado) {
  const npdv = String(BASE + n);
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Asignar ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: unidad,
    cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: etapa, fecha_de_entrega: '2026-12-30' } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'AS${n}${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'AT${n}${RUN}', 'Taza ${RUN}', 50)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});   // el Hub arma el PDV
  return p;
}
const pdvDe = async (id) => (await call('GET', `/produccion?unidades=${encodeURIComponent('FORMAS SHOP,CORPORATE,NO ESTRÉS,MERCADO LIBRE')}`)).data.pdvs.find((x) => x.record_id === id);
async function esperarAsignado(id, quiere) {
  let pdv = null;
  for (let i = 0; i < 20; i++) { pdv = await pdvDe(id); if (pdv && JSON.stringify(pdv.asignados) === JSON.stringify(quiere)) break; await esperar(250); }
  return pdv;
}

test('responsable automático al entrar el PDV: por unidad, una vez, sin pisar reasignaciones', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  await call('PUT', '/produccion/config', { replica_clickup: false });
  antesAsignar = (await call('GET', '/produccion/asignar')).data;
  const ceci = await usuario('ceci-asig', { profile: 'produccion' });
  const sole = await usuario('sole-asig', { profile: 'produccion' });
  const vera = await usuario('vera-asig', { profile: 'comercial' });
  const CU = { ceci: 7_000_000 + Math.floor(Math.random() * 900_000) };
  CU.sole = CU.ceci + 1;
  sql(`INSERT INTO clickup_personas (clickup_id, nombre, user_id) VALUES (${CU.ceci}, 'Ceci ${RUN}', ${ceci.id}), (${CU.sole}, 'Sole ${RUN}', ${sole.id})`);
  const C = { authorization: `Bearer ${await tokenDe(ceci)}` };
  const V = { authorization: `Bearer ${await tokenDe(vera)}` };

  // La configuración: una vendedora no la ve ni la cambia; Producción sí, y solo con personas de Producción.
  assert.equal((await call('GET', '/produccion/asignar', undefined, V)).status, 403);
  assert.equal((await call('PUT', '/produccion/asignar', { por_unidad: { CORPORATE: sole.id } }, V)).status, 403);
  assert.equal((await call('PUT', '/produccion/asignar', { por_unidad: { CORPORATE: vera.id } }, C)).status, 400);
  const g = await call('PUT', '/produccion/asignar', { por_unidad: { 'FORMAS SHOP': ceci.id, NOESTRES: ceci.id, 'MERCADO LIBRE': ceci.id, CORPORATE: sole.id } }, C);
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.por_unidad['NO ESTRÉS'], ceci.id, 'NOESTRES se reconoce sin tilde ni espacio');
  assert.ok(g.data.responsables.some((r) => r.id === sole.id));

  // Pedido confirmado: apenas el Hub arma el PDV («Ingreso de pedido»), Formas Shop a Ceci y Corporate a Soledad; el PDV
  // y sus productos.
  const shop = await pedido(1, 'FORMAS SHOP');
  const corp = await pedido(2, 'CORPORATE');
  let ps = await esperarAsignado(shop.id, [CU.ceci]);
  assert.deepEqual(ps.asignados, [CU.ceci]);
  assert.ok(ps.articulos.length >= 2 && ps.articulos.every((a) => JSON.stringify(a.asignados) === JSON.stringify([CU.ceci])), 'los productos también');
  const pc = await esperarAsignado(corp.id, [CU.sole]);
  assert.deepEqual(pc.asignados, [CU.sole]);

  // Le sacan la asignación: no se vuelve a pisar, ni en la corrida ni volviendo a pasar por Listo.
  assert.equal((await call('PATCH', `/produccion/${ps.task_id}`, { campo: 'asignados', valor: [] }, C)).status, 200);
  await call('PATCH', `/records/order/${shop.id}`, { props: { hs_pipeline_stage: STAGE.confirmado } });
  await call('PATCH', `/records/order/${shop.id}`, { props: { hs_pipeline_stage: STAGE.listo } });
  await call('POST', '/integrations/clickup/sync', {});
  await esperar(800);
  ps = await pdvDe(shop.id);
  assert.deepEqual(ps.asignados, [], 'sin asignación queda así');
  // Reasignar a otra persona también queda.
  assert.equal((await call('PATCH', `/produccion/${pc.task_id}`, { campo: 'asignados', valor: [CU.ceci] }, C)).status, 200);
  await call('POST', '/integrations/clickup/sync', {});
  assert.deepEqual((await pdvDe(corp.id)).asignados, [CU.ceci]);

  // Un pedido que nace ya en Listo: queda asignado cuando el Hub arma su PDV.
  const ne = await pedido(3, 'NO ESTRÉS', STAGE.listo);
  assert.deepEqual((await esperarAsignado(ne.id, [CU.ceci])).asignados, [CU.ceci]);

  // Un PDV de antes de que existiera esto: no se toca solo; se completa a mano (solo administradores).
  const viejo = await pedido(4, 'CORPORATE');
  sql(`DELETE FROM produccion_auto_asignado WHERE record_id = ${viejo.id}`);
  sql(`UPDATE produccion SET asignados = '[]' WHERE record_id = ${viejo.id} OR pdv_task IN (SELECT task_id FROM produccion WHERE record_id = ${viejo.id} AND es_pdv = 1)`);
  sql(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', '${STAGE.listo}'), created_at = '2020-01-01T00:00:00Z' WHERE id = ${viejo.id}`);
  await call('POST', '/integrations/clickup/sync', {});
  assert.deepEqual((await pdvDe(viejo.id)).asignados, [], 'lo de antes no se toca solo');
  const est = (await call('GET', '/produccion/asignar', undefined, C)).data;
  assert.ok(est.sin_asignar.some((x) => x.record_id === viejo.id && x.anterior), 'aparece para completar');
  assert.ok(!est.sin_asignar.some((x) => x.record_id === shop.id), 'el que le sacaron a mano no se ofrece');
  assert.equal((await call('POST', '/produccion/asignar/completar', {}, C)).status, 403);
  assert.equal((await mcpDe(await tokenDe(ceci, 'mcp'))('produccion_asignar_completar')).isError, true);
  const admin = (await call('GET', '/me')).data;
  const mcpAdmin = mcpDe(await tokenDe(admin, 'mcp'));
  const r = await mcpAdmin('produccion_asignar_completar');
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.deepEqual((await pdvDe(viejo.id)).asignados, [CU.sole]);

  // El conector: mirar (Producción sí, Ventas no) y cambiar.
  const m = await mcpDe(await tokenDe(ceci, 'mcp'))('produccion_asignar');
  assert.equal(m.isError, undefined, m.content?.[0]?.text);
  assert.equal(m.structuredContent.por_unidad.CORPORATE, sole.id);
  assert.equal((await mcpDe(await tokenDe(vera, 'mcp'))('produccion_asignar')).isError, true);
  const cg = await mcpAdmin('produccion_asignar_guardar', { por_unidad: { CORPORATE: ceci.id } });
  assert.equal(cg.isError, undefined, cg.content?.[0]?.text);
  assert.equal((await call('GET', '/produccion/asignar')).data.por_unidad.CORPORATE, ceci.id);
});
