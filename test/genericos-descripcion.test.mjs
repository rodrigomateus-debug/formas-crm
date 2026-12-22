// Artículos genéricos de Finnegans (pedido de Rodrigo del 21/12/2026): un SKU genérico («PICPS_GE_…» = «PRODUCCION SIMPLE
// HOGAR & TIEMPO LIBRE GENERICO») lleva el producto real en la descripción del renglón. El Hub tiene que:
// - armar el artículo de Producción con esa descripción, no con el nombre de la ficha genérica;
// - mostrar el tipo corto con su color («Producción simple», «Desarrollo»…), en Producción y en el pedido;
// - marcar «sin detalle» el genérico cuyo renglón no dice nada y dejar que Producción le ponga nombre (pantalla y Claude);
// - no dejar renombrar así un artículo normal del pedido, ni a Ventas.
// Datos inventados. Necesita la réplica a ClickUp apagada (la prueba la apaga y la deja como estaba).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(80000 + Math.floor(Math.random() * 9000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae' };
const SKU_PS = `PICPS_GE_${RUN}`.toUpperCase(), SKU_D = `PICD_GE_${RUN}`.toUpperCase(), SKU_X = `PIC_GE_X${RUN}`.toUpperCase(), NORMAL = `TAZ${RUN}`.toUpperCase();
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

let antes = null, pedidoId = null;
after(async () => {
  if (pedidoId) sql(`UPDATE avisos SET sent_at = COALESCE(sent_at, '2026-01-01T00:00:00Z') WHERE record_id = ${pedidoId}`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

const pdvDe = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === NPDV);

test('genérico de Finnegans: el nombre sale de la descripción, con el tipo corto y renombrable', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Genéricos ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  pedidoId = p.id;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  // Las fichas: tres genéricas (una de un tipo que no está en la lista) y una normal.
  sql(`INSERT OR REPLACE INTO products (code, name, checked_at) VALUES ('${SKU_PS}', 'PRODUCCION SIMPLE HOGAR & TIEMPO LIBRE GENERICO', '2999-01-01'),
    ('${SKU_D}', 'DESARROLLO TEXTIL GENERICO', '2999-01-01'), ('${SKU_X}', 'REVENTA OFICINA GENERICO', '2999-01-01'), ('${NORMAL}', 'TAZA DE PRUEBA ${RUN}', '2999-01-01')`);
  sql(`INSERT INTO line_items (record_id, position, code, description, quantity) VALUES
    (${p.id}, 0, '${SKU_PS}', 'Bolso de prueba ${RUN}', 3), (${p.id}, 1, '${SKU_D}', '.', 10),
    (${p.id}, 2, '${SKU_X}', 'Agenda de prueba ${RUN}', 5), (${p.id}, 3, '${NORMAL}', 'detalle de la taza', 20)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});

  let pdv = await pdvDe();
  assert.ok(pdv, 'el Hub armó el PDV');
  const nombres = pdv.articulos.map((a) => a.nombre);
  // El genérico con descripción toma la descripción; el que dice «.» queda con la ficha y «sin detalle»; el normal, su ficha.
  const bolso = pdv.articulos.find((a) => a.nombre === `Bolso de prueba ${RUN}`);
  assert.ok(bolso, JSON.stringify(nombres));
  assert.deepEqual(bolso.generico, { sku: SKU_PS, tipo: 'Producción simple', color: '#2563eb' });
  assert.ok(!bolso.sin_detalle);
  const des = pdv.articulos.find((a) => a.generico?.sku === SKU_D);
  assert.equal(des.nombre, 'DESARROLLO TEXTIL GENERICO');
  assert.equal(des.generico.tipo, 'Desarrollo');
  assert.equal(des.sin_detalle, true);
  // Un tipo que no está en la lista cae solo: la primera palabra, en gris.
  const otro = pdv.articulos.find((a) => a.nombre === `Agenda de prueba ${RUN}`);
  assert.deepEqual(otro.generico, { sku: SKU_X, tipo: 'Reventa', color: '#64748b' });
  const taza = pdv.articulos.find((a) => a.nombre === `TAZA DE PRUEBA ${RUN}`);
  assert.ok(taza && !taza.generico, JSON.stringify(nombres));

  // En el pedido: el mismo nombre y el tipo; la taza sigue con su ficha y su descripción.
  const prods = (await call('GET', `/records/order/${p.id}/products`)).data;
  const enPedido = (code) => prods.items.find((i) => i.code === code);
  assert.equal(enPedido(SKU_PS).name, `Bolso de prueba ${RUN}`);
  assert.equal(enPedido(SKU_PS).generico.tipo, 'Producción simple');
  assert.equal(enPedido(NORMAL).name, `TAZA DE PRUEBA ${RUN}`);
  assert.equal(enPedido(NORMAL).description, 'detalle de la taza');
  assert.ok(!enPedido(NORMAL).generico);

  // Producción le pone nombre al que vino sin detalle, desde Claude; la marca se va.
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP GEN ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'produccion_subarticulo', { tarea: des.task_id, accion: 'renombrar', nombre: `Remera de prueba ${RUN}` });
  assert.ok(!r.isError, JSON.stringify(r));
  pdv = await pdvDe();
  const des2 = pdv.articulos.find((a) => a.task_id === des.task_id);
  assert.equal(des2.nombre, `Remera de prueba ${RUN}`);
  assert.equal(des2.generico.tipo, 'Desarrollo', 'sigue siendo genérico por su SKU');
  assert.ok(!des2.sin_detalle);

  // Un artículo normal del pedido no se renombra así, ni foto ni borrar en un genérico.
  assert.equal((await call('PATCH', `/produccion/${taza.task_id}/pieza`, { nombre: 'Otra cosa' })).status, 400);
  assert.equal((await call('DELETE', `/produccion/${bolso.task_id}/pieza`)).status, 400);
  // Ventas no renombra.
  const u = (await call('POST', '/users', { email: `ventas-gen-${RUN}@formas.ar`, name: `Ventas gen ${RUN}`, role: 'member', profile: 'ventas' })).data;
  assert.equal((await call('PATCH', `/produccion/${bolso.task_id}/pieza`, { nombre: 'X de prueba' }, { 'x-dev-user': u.email ?? `ventas-gen-${RUN}@formas.ar` })).status, 403);
});
