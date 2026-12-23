// Prueba del estado de ventas en Producción (Ro 22/12/2026: «¿por qué arrancan en PDV los ítems? ¿no deberían replicar el
// estado que le pasan en ventas?», src/worker/estadoVentas.ts). Con datos inventados:
// - lo que Producción no movió se ve con el estado del pedido (también en la ficha del pedido y en el conector), sin
//   cambiar lo guardado; al moverlo, el de Producción; si vuelve atrás, «Listo para producción»;
// - los estados de ventas no se eligen, y «Listo para producción» tampoco mientras el pedido espera a ventas;
// - en la pantalla: el desplegable, el tablero por estado y una vista guardada con los nombres viejos.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const ETAPA = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae', anticipo: '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03', boceto: 'aa99e8d0-c1d5-4071-b915-d240bbb1aed9',
  listo: '3725360f-519b-4b18-a593-494d60a29c9f' };

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

let como = null;
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const guardado = (id) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', `SELECT estado FROM produccion WHERE task_id = '${id}'`], { stdio: 'pipe' }).toString())[0].results[0].estado;

test('Producción: lo que no se movió se ve con el estado de ventas', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(async () => { como = null; await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false, unidades: ['FORMAS SHOP', 'CORPORATE'] })).status, 200);
  const base = 81000 + Math.floor(Math.random() * 9000);
  const ped = {};
  for (const [i, [k, unidad, etapa]] of [['conf', 'FORMAS SHOP', 'confirmado'], ['ant', 'FORMAS SHOP', 'anticipo'], ['boc', 'FORMAS SHOP', 'boceto'], ['oc', 'CORPORATE', 'boceto'], ['listo', 'CORPORATE', 'listo']].entries()) {
    const npdv = String(base + i);
    const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${k} ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: unidad, cliente_clickup: `Cliente ${k} ${RUN}`, hs_pipeline_stage: ETAPA[etapa] } })).data;
    assert.ok(p?.id, JSON.stringify(p));
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${p.id};
      INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${p.id}, 0, 'GOR${k}${RUN}', 'Gorra ${k} ${RUN}', 10), (${p.id}, 1, 'TAZ${k}${RUN}', 'Taza ${k} ${RUN}', 20);
      INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
    ped[k] = { id: p.id, npdv };
  }
  await call('POST', '/integrations/clickup/sync', {});
  const vista = async () => (await call('GET', '/produccion?cerrados=1')).data;
  const pdv = async (k) => (await vista()).pdvs.find((x) => x.npdv === ped[k].npdv);
  const estados = async (k) => (await pdv(k)).articulos.map((a) => a.estado).sort();
  const cambiar = (id, valor) => call('PATCH', `/produccion/${id}`, { campo: 'estado', valor });

  // Cada uno, con el estado de su pedido.
  for (const [k, e] of [['conf', 'pedido confirmado'], ['ant', 'pendiente de anticipo'], ['boc', 'pendiente boceto digital'], ['oc', 'pendiente de boceto u oc'], ['listo', 'listo para producción']]) {
    assert.deepEqual(await estados(k), [e, e], k);
    const prods = (await call('GET', `/records/order/${ped[k].id}/products`)).data.items;
    assert.ok(prods.every((x) => x.status === e), `${k}: en la ficha del pedido, ${prods.map((x) => x.status)}`);
  }
  assert.equal((await pdv('listo')).para_avanzar, true);
  assert.equal((await pdv('conf')).para_avanzar, false);

  // Los de ventas no se eligen; «Listo para producción» tampoco, si el pedido espera a ventas.
  const conf = (await pdv('conf')).articulos[0].task_id;
  for (const v of ['pedido confirmado', 'pendiente de anticipo', 'pendiente boceto digital', 'pendiente de boceto u oc']) assert.equal((await cambiar(conf, v)).status, 400, v);
  assert.equal((await cambiar(conf, 'listo para producción')).status, 409);
  assert.equal(guardado(conf), 'ingreso de pedido', 'lo guardado no cambia');

  // Producción mueve uno: el otro sigue «Listo para producción». Vuelve atrás: también, y adentro es «pdv».
  const [uno] = (await pdv('listo')).articulos;
  assert.equal((await cambiar(uno.task_id, 'pedido al proveedor')).status, 200);
  assert.deepEqual(await estados('listo'), ['listo para producción', 'pedido al proveedor']);
  assert.equal((await pdv('listo')).para_avanzar, false);
  assert.equal((await cambiar(uno.task_id, 'listo para producción')).status, 200);
  assert.deepEqual(await estados('listo'), ['listo para producción', 'listo para producción']);
  assert.equal(guardado(uno.task_id), 'pdv');
  assert.equal((await cambiar(uno.task_id, 'pedido al proveedor')).status, 200);

  // La pantalla.
  const vieja = await call('POST', '/views/produccion', { name: `Vieja ${RUN}`, config: { q: RUN, unidades: [], modo: 'lista', columnas: { estado: ['pdv'] } } });
  const p = await navegador.newPage({ viewport: { width: 1500, height: 900 } });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/produccion`);
  await p.getByLabel('Buscar', { exact: true }).fill(RUN);
  const abrir = async (nombre) => {
    await p.getByLabel(`Estado de ${nombre} ${RUN}`, { exact: true }).click();
    const ops = await p.locator('[role=listbox] [role=option]').evaluateAll((xs) => xs.map((x) => [x.textContent.trim(), x.getAttribute('aria-disabled') === 'true' || !!x.disabled]));
    await p.keyboard.press('Escape');
    return ops;
  };
  const espera = await abrir('Gorra oc');
  assert.deepEqual(espera[0], ['Pendiente de boceto u OC', true], 'el de ventas se ve y no se elige');
  assert.ok(!espera.slice(1).some(([n]) => /^(Pdv|Ingreso de pedido|Pedido confirmado|Listo para producción|\$|Pendiente)/.test(n)), JSON.stringify(espera));
  const listos = await abrir('Taza listo');
  assert.ok(listos.some(([n, no]) => n === 'Listo para producción' && !no), JSON.stringify(listos));
  assert.ok(!listos.some(([n]) => /^(Pdv|Ingreso de pedido|Pedido confirmado)/.test(n)));

  // La vista guardada con «pdv»: filtra por «Listo para producción» y no aparece como cambiada.
  assert.ok(vieja.status < 300, JSON.stringify(vieja.data));
  await p.reload();
  await p.getByText(`Vieja ${RUN}`).first().click();
  await p.locator('table.prod-grid tbody tr.prod-art').nth(1).waitFor({ state: 'detached' });
  assert.match(await p.locator('table.prod-grid tbody tr.prod-art').innerText(), /Taza listo/);
  assert.equal(await p.locator('.barra-vista.con-cambios').count(), 0, 'la vista no aparece como cambiada');

  // El tablero por estado del producto: las columnas con el nombre de ventas y cada producto en la suya.
  const tablero = await call('POST', '/views/produccion', { name: `Tablero ${RUN}`, config: { q: RUN, unidades: [], modo: 'tablero', agrupar: 'estado_producto' } });
  assert.ok(tablero.status < 300);
  await p.setViewportSize({ width: 3600, height: 900 });   // todas las columnas a la vista, para arrastrar
  await p.reload();
  await p.getByText(`Tablero ${RUN}`).first().click();
  const col = (n) => p.locator('.prod-estado-board .col', { has: p.locator('.col-head .st-pec', { hasText: n }) });
  await col('Pedido confirmado').locator('.card', { hasText: `Gorra conf ${RUN}` }).waitFor();
  await col('$ Pendiente de Anticipo').locator('.card', { hasText: `Gorra ant ${RUN}` }).waitFor();
  await col('Pendiente Boceto Digital').locator('.card', { hasText: `Gorra boc ${RUN}` }).waitFor();
  await col('Pendiente de boceto u OC').locator('.card', { hasText: `Gorra oc ${RUN}` }).waitFor();
  // Lo que espera a ventas no se arrastra a «Listo para producción»; lo que Producción movió, sí (vuelve atrás).
  await col('Pedido confirmado').locator('.card', { hasText: `Gorra conf ${RUN}` }).dragTo(col('Listo para producción'));
  await col('Pedido al proveedor').locator('.card', { hasText: `Gorra listo ${RUN}` }).dragTo(col('Listo para producción'));
  await col('Listo para producción').locator('.card', { hasText: `Gorra listo ${RUN}` }).waitFor();
  assert.deepEqual(await estados('conf'), ['pedido confirmado', 'pedido confirmado']);

  // El conector: los mismos nombres, y dice cuáles no se eligen.
  const yo = (await call('GET', '/users')).data.find((u) => u.role === 'admin' && u.active !== 0);
  const token = (await call('POST', '/tokens', { name: `MCP ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const mcp = await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'produccion', arguments: { pedido: ped.oc.id } } }) });
  const txt = await mcp.text();
  assert.match(txt, /pendiente de boceto u oc/, txt.slice(0, 300));
  assert.match(txt, /de_ventas/);
  assert.deepEqual(errores, []);
});
