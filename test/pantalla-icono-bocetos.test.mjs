// Prueba del iconito de bocetos de Producción (28/12/2026; iconoBoceto en bocetoRegla.ts, IconoBoceto en bocetoProduccion.tsx).
// Con datos inventados controla que:
// - verde: el producto con un boceto asignado, también si ya está listo; naranja: el que no tiene, si el PDV tiene alguno sin
//   asignar (cargado sin producto o mandado por la conversación con «boceto» en el nombre); nada si no lleva o ya se produjo;
// - no cuentan los de mensajes borrados ni los que ya se cargaron; los del chat interno sí (quien ve Producción es del equipo);
// - la fila del PDV avisa en naranja también plegada, y ninguna fila pasa de dos renglones;
// - desde el naranja se ve y se asigna, y pasa a verde; el conector (produccion, cargar_usado_antes) da lo mismo;
// - sin nada cargado no hay iconito.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
const PNG = 'X\'89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc0000003010100c9fe92ef0000000049454e44ae426082\'';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

async function call(method, path, body, como) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const fila = (sql) => JSON.parse(enLaBase(sql)).at(-1).results[0];

async function pedido(owner, nombre, productos) {
  const npdv = String(700000 + Math.floor(Math.random() * 90000));
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${nombre} ${RUN}`, pdv_finnegans: npdv, owner_id: owner, unidad_de_negocio: 'CORPORATE', cliente_clickup: `${nombre} ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' } })).data;
  enLaBase(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${productos.map((n, i) => `(${ped.id}, ${i}, '${n.slice(0, 3)}${RUN}', '${n} ${RUN}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  return { id: ped.id, npdv };
}
const adjunto = (record, nombre, { interno = 0, borrado = false } = {}) => {
  const m = fila(`INSERT INTO mensajes (record_id, user_id, body, interno, borrado_at) VALUES (${record}, 1, 'Va el archivo', ${interno}, ${borrado ? "'2026-12-01T00:00:00Z'" : 'NULL'}) RETURNING id`).id;
  return fila(`INSERT INTO mensaje_adjuntos (record_id, mensaje_id, user_id, nombre, mime, size, data) VALUES (${record}, ${m}, 1, '${nombre}', 'image/png', 69, ${PNG}) RETURNING id`).id;
};
const boceto = (record, nombre, producto) => fila(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id) VALUES (${record}, ${producto ? `'${producto.slice(0, 3)}${RUN}', '${producto} ${RUN}'` : 'NULL, NULL'}, 'tecnico', 'aprobado', 1, '${nombre}', 'image/png', 10, 'x-${RUN}') RETURNING id`).id;

test('Producción: el iconito de bocetos', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const usuario = async (n, perfil) => (await call('POST', '/users', { email: `${n}.ib.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: perfil })).data;
  const ceci = await usuario('ceci', 'produccion'), vende = await usuario('vende', 'comercial');
  const uno = await pedido(vende.id, 'Lumbre', ['Gorra', 'Taza', 'Botella', 'Libreta']);
  const dos = await pedido(vende.id, 'Nada', ['Mochila']);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async (n = uno.npdv) => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === n);
  const art = (p, n) => p.articulos.find((a) => a.nombre.startsWith(n));
  let p = await pdv();
  assert.equal(p.bocetos_sin_asignar, null);
  const editar = async (n, valor) => assert.equal((await call('PATCH', `/produccion/${art(p, n).task_id}`, { campo: 'estado', valor, boceto: 'aprobado' })).status, 200);
  assert.equal((await call('POST', '/produccion/boceto', { tareas: [art(p, 'Libreta').task_id], boceto: 'no_lleva' })).status, 200);
  await editar('Botella', 'listo para entergar');

  const gorra = boceto(uno.id, 'gorra.png', 'Gorra'), suelto = boceto(uno.id, 'frente.png');
  const charla = adjunto(uno.id, 'BOCÉTO taza.png');
  const interno = adjunto(uno.id, 'boceto para el taller.png', { interno: 1 });
  adjunto(uno.id, 'boceto viejo.png', { borrado: true });
  adjunto(uno.id, 'Gorra.png'); adjunto(uno.id, 'remito.png');
  p = await pdv();
  assert.equal(art(p, 'Gorra').boceto_id, gorra);
  assert.equal(art(p, 'Taza').boceto_id, undefined);
  const ids = (x) => [x.total, x.bocetos, x.conversacion.map((a) => a.id)];
  assert.deepEqual(ids(p.bocetos_sin_asignar), [3, [suelto], [interno, charla]]);
  assert.equal((await call('GET', '/produccion', undefined, vende.email)).status, 403, 'Ventas no ve Producción');
  assert.equal((await pdv(dos.npdv)).bocetos_sin_asignar, null);

  const c = await navegador.newContext({ viewport: { width: 1366, height: 720 }, extraHTTPHeaders: { 'x-dev-user': ceci.email } });
  t.after(() => c.close());
  const q = await c.newPage();
  q.setDefaultTimeout(15000);
  await q.goto(`${CRM}/produccion`);
  await q.getByLabel('Buscar', { exact: true }).fill(RUN);
  await q.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 2);
  const tr = (n) => q.locator('tr.prod-art', { hasText: `${n} ${RUN}` }).first();
  const icono = async (n) => { const i = tr(n).locator('.icono-boceto'); return (await i.count()) ? (await i.getAttribute('class')).split(' ')[1] : null; };
  assert.deepEqual([await icono('Gorra'), await icono('Taza'), await icono('Botella'), await icono('Libreta'), await icono('Mochila')], ['asignado', 'sin_asignar', null, null, null]);
  for (const n of ['Gorra', 'Taza']) assert.ok(await tr(n).evaluate((x) => x.offsetHeight) <= 44, 'la fila sigue en dos renglones');
  const cab = (n) => q.locator('tr.prod-pdv', { hasText: n });
  await cab(uno.npdv).getByRole('button', { name: 'Este PDV tiene 3 bocetos sin asignar' }).waitFor();
  assert.equal(await cab(dos.npdv).locator('.icono-boceto').count(), 0);

  await tr('Taza').getByRole('button', { name: /^No tiene un boceto asignado/ }).click();
  const lista = q.getByRole('dialog', { name: 'Bocetos sin asignar' });
  await lista.getByText('BOCÉTO taza.png').waitFor();
  assert.equal(await lista.getByRole('button', { name: /^Asignar/ }).count(), 3);
  await lista.getByRole('button', { name: 'Asignar frente.png a un producto' }).click();
  await q.getByRole('dialog').getByLabel('Producto').click();
  await q.getByRole('option', { name: `Taza ${RUN}` }).click();
  await q.getByText('Producto cambiado').waitFor();
  await q.keyboard.press('Escape');
  await tr('Taza').locator('.icono-boceto.asignado').waitFor();
  assert.equal(await cab(uno.npdv).locator('.icono-boceto').count(), 0, 'ya no hay ningún producto que lo espere');
  assert.equal(art(await pdv(), 'Taza').boceto_id, suelto);
  await tr('Gorra').getByRole('button', { name: 'Tiene un boceto asignado' }).click();
  await q.getByRole('dialog', { name: `Gorra ${RUN} · v1` }).waitFor();

  // El conector: lo mismo, y el filtro del iconito naranja.
  const tok = (await call('POST', '/tokens', { name: 'MCP', source: 'mcp', user_id: ceci.id })).data.token;
  const mcp = async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  adjunto(dos.id, 'Boceto mochila.png');
  const r = (await mcp('produccion', { unidades: ['CORPORATE'], buscar: RUN, bocetos_sin_asignar: true })).structuredContent;
  assert.deepEqual(r.pdvs.map((x) => [x.npdv, x.articulos.length]), [[dos.npdv, 1]]);
});
