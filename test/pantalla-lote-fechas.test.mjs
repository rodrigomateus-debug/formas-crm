// Prueba de PANTALLA del cambio de fechas en lote de Producción (Rodrigo 18/12/2026: «la fecha se abre por detrás, es
// rarísimo»). En «Cambiar una fecha de N artículos», el calendario de «Elegí el día» se abría DETRÁS del modal, cortado y
// tapado: los flotantes que se abren en document.body (.popover) iban por debajo de la capa de los modales (.overlay).
// Esta prueba, con datos inventados:
// - elige artículos de dos pedidos en la tabla, abre «Fechas» y el calendario, y controla que el calendario quede ARRIBA
//   del modal (lo que se ve en su centro es el calendario) y entero dentro de la pantalla;
// - elige el día y cambia: la «Entrega real» queda en cada artículo elegido (y no en el que no), la «Fecha real de
//   entrega» de los dos pedidos se mueve y al comercial y su back office les llega el aviso;
// - cambia otra fecha («Egreso al impresor») en los mismos, y la borra desde el conector de Claude (produccion_editar_lote),
//   con los permisos de la pantalla (Ventas no puede).
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';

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
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const enDias = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); };

test('Producción: cambiar fechas en lote, con el calendario arriba del modal', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(async () => { como = null; await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.lf.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const vende = await usuario('vende', { profile: 'comercial' });
  const bo = await usuario('bo', { perfiles: ['backoffice'] });
  assert.equal((await call('PATCH', `/users/${bo.id}`, { ve_usuarios: [vende.id] })).status, 200);

  // Dos pedidos de Formas Shop con dos productos cada uno: el Hub les arma el PDV.
  const pedidos = [];
  for (const [k, prods] of [['A', ['Gorra', 'Taza']], ['B', ['Botella', 'Lapicera']]]) {
    const npdv = String(80000 + Math.floor(Math.random() * 9000));
    const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Lote ${k} ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'FORMAS SHOP',
      cliente_clickup: `Cliente Lote ${k} ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: enDias(20), owner_id: vende.id } })).data;
    assert.ok(p?.id, JSON.stringify(p));
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${p.id}`);
    sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${prods.map((x, i) => `(${p.id}, ${i}, '${x.slice(0, 3).toUpperCase()}${RUN}', '${x} ${RUN}', ${(i + 1) * 10})`).join(', ')}`);
    sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
    pedidos.push({ ...p, npdv });
  }
  await call('POST', '/integrations/clickup/sync', {});
  const pdvs = async () => (await call('GET', '/produccion?unidades=FORMAS SHOP&cerrados=1')).data.pdvs.filter((x) => pedidos.some((p) => p.npdv === x.npdv));
  const arts = async () => (await pdvs()).flatMap((x) => x.articulos);
  assert.equal((await pdvs()).length, 2, 'el Hub armó los dos PDV');

  const p = await navegador.newPage({ viewport: { width: 1400, height: 700 } });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/produccion`);
  await p.getByLabel('Buscar', { exact: true }).fill(RUN);
  // Los dos de A y la Botella de B (la Lapicera, no).
  const elegidos = [`Gorra ${RUN}`, `Taza ${RUN}`, `Botella ${RUN}`];
  for (const n of elegidos) await p.locator('table.prod-grid tbody tr', { hasText: n }).locator('td.prod-check input[type=checkbox]').check();
  await p.locator('.lote-barra').getByText('3 artículos').waitFor();

  // Fechas → «Elegí el día»: el calendario se ve entero y arriba del modal.
  const elegirDia = async (fecha) => {
    await p.locator('.lote-fecha').click();
    const cal = p.locator('.cal-pop');
    await cal.waitFor();
    const caja = await cal.boundingBox();
    assert.ok(caja.y >= 0 && caja.y + caja.height <= 700 && caja.x >= 0 && caja.x + caja.width <= 1400, `el calendario entra en la pantalla: ${JSON.stringify(caja)}`);
    const tapado = await p.evaluate(() => {
      const c = document.querySelector('.cal-pop').getBoundingClientRect();
      return [[c.left + c.width / 2, c.top + c.height / 2], [c.left + 12, c.top + 12], [c.right - 12, c.bottom - 12]]
        .filter(([x, y]) => !document.elementFromPoint(x, y)?.closest('.cal-pop')).length;
    });
    assert.equal(tapado, 0, 'nada tapa el calendario (antes quedaba detrás del modal)');
    await cal.getByRole('button', { name: 'En una semana' }).click();
    await cal.waitFor({ state: 'detached' });
    assert.equal(fecha, enDias(7));
  };
  const lote = p.locator('.lote-barra');
  await lote.getByRole('button', { name: 'Fechas' }).click();
  const modal = p.getByRole('dialog', { name: /Cambiar una fecha de 3 artículos/ });
  await modal.waitFor();
  const dia = enDias(7);
  await elegirDia(dia);
  await modal.getByRole('button', { name: 'Cambiar en 3 artículos' }).click();
  await p.locator('.toast', { hasText: 'Listo: entrega real cambiado en 3 artículos' }).waitFor();
  await modal.waitFor({ state: 'detached' });

  let todos = await arts();
  for (const n of elegidos) assert.equal(todos.find((a) => a.nombre.startsWith(n)).entrega_real, dia, n);
  assert.notEqual(todos.find((a) => a.nombre.startsWith(`Lapicera ${RUN}`)).entrega_real, dia, 'la que no se eligió queda como estaba');
  // La fecha real de los dos pedidos y el aviso al comercial y a su back office (uno por pedido).
  for (const ped of pedidos) {
    const rec = (await call('GET', `/records/order/${ped.id}`)).data.record.props;
    assert.equal(rec.fecha_entrega_real, dia, `fecha real del pedido ${ped.npdv}`);
  }
  for (const u of [vende, bo]) {
    como = u.email;
    const n = (await call('GET', '/notificaciones')).data.items.filter((x) => x.kind === 'entrega_fecha' && pedidos.some((ped) => ped.id === x.record_id));
    assert.deepEqual(new Set(n.map((x) => x.record_id)), new Set(pedidos.map((ped) => ped.id)), `avisos de ${u.email}`);
    assert.ok(n.every((x) => /en Producción/.test(x.texto)), n.map((x) => x.texto).join(' | '));
  }
  como = null;

  // Otra fecha a los mismos (la selección queda): «Egreso al impresor».
  await lote.getByRole('button', { name: 'Fechas' }).click();
  await modal.waitFor();
  await modal.getByRole('combobox').first().click();
  await p.getByRole('option', { name: 'Egreso al impresor' }).click();
  await elegirDia(dia);
  await modal.getByRole('button', { name: 'Cambiar en 3 artículos' }).click();
  await p.locator('.toast', { hasText: 'Listo: egreso al impresor cambiado en 3 artículos' }).waitFor();
  todos = await arts();
  for (const n of elegidos) assert.equal(todos.find((a) => a.nombre.startsWith(n)).egreso_impresor, dia, n);
  assert.equal(todos.find((a) => a.nombre.startsWith(`Lapicera ${RUN}`)).egreso_impresor ?? null, null);
  assert.deepEqual(errores, []);
  await p.close();

  // Desde el conector de Claude, con los permisos de la pantalla: Ventas no; Producción sí, también para borrar la fecha.
  const prod = await usuario('prod', { perfiles: ['produccion'] });
  const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const mcp = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const ids = todos.filter((a) => elegidos.some((n) => a.nombre.startsWith(n))).map((a) => a.task_id);
  const borrar = { tareas: ids, campo: 'egreso_impresor', valor: null };
  assert.equal((await (await mcp(await tokenDe(vende)))('produccion_editar_lote', borrar)).isError, true, 'Ventas no edita Producción');
  const r = await (await mcp(await tokenDe(prod)))('produccion_editar_lote', borrar);
  assert.ok(!r.isError, JSON.stringify(r));
  assert.equal(JSON.parse(r.content[0].text).cambiados, 3);
  todos = await arts();
  for (const n of elegidos) assert.equal(todos.find((a) => a.nombre.startsWith(n)).egreso_impresor ?? null, null, n);
});
