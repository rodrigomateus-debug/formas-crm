// La «Entrega real» del PDV se calcula sola: la más alta de sus artículos (22/12/2026, src/worker/entregaPdv.ts).
// Con datos inventados, contra el Hub local con la réplica a ClickUp apagada (como en producción).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let como = null;
async function call(method, path, body) {
  const pedir = () => fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  // Una conexión que quedó abierta mientras se escribía la base puede estar cortada: se pide de nuevo.
  const res = await pedir().catch(pedir);
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: ['pipe', 'pipe', 'pipe'] }).toString());

let antes = null, vende = null, n = 0;
before(async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  vende = (await call('POST', '/users', { email: `vende.ep.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' })).data;
});
after(async () => { como = null; if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });

// Un pedido con su PDV cargado a mano en la base: `arts` = [fecha, estado, extra].
async function armar(fechaPdv, arts) {
  const npdv = String(70000 + Math.floor(Math.random() * 9000)), k = `ep-${RUN}-${++n}`;
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Prueba ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE',
    hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-10', owner_id: vende.id } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  const q = (x) => (x == null ? 'NULL' : `'${x}'`);
  const pdv = `hub-${k}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, unidad, cliente, estado, entrega_real, talles_v) VALUES
    ('${pdv}', ${p.id}, '${pdv}', 1, 'PDV - ${npdv}', '${npdv}', 'CORPORATE', 'Cliente ${RUN}', 'pedido al proveedor', ${q(fechaPdv)}, 999)`);
  if (arts.length) sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, entrega_real, cantidad, orden, talle, grupo_talle) VALUES ${arts.map(([f, e, x], i) =>
    `('${pdv}-${i}', ${p.id}, '${pdv}', 0, 'Producto ${i} ${RUN}', 'CORPORATE', '${e ?? 'pedido al proveedor'}', ${q(f)}, 10, ${i}, ${q(x?.talle)}, ${q(x?.grupo)})`).join(', ')}`);
  const ids = arts.map((_, i) => `${pdv}-${i}`);
  return { id: p.id, pdv, ids,
    fechas: async () => {
      const p = (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((v) => v.task_id === pdv);
      return [p.entrega_real, ...ids.map((id) => p.articulos.find((x) => x.task_id === id).entrega_real)];
    },
    pedido: async () => (await call('GET', `/records/order/${p.id}`)).data.record.props.fecha_entrega_real ?? null };
}
const poner = (tarea, valor, campo = 'entrega_real') => call('PATCH', `/produccion/${tarea}`, { campo, valor });
const avisos = async (id) => { como = vende.email; const r = (await call('GET', '/notificaciones')).data.items.filter((x) => x.kind === 'entrega_fecha' && x.record_id === id).length; como = null; return r; };

test('la del PDV es la más alta de sus artículos y no se cambia a mano si tiene varios', async () => {
  const x = await armar(null, [[null], [null]]);
  let r = await poner(x.ids[0], '2027-01-25');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.pdv.entrega_real, '2027-01-25', 'la respuesta ya trae la del PDV');
  assert.equal(r.data.pdv.entrega_editable, false);
  await poner(x.ids[1], '2027-01-17');
  assert.deepEqual(await x.fechas(), ['2027-01-25', '2027-01-25', '2027-01-17']);
  assert.equal(await x.pedido(), '2027-01-25');
  assert.equal(await avisos(x.id), 1, 'un aviso: la segunda fecha no movió la entrega');
  r = await poner(x.pdv, '2027-02-12');
  assert.equal(r.status, 409);
  assert.match(r.data.error, /se calcula sola/);
  // Bajar la más alta baja la del PDV; sacarle la fecha a todos la deja sin fecha.
  await poner(x.ids[0], '2027-01-20');
  assert.equal((await x.fechas())[0], '2027-01-20');
  await poner(x.ids[0], null);
  assert.deepEqual(await x.fechas(), ['2027-01-17', null, '2027-01-17']);
  await poner(x.ids[1], null);
  assert.deepEqual(await x.fechas(), [null, null, null]);
});

test('con un solo producto (o uno con talles) se cambia desde el PDV y va a ese producto; sin artículos, al PDV', async () => {
  const uno = await armar(null, [[null], [null, 'anulado']]);
  let r = await poner(uno.pdv, '2027-01-20');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.pdv.entrega_editable, true);
  assert.deepEqual(await uno.fechas(), ['2027-01-20', '2027-01-20', null]);
  assert.equal(await uno.pedido(), '2027-01-20');
  const talles = await armar(null, [[null, null, { talle: 'S', grupo: 'g1' }], [null, null, { talle: 'M', grupo: 'g1' }]]);
  r = await poner(talles.pdv, '2027-01-21');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await talles.fechas(), ['2027-01-21', '2027-01-21', '2027-01-21']);
  assert.equal(await avisos(talles.id), 1);
  const vacio = await armar(null, []);
  assert.equal((await poner(vacio.pdv, '2027-01-22')).status, 200);
  assert.deepEqual(await vacio.fechas(), ['2027-01-22']);
});

test('en lote: cambian los artículos y la del PDV se calcula, sin avisos de más', async () => {
  const x = await armar('2027-02-12', [['2027-01-20'], [null], [null]]);
  let r = await call('POST', '/produccion/lote', { tareas: [x.pdv, ...x.ids], campo: 'entrega_real', valor: '2027-01-28', con_articulos: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.cambiados, r.data.fallas], [3, []]);
  assert.deepEqual(await x.fechas(), Array(4).fill('2027-01-28'));
  assert.equal(await avisos(x.id), 1);
  r = await call('POST', '/produccion/lote', { tareas: x.ids, campo: 'entrega_real', valor: null });
  assert.deepEqual(await x.fechas(), Array(4).fill(null), 'sacarla a todos juntos los deja a todos sin fecha');
  r = await call('POST', '/produccion/lote', { tareas: [x.pdv], campo: 'entrega_real', valor: '2027-01-30', con_articulos: false });
  assert.match(JSON.stringify(r.data), /se calcula sola/);
});

test('una fecha puesta a mano en el PDV, de antes: los artículos sin fecha se quedan con ella', async () => {
  const x = await armar('2027-02-12', [[null], [null]]);
  await poner(x.ids[0], '2027-01-20');
  assert.deepEqual(await x.fechas(), ['2027-02-12', '2027-01-20', '2027-02-12']);
});

test('entregar, anular: cuentan los que faltan entregar; el pedido la sigue sin aviso', async () => {
  const x = await armar(null, [[null], [null], [null]]);
  await poner(x.ids[0], '2027-01-17'); await poner(x.ids[1], '2027-01-25'); await poner(x.ids[2], '2027-01-30');
  const av = await avisos(x.id);
  await poner(x.ids[0], 'entregados', 'estado');
  assert.equal((await x.fechas())[0], '2027-01-30', 'se entregó uno antes: sigue la más alta');
  await poner(x.ids[2], 'anulado', 'estado');
  assert.equal((await x.fechas())[0], '2027-01-25', 'el anulado no cuenta');
  assert.equal(await x.pedido(), '2027-01-25');
  assert.equal(await avisos(x.id), av, 'anular no avisa que se movió la entrega');
  await poner(x.ids[1], 'entregados', 'estado');
  assert.equal((await x.fechas())[0], '2027-01-25', 'todo entregado: queda la más alta');
});

test('Cronograma: mover un artículo no arrastra a los otros; mover el PDV mueve sus artículos', async () => {
  const x = await armar('2027-01-20', [['2027-01-20'], [null]]);
  let r = await call('POST', '/cronograma/mover', { ids: [x.ids[0]], tipo: 'entrega', fecha: '2027-01-25' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await x.fechas(), ['2027-01-25', '2027-01-25', '2027-01-20'], 'el que no tenía fecha se queda en su día');
  r = await call('POST', '/cronograma/mover', { ids: x.ids, tipo: 'entrega', fecha: '2027-01-27' });
  assert.equal(r.data.escritos, 2);
  assert.deepEqual(await x.fechas(), Array(3).fill('2027-01-27'));
  await call('POST', '/cronograma/mover', { ids: [x.pdv], tipo: 'entrega', fecha: '2027-01-29' });
  assert.deepEqual(await x.fechas(), Array(3).fill('2027-01-29'));
  assert.equal(await avisos(x.id), 3, 'un aviso por movimiento');
  await call('POST', '/cronograma/mover', { ids: x.ids, tipo: 'entrega', fecha: null });
  assert.deepEqual(await x.fechas(), Array(3).fill(null));
});

test('la migración empareja los PDV abiertos y no toca los cerrados', async () => {
  const solo = await armar('2027-01-04', [[null], [null]]);
  const mayor = await armar('2027-02-12', [['2027-01-20']]);
  const menor = await armar('2026-12-18', [['2027-02-12'], ['2027-01-21']]);
  const sin = await armar(null, [['2026-12-23'], [null, 'entregados']]);
  const cerrado = await armar('2026-11-01', [['2026-10-20', 'entregados']]);
  sql(`UPDATE produccion SET estado = 'entregados' WHERE task_id = '${cerrado.pdv}'`);
  sql(readFileSync(new URL('../migrations/0211_entrega_pdv_calculada.sql', import.meta.url), 'utf8').replace(/--.*$/gm, ''));
  assert.deepEqual(await solo.fechas(), Array(3).fill('2027-01-04'));
  assert.deepEqual(await mayor.fechas(), ['2027-01-20', '2027-01-20']);
  assert.deepEqual(await menor.fechas(), ['2027-02-12', '2027-02-12', '2027-01-21']);
  assert.deepEqual(await sin.fechas(), ['2026-12-23', '2026-12-23', null]);
  assert.deepEqual(await cerrado.fechas(), ['2026-11-01', '2026-10-20']);
});
