// Fecha real de entrega del pedido (entregaReal.ts): Logística pasa una entrega a otro día en el Cronograma (o Producción
// cambia la «Entrega real»): el pedido queda con la fecha nueva, el cambio en su historial y su actividad, y al comercial y
// a su back office les llega el aviso. Con la réplica a ClickUp apagada (el Hub arma el PDV), como desde el 09/12/2026.
// Al terminar, la configuración de Producción vuelve a como estaba.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(90000 + Math.floor(Math.random() * 9000));
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let como = null;
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });

let antes = null;
after(async () => { como = null; if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });

test('mover la entrega en el Cronograma actualiza la fecha real del pedido, la deja en el historial y avisa', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.er.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const vende = await usuario('vende', { profile: 'comercial' });
  const bo = await usuario('bo', { perfiles: ['backoffice'] });
  const otra = await usuario('otra', { profile: 'comercial' });
  assert.equal((await call('PATCH', `/users/${bo.id}`, { ve_usuarios: [vende.id] })).status, 200);

  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Prueba ${RUN}`, pdv_finnegans: NPDV, unidad_de_negocio: 'CORPORATE',
    cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2026-12-15', owner_id: vende.id } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${RUN}', 'Gorra ${RUN}', 100), (${p.id}, 1, 'TAZ${RUN}', 'Taza ${RUN}', 50)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((x) => x.npdv === NPDV);
  assert.ok(pdv, 'el Hub armó el PDV');
  const [a1, a2] = pdv.articulos;

  // Logística le pone día a la entrega (los dos productos): el pedido queda con esa fecha y se avisa «quedó para el…».
  let r = await call('POST', '/cronograma/mover', { ids: [a1.task_id, a2.task_id], tipo: 'entrega', fecha: '2026-12-16' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entrega_real.map((c) => [c.record_id, c.antes, c.despues]), [[p.id, null, '2026-12-16']]);
  // La pasa al viernes: de qué día a qué día.
  r = await call('POST', '/cronograma/mover', { ids: [a1.task_id, a2.task_id], tipo: 'entrega', fecha: '2026-12-18' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entrega_real.map((c) => [c.antes, c.despues, c.avisados]), [['2026-12-16', '2026-12-18', 2]]);
  let rec = (await call('GET', `/records/order/${p.id}`)).data.record.props;
  assert.equal(rec.fecha_entrega_real, '2026-12-18');
  assert.equal(rec.fecha_de_entrega, '2026-12-15', 'la pactada con el cliente no se toca');
  // Moverlo al mismo día no cambia nada ni avisa de nuevo.
  r = await call('POST', '/cronograma/mover', { ids: [a1.task_id, a2.task_id], tipo: 'entrega', fecha: '2026-12-18' });
  assert.deepEqual(r.data.entrega_real, []);

  // Historial y actividad del pedido: de qué día a qué día y quién.
  const conv = (await call('GET', `/records/order/${p.id}/conversacion`)).data;
  const cambios = conv.items.filter((i) => i.kind === 'cambio' && i.prop === 'fecha_entrega_real');
  assert.deepEqual(cambios.map((c) => [c.antes, c.despues]), [[null, '2026-12-16'], ['2026-12-16', '2026-12-18']]);
  assert.ok(cambios.every((c) => c.user_id && c.source === 'crm'));

  // Le llega al comercial y a su back office; a otra vendedora, no.
  for (const u of [vende, bo]) {
    como = u.email;
    const n = (await call('GET', '/notificaciones')).data.items.filter((x) => x.kind === 'entrega_fecha' && x.record_id === p.id);
    assert.equal(n.length, 2, u.email);
    assert.match(n[0].texto, /La entrega pasó del miércoles 16\/12 al viernes 18\/12 · en el Cronograma · pactada con el cliente: 15\/12 · PDV/);
  }
  como = otra.email;
  assert.ok(!(await call('GET', '/notificaciones')).data.items.some((x) => x.kind === 'entrega_fecha' && x.record_id === p.id));
  como = null;

  // Desde el conector de Claude: lo mismo, con los permisos de la pantalla (Logística sí; Ventas, no).
  const log = await usuario('log', { profile: 'logistica' });
  const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const mcp = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const mover = { accion: 'mover', datos: { ids: [a1.task_id, a2.task_id], tipo: 'entrega', fecha: '2026-12-17' } };
  assert.equal((await (await mcp(await tokenDe(vende)))('cronograma_accion', mover)).isError, true, 'Ventas no mueve el cronograma');
  const m = await (await mcp(await tokenDe(log)))('cronograma_accion', mover);
  assert.ok(!m.isError, JSON.stringify(m));
  assert.deepEqual(JSON.parse(m.content[0].text).entrega_real.map((c) => [c.antes, c.despues]), [['2026-12-18', '2026-12-17']]);
  const porMcp = (await call('GET', `/records/order/${p.id}/conversacion`)).data.items.filter((i) => i.kind === 'cambio' && i.prop === 'fecha_entrega_real').pop();
  assert.deepEqual([porMcp.antes, porMcp.despues, porMcp.user_id, porMcp.source], ['2026-12-18', '2026-12-17', log.id, 'mcp']);
  await call('POST', '/cronograma/mover', { ids: [a1.task_id, a2.task_id], tipo: 'entrega', fecha: '2026-12-18' });

  // Producción corre un solo producto más tarde: la fecha real del pedido es la del que falta más lejano.
  r = await call('PATCH', `/produccion/${a2.task_id}`, { campo: 'entrega_real', valor: '2026-12-22' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entrega_real.map((c) => [c.antes, c.despues]), [['2026-12-18', '2026-12-22']]);
  rec = (await call('GET', `/records/order/${p.id}`)).data.record.props;
  assert.equal(rec.fecha_entrega_real, '2026-12-22');
  como = vende.email;
  const n = (await call('GET', '/notificaciones')).data.items.filter((x) => x.kind === 'entrega_fecha' && x.record_id === p.id);
  // Cambió un solo producto: el aviso lo nombra y dice cómo quedó el otro (itemsEntrega.ts).
  assert.match(n[0].texto, new RegExp(`^Taza ${RUN} pasó del viernes 18/12 al martes 22/12 · Sigue igual: 100 Gorra ${RUN}: viernes 18/12 · en Producción`));
  como = null;
});
