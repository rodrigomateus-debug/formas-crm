// Vincular a mano una OC a un producto de Producción (Ro, 24/12/2026; src/worker/ocManual.ts y web/src/ocProducto.tsx).
// Con datos inventados: un artículo genérico sin OC, uno con su OC automática, una prenda con talles y dos OC sueltas.
// - se ofrecen solo las OC del pedido que no tiene ningún producto; al elegirla, sale de la fila del PDV;
// - la automática no se toca; lo elegido sobrevive a la lectura de Finnegans, no se duplica y se va si la OC se anula;
// - permisos, conector, conversación del pedido, ficha del pedido y Pedidos; y la pantalla.
// Necesita `npm run build` y `npm run dev` corriendo. Sin Chromium se saltea la parte de pantalla, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36).toUpperCase();
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }))[0].results; }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const usuario = async (perfil) => (await call('POST', '/users', { email: `${perfil}.oc.${RUN}@formas.ar`.toLowerCase(), name: `${perfil} ${RUN}`, role: 'member', perfiles: [perfil] })).data;
async function mcp(token, name, args) {
  const r = await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await r.json()).result;
}

test('Vincular una OC a mano: reglas, permisos, conector y pantalla', async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const [ceci, logi] = [await usuario('produccion'), await usuario('logistica')];
  const base = 700000 + Math.floor(Math.random() * 90000);
  const npdv = String(base), n1 = base + 1, n2 = base + 2, n3 = base + 3;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · OC ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' } })).data;
  // Dos genéricos con el mismo SKU: la OC va al que se eligió, no a los dos.
  const renglones = [['Mochila', `GEN${RUN}`, 50], ['Botella', `GEN${RUN}`, 50], ['Jarro', `JAR${RUN}`, 60], ['Chomba - S', `CHO${RUN}-S`, 4], ['Chomba - M', `CHO${RUN}-M`, 6]];
  const oc = (n, prov, codigos) => `INSERT INTO ordenes_compra (record_id, ie, nombre, transaccion_id, proveedor, fecha, codigos, leido_at) VALUES (${ped.id}, 'OC - ${n}', 'OC - ${n}', ${n}, '${prov}', '2026-12-20', '${JSON.stringify(codigos)}', '2026-12-20T00:00:00Z')`;
  sql(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${renglones.map(([n, c, q], i) => `(${ped.id}, ${i}, '${c}', '${n} ${RUN}', ${q})`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999);
    ${oc(n1, 'Proveedor Uno', [`JAR${RUN}`])}; ${oc(n2, 'Proveedor Dos', ['OTRO1'])}; ${oc(n3, 'Taller Tres', ['OTRO2'])}`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async (q = '') => (await call('GET', `/produccion?unidades=CORPORATE${q}`)).data.pdvs.find((x) => x.npdv === npdv);
  const tareas = Object.fromEntries((await pdv()).articulos.map((a) => [a.nombre.split(' ')[0] + (a.talle ?? ''), a.task_id]));
  const estado = async () => {
    const p = await pdv();
    return { libres: p.ocs_libres.map((o) => o.numero).sort(), de: (k) => p.articulos.find((a) => a.task_id === tareas[k]).oc.map((o) => `${o.numero}${o.manual ? '*' : ''}`).sort() };
  };
  const OC = (n) => `OC ${n}`;
  const como = async (u, body) => call('POST', '/produccion/oc', body, { 'x-dev-user': u.email });
  const vincular = (k, n, accion = 'vincular') => call('POST', '/produccion/oc', { tareas: [].concat(k).map((x) => tareas[x]), oc: `OC - ${n}`, accion });

  let e = await estado();
  assert.deepEqual([e.libres, e.de('Mochila'), e.de('Jarro')], [[OC(n2), OC(n3)], [], [OC(n1)]], 'sueltas las que no tienen producto; el Jarro con la suya');

  await t.test('se vincula, sale de las sueltas y no se ofrece a otro', async () => {
    const r = await vincular('Mochila', n2);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.pdv.ocs_libres.map((o) => o.numero), [OC(n3)]);
    e = await estado();
    assert.deepEqual([e.de('Mochila'), e.de('Botella')], [[`${OC(n2)}*`], []], 'solo al genérico elegido, aunque el otro tenga el mismo SKU');
    assert.equal((await vincular('Mochila', n2)).data.cambiados, 0, 'repetirlo no hace nada');
    assert.equal((await vincular('Botella', n2)).status, 409, 'ya está en otro producto');
    assert.equal((await vincular('Jarro', n3)).status, 409, 'el que tiene la automática no lleva otra');
    assert.equal((await vincular('Jarro', n1, 'sacar')).status, 409, 'la automática no se saca');
    assert.equal((await vincular('Botella', base + 9)).status, 404, 'una que no es del pedido');
    assert.equal((await vincular(['Mochila', 'Botella'], n3)).status, 400, 'de a un producto');
  });

  await t.test('varias en un producto, y se sacan', async () => {
    assert.equal((await vincular('Mochila', n3)).status, 200);
    e = await estado();
    assert.deepEqual([e.libres, e.de('Mochila')], [[], [`${OC(n2)}*`, `${OC(n3)}*`]]);
    assert.equal((await vincular('Mochila', n3, 'sacar')).status, 200);
    assert.deepEqual((await estado()).libres, [OC(n3)]);
  });

  await t.test('lo elegido no lo pisa Finnegans, no se duplica y no queda colgado', async () => {
    // La lectura borra y reescribe la OC (ordenescompra.ts): el vínculo sigue.
    sql(`DELETE FROM ordenes_compra WHERE ie = 'OC - ${n2}'`);
    e = await estado();
    assert.deepEqual([e.de('Mochila'), e.libres], [[], [OC(n3)]], 'anulada: no se ve en ningún lado');
    sql(oc(n2, 'Proveedor Dos', ['OTRO1']));
    assert.deepEqual((await estado()).de('Mochila'), [`${OC(n2)}*`], 'releída: sigue donde estaba');
    // Finnegans la ata sola al mismo producto: una sola vez, y pasa a ser automática.
    sql(`UPDATE ordenes_compra SET codigos = '["GEN${RUN}"]' WHERE ie = 'OC - ${n2}'`);
    assert.deepEqual((await estado()).de('Mochila'), [OC(n2)]);
    sql(`UPDATE ordenes_compra SET codigos = '["OTRO1"]' WHERE ie = 'OC - ${n2}'`);
  });

  await t.test('anular el producto suelta su OC', async () => {
    assert.equal((await call('PATCH', `/produccion/${tareas.Mochila}`, { campo: 'estado', valor: 'anulado' })).status, 200);
    assert.deepEqual((await estado()).libres, [OC(n2), OC(n3)]);
    assert.equal((await vincular('Mochila', n3)).status, 409, 'a un anulado no se le vincula');
    assert.equal((await call('PATCH', `/produccion/${tareas.Mochila}`, { campo: 'estado', valor: 'pdv' })).status, 200);
  });

  await t.test('una prenda, en todos sus talles', async () => {
    assert.equal((await vincular('ChombaS', n3)).status, 200);
    e = await estado();
    assert.deepEqual([e.de('ChombaS'), e.de('ChombaM'), e.libres], [[`${OC(n3)}*`], [`${OC(n3)}*`], []]);
    assert.equal((await vincular('ChombaM', n3, 'sacar')).status, 200);
    assert.deepEqual((await estado()).de('ChombaS'), []);
  });

  await t.test('permisos y conector', async () => {
    const cuerpo = { tareas: [tareas.Botella], oc: String(n3) };
    assert.equal((await como(logi, cuerpo)).status, 403, 'Logística, no');
    assert.equal((await como(ceci, cuerpo)).status, 200, 'Producción, sí (y por número)');
    const tok = async (u) => (await call('POST', '/tokens', { name: `oc ${RUN}`, source: 'mcp', user_id: u.id })).data.token;
    const tc = await tok(ceci), tl = await tok(logi);
    assert.ok((await mcp(tl, 'produccion_oc', { tarea: tareas.Botella, oc: OC(n3), accion: 'sacar' })).isError);
    const r = await mcp(tc, 'produccion_oc', { tarea: tareas.Botella, oc: OC(n3), accion: 'sacar' });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.deepEqual((await estado()).de('Botella'), []);
  });

  await t.test('se ve igual en el pedido, en Pedidos y en la conversación', async () => {
    const prod = (await call('GET', `/records/order/${ped.id}/products`)).data.items.find((x) => x.clickup_task === tareas.Mochila);
    assert.deepEqual(prod.oc.map((o) => [o.numero, !!o.manual]), [[OC(n2), true]]);
    const lista = (await call('GET', `/pedidos/articulos?ids=${ped.id}`)).data.pedidos[ped.id];
    assert.deepEqual(lista.articulos.find((a) => a.id === tareas.Mochila).oc.map((o) => o.numero), [OC(n2)]);
    const cambios = (await call('GET', `/records/order/${ped.id}/conversacion`)).data.items.filter((x) => x.kind === 'articulo' && x.campo === 'oc');
    assert.ok(cambios.some((x) => x.despues === OC(n2) && x.articulo.startsWith('Mochila')) && cambios.some((x) => x.antes === OC(n3) && !x.despues), JSON.stringify(cambios));
  });

  await t.test('la pantalla', navegador ? {} : { skip: motivo }, async (t2) => {
    const c = await navegador.newContext({ viewport: { width: 1600, height: 800 } });
    t2.after(() => c.close());
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await p.goto(`${CRM}/produccion`);
    await p.getByLabel('Buscar', { exact: true }).fill(RUN);
    await p.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 1);
    const fila = (n) => p.locator('tr.prod-art', { hasText: `${n}` }).first();
    const alto = (n) => fila(n).evaluate((x) => x.offsetHeight);
    const elegir = (n) => p.getByRole('button', { name: `Orden de compra de ${n} ${RUN}` });
    assert.equal(await elegir('Jarro').count(), 0, 'la automática no se edita');
    assert.ok(await alto('Botella') <= 44, 'la fila no crece');
    await elegir('Botella').click();
    const pop = p.getByRole('dialog', { name: `Orden de compra de Botella ${RUN}` });
    assert.equal(await pop.locator('label').count(), 1, 'solo la suelta');
    assert.match(await pop.innerText(), new RegExp(`OC ${n3}\\s+Taller Tres`));
    await pop.getByRole('checkbox').click();
    await fila('Botella').locator('.oc-link.manual', { hasText: OC(n3) }).waitFor();
    assert.equal(await p.locator('tr.prod-pdv .oc-link').count(), 0, 'ya no figura en la fila del PDV');
    assert.ok(await alto('Botella') <= 44);
    await pop.getByRole('checkbox').click();
    await p.locator('tr.prod-pdv .oc-link', { hasText: OC(n3) }).waitFor();
    await p.keyboard.press('Escape');
    assert.equal(await pop.count(), 0);
  });
});
