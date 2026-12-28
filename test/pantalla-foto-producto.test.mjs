// Prueba de la foto de producto (28/12/2026; web/src/FotoProducto.tsx y guardarFoto en produccion.ts). Con datos inventados controla que:
// - en Producción, la vista previa y la ficha del pedido la foto se abre grande ahí mismo, y Escape, la cruz o un clic afuera cierran solo
//   la foto: la vista previa de atrás queda abierta;
// - se cambia ese producto en ese pedido (dos genéricos con el mismo SKU quedan separados; una prenda, en todos sus talles), se ve en
//   todas las pantallas, una relectura no la pisa y se puede volver a la original;
// - la cambian los que editan el producto: ni «Solo mira», ni Marketing, ni Depósito, ni quien no ve el pedido; Ventas la ve;
// - el conector (producto_foto) hace lo mismo.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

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

async function call(method, path, body, como) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const fila = (sql) => JSON.parse(enLaBase(sql)).at(-1).results[0];

let siguiente = 1670000 + Math.floor(Math.random() * 9000);
async function pedido(owner, nombre, productos) {
  const npdv = String(siguiente++);
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${nombre} ${RUN}`, pdv_finnegans: npdv, owner_id: owner, unidad_de_negocio: 'CORPORATE', cliente_clickup: `${nombre} ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' } })).data;
  enLaBase(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${productos.map((n, i) => `(${ped.id}, ${i}, '${n.slice(0, 3)}${RUN}', '${n} ${RUN}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  return { id: ped.id, npdv };
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const archivo = { name: 'nueva.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
const foto = { base64: png, tipo: 'image/png' };
const propia = /^\/api\/produccion\/.+\/foto\?v=/;

test('La foto de un producto: grande encima de la pantalla y se cambia solo en ese pedido', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const usuario = async (n, perfil, role = 'member') => {
    const r = await call('POST', '/users', { email: `${n}.fp.${RUN}@formas.ar`, name: `${n} ${RUN}`, role, ...(perfil ? { perfiles: [perfil] } : {}) });
    assert.ok(r.status < 300, JSON.stringify(r.data));
    return r.data;
  };
  const [ceci, vende, otra, mira, mkt, mesa] = [await usuario('ceci', 'produccion'), await usuario('vende', 'comercial'), await usuario('otra', 'comercial'),
    await usuario('mira', 'produccion', 'viewer'), await usuario('mkt', 'marketing'), await usuario('mesa', 'deposito')];
  const uno = await pedido(vende.id, 'Lumbre', ['Gorra', 'Gorro', 'Remera', 'Remeron', 'Botella']);
  // Gorra y Gorro comparten SKU (un genérico); Remera y Remeron son dos talles de una prenda.
  enLaBase(`UPDATE line_items SET code = 'GEN${RUN}' WHERE record_id = ${uno.id} AND position IN (0, 1)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === uno.npdv);
  const art = async (n) => (await pdv()).articulos.find((a) => a.nombre.startsWith(`${n} `));
  const items = async (como) => (await call('GET', `/records/order/${uno.id}/products`, undefined, como)).data.items;
  const item = async (n, como) => (await items(como)).find((x) => x.name.startsWith(`${n} `));
  const [gorra, gorro, remera, remeron, botella] = [await art('Gorra'), await art('Gorro'), await art('Remera'), await art('Remeron'), await art('Botella')];
  assert.ok((await items()).every((x) => x.clickup_task), 'cada producto tiene su artículo');
  const original = `data:image/png;base64,${png}`;
  enLaBase(`INSERT INTO products (code, name, image_url, checked_at) VALUES ('Bot${RUN}', 'Botella ${RUN}', '${original}', '2999-01-01T00:00:00Z')`);
  assert.equal((await item('Botella')).image_url, original);

  const ruta = (task, id = uno.id) => `/records/order/${id}/productos/${encodeURIComponent(task)}/foto`;
  for (const [quien, u] of [['otra comercial', otra], ['solo mira', mira], ['marketing', mkt], ['depósito', mesa]]) {
    for (const [m, r] of [['POST', ruta(gorra.task_id)], ['DELETE', ruta(gorra.task_id)], ['POST', `/produccion/${gorra.task_id}/foto`]]) {
      const x = await call(m, r, m === 'POST' ? foto : undefined, u.email);
      assert.ok([403, 404].includes(x.status), `${quien}: ${m} ${r} dio ${x.status}`);
    }
  }
  assert.equal((await call('POST', `/produccion/${gorra.task_id}/foto`, foto, vende.email)).status, 403, 'Ventas no edita Producción');
  const dos = await pedido(vende.id, 'Ajeno', ['Mochila']);
  assert.equal((await call('POST', ruta(gorra.task_id, dos.id), foto, vende.email)).status, 404, 'un artículo de otro pedido');
  assert.equal((await call('POST', ruta(gorra.task_id), { base64: png, tipo: 'text/plain' }, vende.email)).status, 400);

  // Una comercial la cambia: ese producto y ninguno más.
  const r = await call('POST', ruta(gorra.task_id), foto, vende.email);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.foto, propia);
  assert.equal((await item('Gorra', vende.email)).image_url, r.data.foto);
  assert.equal((await art('Gorra')).foto, r.data.foto);
  assert.equal((await item('Gorro')).image_url, null, 'el otro genérico con el mismo SKU no cambia');
  assert.equal((await art('Gorro')).foto ?? null, null);
  const ver = (url, u) => fetch(`${CRM}${url}`, { headers: { 'x-dev-user': u.email } }).then((x) => x.status);
  assert.deepEqual([await ver(r.data.foto, vende), await ver(r.data.foto, mesa), await ver(r.data.foto, ceci)], [200, 200, 200]);
  assert.deepEqual([await ver(r.data.foto.split('?')[0], vende), await ver(r.data.foto.split('?')[0], mesa)], [404, 404], 'sin la dirección que da el Hub, no');

  // Una prenda con talles: la foto va a los dos, y sacarla también.
  enLaBase(`UPDATE produccion SET grupo_talle = 'g${RUN}' WHERE task_id IN ('${remera.task_id}', '${remeron.task_id}')`);
  assert.equal((await call('POST', ruta(remeron.task_id), foto, vende.email)).status, 200);
  const deTalles = () => fila(`SELECT COUNT(*) AS n, COUNT(DISTINCT r2_key) AS k FROM produccion_foto WHERE task_id IN ('${remera.task_id}', '${remeron.task_id}')`);
  assert.deepEqual(deTalles(), { n: 2, k: 1 });
  assert.equal((await call('DELETE', ruta(remera.task_id), undefined, vende.email)).status, 200);
  assert.equal(deTalles().n, 0);
  enLaBase(`UPDATE produccion SET grupo_talle = NULL WHERE task_id IN ('${remera.task_id}', '${remeron.task_id}')`);

  // ---- La pantalla ----
  const pantalla = async (u) => {
    const c = await navegador.newContext({ viewport: { width: 1366, height: 800 }, extraHTTPHeaders: { 'x-dev-user': u.email } });
    t.after(() => c.close());
    const q = await c.newPage();
    q.setDefaultTimeout(15000);
    return { c, q };
  };
  const { c, q } = await pantalla(ceci);
  const visor = (p, n) => p.getByRole('dialog', { name: `Foto de ${n} ${RUN}` });
  await q.goto(`${CRM}/produccion`);
  await q.getByLabel('Buscar', { exact: true }).fill(uno.npdv);
  const tr = q.locator('tr.prod-art', { hasText: `Botella ${RUN}` });
  const mini = tr.getByRole('button', { name: `Ver la foto de Botella ${RUN}` });
  const abiertas = c.pages().length;
  await mini.click();
  const v = visor(q, 'Botella');
  await v.waitFor();
  assert.equal(c.pages().length, abiertas, 'no abre otra pestaña');
  const img = await v.locator('img').boundingBox();
  assert.ok(img.height > 500, `la foto se ve grande (${img.height})`);
  await q.keyboard.press('Escape');
  await v.waitFor({ state: 'detached' });
  assert.ok(await mini.evaluate((x) => x === document.activeElement), 'el foco vuelve a la miniatura');
  await mini.click();
  await q.mouse.click(20, 400);
  await v.waitFor({ state: 'detached' });
  assert.equal(await q.locator('.drawer, [role=dialog]').count(), 0, 'el clic afuera no abre la fila de atrás');

  // Cambiarla desde Producción y que una relectura no la pise.
  await mini.click();
  await v.locator('input[type=file]').setInputFiles(archivo);
  await v.getByRole('button', { name: 'Volver a la original' }).waitFor();
  assert.match(await v.locator('img').getAttribute('src'), propia);
  enLaBase(`UPDATE products SET image_url = '${original}#2' WHERE code = 'Bot${RUN}'`);
  await call('POST', '/integrations/clickup/sync', {});
  assert.match((await art('Botella')).foto, propia);
  assert.match((await item('Botella')).image_url, propia);
  await v.getByRole('button', { name: 'Volver a la original' }).click();
  await v.getByRole('button', { name: 'Sí, volver' }).click();
  await v.getByRole('button', { name: 'Volver a la original' }).waitFor({ state: 'detached' });
  assert.equal((await art('Botella')).foto, `${original}#2`, 'vuelve a la original, ya actualizada');
  await v.getByRole('button', { name: 'Cerrar' }).click();
  await v.waitFor({ state: 'detached' });

  // La vista previa: la foto encima, y Escape cierra solo la foto. Sin foto, se agrega.
  await tr.locator('.prod-art-txt .ellipsis').first().click();
  const previa = q.locator('.productos-pedido');
  await previa.waitFor();
  await previa.getByRole('button', { name: `Agregar foto a Gorro ${RUN}` }).click();
  const g = visor(q, 'Gorro');
  await g.locator('input[type=file]').setInputFiles(archivo);
  await g.locator('img').waitFor();
  await q.keyboard.press('Escape');
  await g.waitFor({ state: 'detached' });
  assert.equal(await previa.count(), 1, 'la vista previa sigue abierta');
  await q.locator('tr.prod-art', { hasText: `Gorro ${RUN}` }).getByRole('button', { name: `Ver la foto de Gorro ${RUN}` }).waitFor();
  assert.match((await art('Gorro')).foto, propia);

  // La ficha: la comercial la cambia; quien solo mira la ve grande, sin botones.
  const ficha = async (u) => { const x = await pantalla(u); await x.q.goto(`${CRM}/orders/${uno.id}`); await x.q.getByRole('button', { name: `Ver la foto de Gorra ${RUN}` }).first().click(); return visor(x.q, 'Gorra'); };
  await (await ficha(vende)).getByRole('button', { name: 'Cambiar foto' }).waitFor();
  const sm = await ficha(mira);
  await sm.locator('img').waitFor();
  assert.equal(await sm.getByRole('button').count(), 1, 'solo la cruz');

  // El conector.
  const tok = (await call('POST', '/tokens', { name: 'MCP', source: 'mcp', user_id: vende.id })).data.token;
  const mcp = async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const lista = (await mcp('productos_logo_boceto', { id: uno.id })).structuredContent;
  assert.ok(JSON.stringify(lista).includes(botella.task_id), 'trae la tarea de cada producto');
  assert.ok(!(await mcp('producto_foto', { id: uno.id, tarea: botella.task_id, ...foto })).isError);
  assert.match((await item('Botella')).image_url, propia);
  assert.ok(!(await mcp('producto_foto', { id: uno.id, tarea: botella.task_id, original: true })).isError);
  assert.equal((await item('Botella')).image_url, `${original}#2`);
  assert.ok((await mcp('producto_foto', { id: uno.id, tarea: 'no-existe', ...foto })).isError);
});
