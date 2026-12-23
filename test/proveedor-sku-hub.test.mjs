// El proveedor que falta sale del SKU, sin ClickUp (23/12/2026): lo completaba la sincronización con
// ClickUp y al apagar la réplica dejó de hacerse. Ahora lo hace el Hub al armar el PDV y cada 10 minutos, una sola vez por
// artículo, y Salud del Hub cuenta los que queden sin proveedor.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(1000000 + Math.floor(Math.random() * 90000));   // rango propio (docs/BUGS.md, 16)
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const sync = () => call('POST', '/integrations/clickup/sync', {});
const vista = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data;
const chequeo = async () => (await call('POST', '/salud/chequeos/correr')).data.chequeos.find((c) => c.clave === 'sku_sin_proveedor');

let antes = null, combinada = null;
after(async () => {
  if (combinada) sql(`UPDATE produccion_opciones SET combinada_en = NULL WHERE option_id IN (${combinada.map((x) => `'${x}'`).join(',')})`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

test('sin ClickUp, el proveedor sale del SKU: al nacer, si el SKU llega después, y nunca pisa a una persona', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'zec-${RUN}', 'Zecat', 97), ('proveedor', 'cdo-${RUN}', 'Stocksur', 97), ('proveedor', 'otro-${RUN}', 'Otro ${RUN}', 97)`);
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Proveedores ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  const r = [['ZEC_1', 'Mochila'], ['CDO_1', 'Lapicera'], ['PICPS_GE_6000', 'Bolso a medida'], ['zec_2', 'Jarro'], ['', 'Gorro']];
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id};
    INSERT INTO line_items (record_id, position, code, name, description, quantity) VALUES ${r.map(([c, n], i) => `(${p.id}, ${i}, ${c ? `'${c}'` : 'NULL'}, '${n} ${RUN}', '${n} ${RUN}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await sync();
  const v = await vista();
  const nombre = (id) => v.opciones.find((o) => o.campo === 'proveedor' && o.option_id === id)?.nombre ?? null;
  const arts = async () => (await vista()).pdvs.find((x) => x.npdv === NPDV).articulos;
  const art = async (n) => (await arts()).find((a) => a.nombre.startsWith(n));
  const mochila = await art('Mochila');
  assert.match(nombre(mochila.proveedor) ?? '', /zecat|art[ií]culos promocionales/i);
  assert.equal(mochila.proveedor_sku, 'ZEC_1');
  assert.equal(mochila.estado, 'pedido confirmado', 'el estado no cambia (sin arrancar, se ve el de ventas)');
  assert.match(nombre((await art('Lapicera')).proveedor) ?? '', /stock ?sur|cdo/i);
  assert.ok((await art('Jarro')).proveedor, 'el prefijo en minúsculas también');
  assert.equal((await art('Bolso')).proveedor, null, 'un genérico no dice de quién es');
  assert.equal((await art('Gorro')).proveedor, null, 'sin SKU, vacío');

  // El SKU llega después (el renglón atado lo trae): se completa en la corrida siguiente.
  sql(`UPDATE line_items SET code = 'ZEC_3' WHERE record_id = ${p.id} AND position = 4`);
  await sync();
  assert.ok((await art('Gorro')).proveedor, 'con el SKU que llegó después');

  // Lo que vacía o elige una persona no se vuelve a tocar.
  const editar = async (n, valor) => assert.equal((await call('PATCH', `/produccion/${(await art(n)).task_id}`, { campo: 'proveedor', valor })).status, 200);
  await editar('Mochila', null);
  await editar('Lapicera', `otro-${RUN}`);
  await editar('Bolso', `otro-${RUN}`);
  await editar('Bolso', null);
  sql(`UPDATE line_items SET code = 'ZEC_4' WHERE record_id = ${p.id} AND position = 2; UPDATE produccion SET codigo = 'ZEC_4' WHERE record_id = ${p.id} AND nombre LIKE 'Bolso%'`);
  await sync();
  assert.equal((await art('Mochila')).proveedor, null, 'vaciado a mano: queda vacío');
  assert.equal((await art('Lapicera')).proveedor, `otro-${RUN}`, 'el que eligió una persona');
  assert.equal((await art('Lapicera')).proveedor_sku, null);
  assert.equal((await art('Bolso')).proveedor, null, 'elegido y vaciado antes de que el Hub lo completara');
  assert.equal((await chequeo()).muestra.some((m) => m.texto.includes(NPDV)), false, 'los vaciados a mano no son un problema');

  // Un entregado y un anulado no se tocan.
  sql(`UPDATE produccion SET proveedor = NULL, proveedor_auto = NULL, estado = 'entregados' WHERE record_id = ${p.id} AND nombre LIKE 'Jarro%';
    UPDATE produccion SET proveedor = NULL, proveedor_auto = NULL, estado = 'anulado' WHERE record_id = ${p.id} AND nombre LIKE 'Gorro%'`);
  await sync();
  assert.deepEqual([(await art('Jarro')).proveedor, (await art('Gorro')).proveedor], [null, null]);

  // Si el importador no está en la lista, no se completa y Salud del Hub lo dice; al volver, se completa solo.
  sql(`UPDATE produccion SET estado = 'pdv' WHERE record_id = ${p.id} AND nombre LIKE 'Jarro%'`);
  combinada = (await vista()).opciones.filter((o) => o.campo === 'proveedor' && /zecat|art[ií]culos promocionales/i.test(`${o.nombre} ${o.empresa ?? ''}`)).map((o) => o.option_id);
  const lista = combinada.map((x) => `'${x}'`).join(',');
  sql(`UPDATE produccion_opciones SET combinada_en = 'otro-${RUN}' WHERE option_id IN (${lista})`);
  await sync();
  assert.equal((await art('Jarro')).proveedor, null);
  const c = await chequeo();
  assert.ok(c.cantidad >= 1, JSON.stringify(c));
  assert.ok(c.muestra.some((m) => m.texto.includes(`PDV ${NPDV}`) && /Zecat no está en la lista/.test(m.texto)), JSON.stringify(c));
  sql(`UPDATE produccion_opciones SET combinada_en = NULL WHERE option_id IN (${lista})`);
  combinada = null;
  await sync();
  assert.ok((await art('Jarro')).proveedor);
});

test('la consulta de los que faltan va por el índice del proveedor', () => {
  const RAIZ = new URL('../', import.meta.url).pathname;
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
  const q = /export const SIN_PROVEEDOR_SQL = `([\s\S]*?)`;/.exec(readFileSync(RAIZ + 'src/worker/produccion.ts', 'utf8'))[1];
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + q).all().map((x) => x.detail);
  assert.ok(plan.some((d) => /idx_produccion_proveedor \(proveedor=\? AND es_pdv=\?/.test(d)), plan.join('\n'));
  assert.ok(plan.some((d) => /idx_line_items_clickup_task/.test(d)), plan.join('\n'));
});
