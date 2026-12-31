// Prueba de PANTALLA del tipo de cliente de los pedidos (docs/TIPO-DE-CLIENTE.md): la columna y los filtros de la lista, el recuadro de la
// ficha, corregirlo con la empresa de otra comercial, volver al automático, que Producción no lo corrija, y el celular.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function llamar(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const RUN = Date.now().toString(36);
const HOY = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const hace = (dias) => new Date(Date.parse(`${HOY}T12:00:00Z`) - dias * 864e5).toISOString().slice(0, 10);
// En las capturas, los nombres sin el sufijo de la corrida.
const sinSufijo = (run) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, ''); };
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(600); await p.evaluate(sinSufijo, RUN); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };

test.after(async () => {
  enLaBase(`DELETE FROM settings WHERE key = 'compras_cliente'; DELETE FROM compras_cliente WHERE clave LIKE '%${RUN}'`);
  await navegador?.close();
});

test('pantalla Pedidos: tipo de cliente en la lista, en la ficha y corregido a mano', opciones, async () => {
  const persona = (n, profile) => llamar('POST', '/api/users', { email: `${n.toLowerCase()}.tc${RUN}@formas.ar`, name: `${n} Prueba`, role: 'member', profile });
  const [ana, beto, prod] = [await persona('Ana', 'comercial'), await persona('Beto', 'comercial'), await persona('Pablo', 'produccion')];
  const { token } = await llamar('POST', '/api/tokens', { name: `Tipo pantalla ${RUN}`, source: 'api' });
  const emp = async (n, owner = ana) => (await llamar('POST', '/api/records/company', { props: { name: `${n} ${RUN}`, owner_id: owner.id } })).id;
  const [madre, hija, vuelve, nueva, sola] = [await emp('Alimentos Pampa', beto), await emp('Molino Pampa Norte'), await emp('Hotel Laguna'), await emp('Estudio Ribera'), await emp('Bodega Tres Cerros')];
  const compra = (n, fecha, vendedor, unidad) => ({ clave: `${n} ${fecha} ${RUN}`, fecha, cliente: `${n} ${RUN}`, vendedor, unidad });
  await llamar('PUT', '/hooks/clientes/compras', { desde: '2017-01-01', hasta: HOY, fin: true, compras: [compra('Alimentos Pampa', hace(75), 'Beto Prueba', 'Corporate'), compra('Hotel Laguna', hace(610), 'Ana Prueba', 'Formas Shop')] }, { authorization: `Bearer ${token}` });
  await llamar('PUT', `/api/grupos/empresa/${madre}`, { con: hija, modo: 'junto' });
  const deal = (await llamar('POST', '/api/records/deal', { props: { dealname: `Consulta kits ${RUN}`, link_a_darwin: 'https://ejemplo.test/chat/1-5491100000000', owner_id: ana.id } })).id;
  enLaBase(`UPDATE records SET created_at = '${hace(12)}T15:00:00.000Z' WHERE id = ${deal}`);
  let n = 70000 + (Date.now() % 20000);
  const pedido = async (company, monto, negocio) => {
    const num = ++n, { id } = await llamar('POST', '/api/records/order', { props: { hs_order_name: `PDV ${num} ${RUN}`, owner_id: ana.id } });
    enLaBase(`UPDATE records SET props = json_patch(props, '${JSON.stringify({ fecha_pedido: HOY, pedido_finnegans: `PEDVTASTP - ${num}`, pdv_finnegans: String(num), hs_total_price: monto, unidad_de_negocio: 'FORMAS SHOP' })}') WHERE id = ${id}`);
    await llamar('POST', '/api/associations', { from_id: id, to_id: company });
    if (negocio) await llamar('POST', '/api/associations', { from_id: id, to_id: negocio });
    return id;
  };
  const deHija = await pedido(hija, 4200000, deal);
  await pedido(vuelve, 860000);
  await pedido(nueva, 310000);
  const deSola = await pedido(sola, 1450000);

  const abrir = async (ancho, alto, u = ana, extra = {}) => {
    const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    return [ctx, p];
  };
  const fila = (p, t) => p.locator('table tbody tr', { hasText: t });

  const [ctx, p] = await abrir(1440, 800);
  try {
    // Una vista de este navegador de antes de la columna: la suma una sola vez, al lado de la etapa.
    await p.goto(`${CRM}/orders`);
    await p.evaluate(() => {
      localStorage.removeItem('crm.view.order.tipo-cliente');
      localStorage.setItem('crm.view.order', JSON.stringify({ groups: [], columns: ['pdv_finnegans', '__company', 'hs_pipeline_stage', 'hs_total_price'], sort: 'hs_lastmodifieddate', dir: 'desc' }));
    });
    await p.goto(`${CRM}/orders?v=all`);
    await fila(p, 'Molino Pampa').waitFor();
    assert.equal(await p.locator('table thead th', { hasText: /^Tipo de cliente/ }).count(), 1);
    assert.match(await fila(p, 'Molino Pampa').innerText(), /Ya activo/);
    assert.match(await fila(p, 'Hotel Laguna').innerText(), /Recuperado/);
    assert.match(await fila(p, 'Estudio Ribera').innerText(), /Nuevo/);
    await foto(p, '1-lista');

    await p.getByRole('button', { name: /^Tipo de cliente/ }).first().click();
    await p.locator('.opt', { hasText: 'Ya activo' }).click();
    await p.locator('.opt', { hasText: 'Recuperado' }).click();
    await fila(p, 'Estudio Ribera').waitFor({ state: 'detached' });
    await fila(p, 'Hotel Laguna').waitFor();
    assert.equal(await fila(p, 'PDV').count(), 2);
    await foto(p, '2-filtro');
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: 'Vino de Darwin' }).click();
    await fila(p, 'Hotel Laguna').waitFor({ state: 'detached' });
    assert.equal(await fila(p, 'Molino Pampa').count(), 1);

    // La ficha: por qué, con la empresa del grupo que ya compraba.
    await p.goto(`${CRM}/orders/${deHija}`);
    const card = p.locator('.tipo-cliente');
    await card.waitFor();
    const t = await card.innerText();
    for (const re of [/Ya activo/, /Alimentos Pampa/, /12 meses anteriores/, /Beto Prueba · Corporate/, /Consultó el/]) assert.match(t, re);
    assert.equal(await card.evaluate((e) => e.scrollWidth > e.clientWidth + 1), false, 'nada se sale del recuadro');
    await card.scrollIntoViewIfNeeded();
    await foto(p, '3-ficha');

    // Corregir: sin motivo no se guarda; la empresa puede ser la de otra comercial.
    await p.goto(`${CRM}/orders/${deSola}`);
    await card.getByRole('button', { name: 'Corregir' }).click();
    const m = p.getByRole('dialog');
    await m.getByRole('button', { name: 'Ya activo' }).click();
    const guardar = m.getByRole('button', { name: 'Guardar' });
    assert.equal(await guardar.isDisabled(), true);
    await m.getByPlaceholder(/mismo grupo/).fill('Es del mismo dueño, le vendía Beto');
    await m.getByRole('button', { name: 'Elegir la empresa' }).click();
    await m.getByPlaceholder('Buscar la empresa…').fill(`Alimentos Pampa ${RUN}`);
    await m.locator('.picker-opt', { hasText: 'Alimentos Pampa' }).click();
    await foto(p, '4-corregir');
    await guardar.click();
    await card.getByText('Es del mismo dueño, le vendía Beto').waitFor();
    assert.match(await card.innerText(), /Ya activo[\s\S]*Ana Prueba/);
    await foto(p, '5-corregido');
    await p.evaluate(() => sessionStorage.clear());
    await p.goto(`${CRM}/orders?v=all`);
    await fila(p, 'Bodega Tres').getByText('a mano').waitFor();
    await p.goto(`${CRM}/orders/${deSola}`);
    await card.getByRole('button', { name: 'Corregir' }).click();
    await m.getByRole('button', { name: 'Volver al automático' }).click();
    await card.getByText('Ni la empresa ni su grupo habían comprado').waitFor();
  } finally { await ctx.close(); }

  const [cp, q] = await abrir(1366, 700, prod);
  await q.goto(`${CRM}/orders/${deHija}`);
  await q.locator('.tipo-cliente').waitFor();
  assert.equal(await q.locator('.tipo-cliente').getByRole('button', { name: 'Corregir' }).count(), 0, 'Producción lo ve y no lo corrige');
  await cp.close();

  const [cel, c] = await abrir(390, 844, ana, { isMobile: true, hasTouch: true });
  await c.goto(`${CRM}/orders/${deHija}`);
  await c.locator('.tipo-cliente').waitFor();
  assert.equal(await c.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  await c.locator('.tipo-cliente').scrollIntoViewIfNeeded();
  await foto(c, '6-celular');
  await cel.close();

  if (!CAPTURAS) return;
  const [osc, o] = await abrir(1280, 640, ana, { colorScheme: 'dark' });
  await o.goto(`${CRM}/orders?v=all`);
  await o.locator('table .ec-recuperado').first().waitFor();
  await foto(o, '7-lista-oscuro');
  await o.goto(`${CRM}/orders/${deHija}`);
  await o.locator('.tipo-cliente').scrollIntoViewIfNeeded();
  await foto(o, '8-ficha-oscuro');
  await osc.close();
});
