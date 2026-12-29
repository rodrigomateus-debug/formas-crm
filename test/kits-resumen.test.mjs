// Un artículo desglosado en piezas es el resumen de ellas (src/worker/kits.ts, 29/12/2026): las piezas heredan lo cargado, lo que
// se cambia en el original va a todas, y en las entregas el producto se cuenta una sola vez.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase as sql } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };

let antes;
before(async () => {
  antes = (await call('GET', '/produccion/config')).data;
  await ok('PUT', '/produccion/config', { replica_clickup: false });
  sql(`INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'pk1-${RUN}', 'Prov uno ${RUN}', 91), ('impresor', 'ik1-${RUN}', 'Imp uno ${RUN}', 91), ('impresor', 'ik2-${RUN}', 'Imp dos ${RUN}', 92)`);
});
after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));

// Un PDV con un bolígrafo (con todo cargado) y una taza. Las fechas, lejos: no se cruzan con las de otras pruebas.
let n = 0;
async function armar(anio) {
  const k = `kr-${RUN}-${++n}`;
  const f = { ingreso: `${anio}-03-02`, egreso: `${anio}-03-03`, retiro: `${anio}-03-09`, entrega: `${anio}-03-10` };
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido ${k}`, unidad_de_negocio: 'CORPORATE', hs_pipeline_stage: CONFIRMADO, fecha_entrega_real: f.entrega } })).data;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado, entrega_real) VALUES ('${k}', ${p.id}, '${k}', 1, 'PDV', '${k}', 'Cliente ${k}', 'CORPORATE', 'pedido al proveedor', '${f.entrega}');
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, cantidad, orden, entrega_real, ingreso_proveedor, egreso_impresor, retiro_impresor, proveedor, impresor) VALUES
      ('${k}-k', ${p.id}, '${k}', 0, 'Boligrafo ${k}', 'CORPORATE', 'pedido al proveedor', 100, 0, '${f.entrega}', '${f.ingreso}', '${f.egreso}', '${f.retiro}', 'pk1-${RUN}', 'ik1-${RUN}'),
      ('${k}-t', ${p.id}, '${k}', 0, 'Taza ${k}', 'CORPORATE', 'pedido al proveedor', 50, 1, '${f.entrega}', NULL, NULL, NULL, NULL, NULL)`);
  const kit = `${k}-k`;
  const pdv = (await ok('POST', `/produccion/${kit}/piezas`, { nombres: ['Cuerpo', 'Caja'] })).pdv;
  return { k, f, kit, pdv, record: p.id, ids: pdv.articulos.filter((a) => a.de === kit).map((a) => a.task_id) };
}
const de = (pdv, id) => pdv.articulos.find((a) => a.task_id === id);
const movs = async (desde, hasta, k) => (await ok('GET', `/cronograma?desde=${desde}&hasta=${hasta}`)).movimientos.filter((m) => m.npdv === k);

test('al desglosar: dos piezas o más, y heredan todo', async () => {
  const { k, f, kit, pdv, ids } = await armar(2091);
  assert.equal(ids.length, 2);
  for (const id of ids) {
    const a = de(pdv, id);
    assert.deepEqual([a.entrega_real, a.ingreso_proveedor, a.egreso_impresor, a.retiro_impresor, a.proveedor, a.impresor, a.cantidad, a.estado],
      [f.entrega, f.ingreso, f.egreso, f.retiro, `pk1-${RUN}`, `ik1-${RUN}`, 100, 'pedido al proveedor']);
  }
  assert.equal(de(pdv, kit).piezas, 2);
  assert.deepEqual(de(pdv, kit).varios ?? [], []);
  assert.equal((await call('POST', `/produccion/${k}-t/piezas`, { nombres: ['Sola'] })).status, 400);
  assert.equal((await call('POST', `/produccion/${k}-t/piezas`, { nombres: ['Tapa', 'tapa'] })).status, 400, 'repetidas');
  assert.equal((await call('POST', `/produccion/${kit}/piezas`, { nombre: 'Tapa' })).status, 200, 'después, de a una');
});

test('lo que cambia en una pieza se ve en el original; lo del original va a todas', async () => {
  const { f, kit, ids } = await armar(2092);
  let p = (await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'impresor', valor: `ik2-${RUN}` })).pdv;
  assert.equal(de(p, kit).impresor, null);
  assert.deepEqual(de(p, kit).varios, ['impresor']);
  // La entrega es la más tardía.
  p = (await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'entrega_real', valor: '2092-03-20' })).pdv;
  assert.equal(de(p, kit).entrega_real, '2092-03-20');
  assert.equal(p.entrega_real, '2092-03-20');
  p = (await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'entrega_real', valor: '2092-03-01' })).pdv;
  assert.equal(de(p, kit).entrega_real, f.entrega);
  // Con datos distintos no se pisan sin confirmar: dice cuál tiene cada una y no cambia nada (29/12/2026).
  for (const [campo, valor] of [['impresor', `ik2-${RUN}`], ['impresor', ''], ['entrega_real', '2092-03-12']]) {
    const r = await call('PATCH', `/produccion/${kit}`, { campo, valor });
    assert.equal(r.status, 409, campo);
    assert.equal(r.data.confirmar, 'piezas');
    assert.match(r.data.error, /datos distintos en .+\(.+: .+; .+: .+\)/);
  }
  assert.deepEqual((await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'impresor', valor: `ik2-${RUN}` })).pdv.articulos.filter((a) => a.varios?.length).map((a) => a.varios), [['impresor']]);
  // Desde el original.
  for (const [campo, valor] of [['impresor', `ik2-${RUN}`], ['egreso_impresor', '2092-03-04'], ['entrega_real', '2092-03-12'], ['estado', 'en el impresor']]) {
    p = (await ok('PATCH', `/produccion/${kit}`, { campo, valor, pisar_piezas: true })).pdv;
    for (const id of [kit, ...ids]) assert.equal(de(p, id)[campo], valor, `${campo} en ${id}`);
  }
  assert.deepEqual(de(p, kit).varios ?? [], []);
  // Si todas tienen el mismo, o solo falta en una, no hay nada que confirmar. Vaciar también va a todas, y no vuelve lo que tenía el original.
  p = (await ok('PATCH', `/produccion/${kit}`, { campo: 'egreso_impresor', valor: null })).pdv;
  for (const id of [kit, ...ids]) assert.equal(de(p, id).egreso_impresor, null);
  await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'egreso_impresor', valor: '2092-03-05' });
  await ok('PATCH', `/produccion/${kit}`, { campo: 'egreso_impresor', valor: '2092-03-05' });
  // En lote, el original se reemplaza por sus piezas.
  const l = await ok('POST', '/produccion/lote', { tareas: [kit], campo: 'retiro_impresor', valor: '2092-03-11' });
  assert.equal(l.fallas.length, 0, JSON.stringify(l.fallas));
  for (const id of [kit, ...ids]) assert.equal(de(l.pdvs[0], id).retiro_impresor, '2092-03-11');
});

test('una pieza entregada no cambia con el original', async () => {
  const { kit, ids, f } = await armar(2093);
  await ok('PATCH', `/produccion/${ids[1]}`, { campo: 'estado', valor: 'entregados' });
  const p = (await ok('PATCH', `/produccion/${kit}`, { campo: 'retiro_impresor', valor: '2093-03-11' })).pdv;
  assert.equal(de(p, ids[0]).retiro_impresor, '2093-03-11');
  assert.equal(JSON.parse(sql(`SELECT retiro_impresor AS r FROM produccion WHERE task_id = '${ids[1]}'`))[0].results[0].r, f.retiro);
  assert.equal(de(p, kit).retiro_impresor, '2093-03-11');
});

test('al borrar la última pieza el original se vuelve a editar, con lo último', async () => {
  const { kit, ids } = await armar(2094);
  await ok('PATCH', `/produccion/${kit}`, { campo: 'impresor', valor: `ik2-${RUN}` });
  await ok('DELETE', `/produccion/${ids[0]}/pieza`);
  let p = (await ok('DELETE', `/produccion/${ids[1]}/pieza`)).pdv;
  assert.equal(de(p, kit).piezas, undefined);
  assert.equal(de(p, kit).impresor, `ik2-${RUN}`);
  p = (await ok('PATCH', `/produccion/${kit}`, { campo: 'impresor', valor: `ik1-${RUN}` })).pdv;
  assert.equal(de(p, kit).impresor, `ik1-${RUN}`);
});

test('desglosado antes del cambio: lo que solo tenía el original se sigue viendo', async () => {
  const { k, f, kit, ids } = await armar(2095);
  sql(`UPDATE produccion SET egreso_impresor = NULL WHERE kit_task = '${kit}'`);
  const p = (await ok('PATCH', `/produccion/${ids[0]}`, { campo: 'proveedor', valor: null })).pdv;
  assert.equal(de(p, kit).egreso_impresor, f.egreso);
  const e = (await movs(f.egreso, f.egreso, k)).filter((m) => m.tipo === 'egreso');
  assert.deepEqual(e.map((m) => m.task_id), [kit]);
});

test('Cronograma y Depósito: la entrega es del producto armado; lo demás, de las piezas', async () => {
  const { k, f, kit, ids } = await armar(2096);
  const ms = await movs(f.ingreso, f.entrega, k);
  const entregas = ms.filter((m) => m.tipo === 'entrega');
  assert.deepEqual(entregas.map((m) => m.task_id).sort(), [kit, `${k}-t`].sort());
  assert.equal(entregas.reduce((s, m) => s + m.cantidad, 0), 150, 'no 350');
  assert.deepEqual([...entregas.find((m) => m.task_id === kit).piezas].sort(), ['Caja', 'Cuerpo']);
  for (const tipo of ['ingreso', 'egreso', 'retiro_impresor']) assert.deepEqual(ms.filter((m) => m.tipo === tipo).map((m) => m.task_id).sort(), [...ids].sort(), tipo);
  // Mover la entrega mueve también las piezas: el original no vuelve solo a la fecha anterior.
  const r = await ok('POST', '/cronograma/mover', { ids: [kit], tipo: 'entrega', fecha: `2096-03-14` });
  assert.ok(r);
  const base = JSON.parse(sql(`SELECT task_id, entrega_real FROM produccion WHERE task_id = '${kit}' OR kit_task = '${kit}'`))[0].results;
  assert.ok(base.length === 3 && base.every((x) => x.entrega_real === '2096-03-14'), JSON.stringify(base));
});
