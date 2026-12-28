// «Va sin logo» en pantalla (Ro, 28/12/2026; sinLogo.ts), con datos inventados: se marca desde «Logo» en el pedido, ocupa el lugar de
// los casilleros Logo y Boceto y se deshace; en Producción se ve debajo del nombre (tabla, celular), se cambia desde ahí y ninguna
// fila pasa de dos renglones; en Depósito, en el producto que sale. Claro y oscuro, 1440 y 390.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. CAPTURAS=<carpeta> las guarda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
const NPDV = String(1920000 + Math.floor(Math.random() * 9000));   // rango propio de esta prueba
const PRODUCTOS = [['BOT', 'Botella térmica 500 ml', 120, '<rect x="24" y="6" width="12" height="8" rx="2" fill="#334"/><rect x="19" y="14" width="22" height="42" rx="6" fill="#3d7ea6"/>'],
  ['CAJ', 'Caja de cartón microcorrugado', 120, '<path d="M10 24l20-9 20 9v22l-20 9-20-9z" fill="#c49a6c"/><path d="M10 24l20 9 20-9M30 33v22" stroke="#8a6238" fill="none"/>'],
  ['TAZ', 'Taza de cerámica blanca', 60, '<rect x="14" y="18" width="26" height="28" rx="4" fill="#fff" stroke="#99a"/><path d="M40 24c10 0 10 14 0 14" fill="none" stroke="#99a" stroke-width="3"/>']];

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}

test('«Va sin logo» en el pedido, Producción y Depósito', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const emp = (await call('POST', '/records/company', { props: { name: `Viento Norte ${RUN}` } })).data;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Viento Norte`, pdv_finnegans: NPDV, unidad_de_negocio: 'CORPORATE', cliente_clickup: 'Viento Norte', hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' }, associations: [emp.id] })).data;
  enLaBase(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${PRODUCTOS.map(([c, n, q], i) => `(${ped.id}, ${i}, '${c}${RUN}', '${n}', ${q})`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const pdv = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === NPDV);
  const lisos = async () => (await pdv()).articulos.filter((a) => a.sin_logo).map((a) => a.nombre);
  for (const a of (await pdv()).articulos) if (/Caja|Taza/.test(a.nombre)) assert.equal((await call('PATCH', `/produccion/${a.task_id}`, { campo: 'estado', valor: a.nombre.startsWith('Caja') ? 'en el impresor' : 'boceto pendiente' })).status, 200);

  const dibujo = (n) => { const x = PRODUCTOS.find((p) => p[1] === n); return x && `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><rect width="60" height="60" fill="#f4f5f8"/>${x[3]}</svg>`)}`; };
  const pagina = async (width, colorScheme = 'light', height = 1000, extra = {}) => {
    const c = await navegador.newContext({ viewport: { width, height }, colorScheme, deviceScaleFactor: CAPTURAS ? 2 : 1, ...extra });
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await p.addInitScript((tema) => { localStorage.setItem('crm:preview-chat', '0'); localStorage.setItem('crm-tema', tema); }, colorScheme);
    await p.route(`**/api/records/order/${ped.id}/products`, async (r) => { const d = await (await r.fetch()).json(); for (const i of d.items) i.image_url = dibujo(i.name); await r.fulfill({ json: d }); });
    await p.route(/api\/produccion(\?.*)?$/, async (r) => { const d = await (await r.fetch()).json(); d.pdvs = d.pdvs.filter((x) => x.npdv === NPDV); for (const x of d.pdvs) for (const a of x.articulos) a.foto = dibujo(a.nombre) ?? a.foto; await r.fulfill({ json: d }); });
    // Con Drive conectado, como en el Hub publicado.
    await p.route(new RegExp(`/api/records/order/${ped.id}/(logos|bocetos)$`), async (r) => { if (r.request().method() !== 'GET') return r.continue(); await r.fulfill({ json: { ...await (await r.fetch()).json(), configurado: true } }); });
    return p;
  };
  const foto = async (l, n) => { if (CAPTURAS) { await l.page().waitForTimeout(600); await l.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  const entra = (l) => l.evaluate((e) => e.scrollWidth <= e.clientWidth + 1);

  // En el pedido: se marca desde «Logo».
  const p = await pagina(1440, 'light', 1800);
  await p.goto(`${CRM}/orders/${ped.id}`);
  const panel = p.locator('.productos-pedido');
  const fila = (n, en = panel) => en.locator('.product-item', { has: en.page().locator('.product-name', { hasText: n }) });
  await fila('Caja').locator('.producto-casillero', { hasText: 'Logo' }).click();
  const op = p.getByRole('dialog').getByRole('button', { name: /Va sin logo/ });
  await op.waitFor();
  await foto(p.getByRole('dialog'), '2-como-se-marca');
  await op.click();
  await fila('Caja').getByText('Va sin logo').waitFor();
  assert.deepEqual(await lisos(), ['Caja de cartón microcorrugado']);
  assert.equal(await fila('Caja').locator('.producto-casillero').count(), 1, 'en el lugar de los dos');
  assert.equal(await fila('Taza').locator('.producto-casillero').count(), 2, 'al que le falta cargar, le sigue faltando');
  await foto(panel, '1-ficha-del-pedido');
  // Se deshace y se vuelve a marcar.
  await fila('Caja').locator('.producto-casillero').click();
  await p.getByText('Ahora lleva logo').click();
  await fila('Caja').locator('.producto-casillero').nth(1).waitFor();
  assert.deepEqual(await lisos(), []);
  await fila('Caja').locator('.producto-casillero', { hasText: 'Logo' }).click();
  await op.click();
  await fila('Caja').getByText('Va sin logo').waitFor();

  for (const [width, tema] of [[390, 'light'], [390, 'dark'], [1440, 'dark']]) {
    const c = await pagina(width, tema, 1800);
    await c.goto(`${CRM}/orders/${ped.id}`);
    const x = c.locator('.productos-pedido');
    await fila('Caja', x).getByText('Va sin logo').waitFor();
    assert.ok(await entra(x), `el pedido entra (${width} ${tema})`);
    await foto(x, `6-ficha-${width}-${tema}`);
    await c.context().close();
  }

  // En Producción: debajo del nombre, sin «Falta boceto», y se cambia desde ahí.
  for (const tema of ['light', 'dark']) {
    const c = await pagina(1440, tema);
    await c.goto(`${CRM}/produccion?unidades=CORPORATE`);
    const chip = c.locator('.chip-sin-logo');
    await chip.first().waitFor();
    assert.equal(await chip.count(), 1);
    const filas = c.locator('tr', { has: c.locator('.prod-art-chips') });
    assert.ok((await filas.evaluateAll((xs) => Math.max(...xs.map((x) => x.offsetHeight)))) <= 64, 'dos renglones como mucho');
    const caja = c.locator('tr', { has: chip });
    assert.equal(await caja.getByText('Falta boceto').count(), 0);
    const { fondo, letra } = await chip.first().evaluate((e) => { const s = getComputedStyle(e); return { fondo: s.backgroundColor, letra: s.color }; });
    const luz = (x) => { const [r, g, b] = x.match(/[\d.]+/g).map((v) => { const k = v / 255; return k <= 0.03928 ? k / 12.92 : ((k + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [a, b] = [luz(fondo), luz(letra)].sort((x, y) => y - x);
    assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `se lee (${tema}: ${letra} sobre ${fondo})`);
    await foto(c.locator('body'), `3-produccion-${tema}`);
    if (tema === 'light') {
      await chip.first().click();
      await foto(c.getByRole('dialog'), '4-produccion-cambiarlo');
      await c.getByRole('dialog').getByRole('button', { name: /Ahora lleva logo/ }).click();
      await chip.first().waitFor({ state: 'detached' });
      assert.deepEqual(await lisos(), []);
      assert.equal((await call('PUT', `/records/order/${ped.id}/sin-logo`, { producto: `CAJ${RUN}`, producto_nombre: 'Caja de cartón microcorrugado', sin_logo: true })).status, 200);
    }
    await c.context().close();
  }
  const ceci = (await call('POST', '/users', { email: `ceci-sl.${RUN}@formas.ar`, name: 'Ceci de prueba', role: 'member', profile: 'produccion' })).data;
  const cel = await pagina(390, 'light', 1100, { isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-dev-user': ceci.email } });
  await cel.goto(`${CRM}/produccion/${encodeURIComponent((await pdv()).task_id)}`);
  await cel.locator('.chip-sin-logo').first().waitFor();
  assert.equal(await cel.locator('.chip-sin-logo').count(), 1);
  assert.ok(await entra(cel.locator('body')), 'en el celular no se corre');
  await foto(cel.locator('body'), '7-produccion-celular');

  // En Depósito.
  enLaBase(`UPDATE produccion SET estado = 'listo para entregar', entrega_real = '2027-01-15' WHERE record_id = ${ped.id} AND es_pdv = 0`);
  const d = await pagina(1200, 'light', 1200);
  await d.route('**/api/meta', async (r) => { const m = await (await r.fetch()).json(); m.me = { ...m.me, role: 'member', profile: 'deposito', perfiles: '["deposito"]' }; await r.fulfill({ json: m }); });
  await d.route('**/api/deposito/dia*', async (r) => {
    const x = (await call('GET', '/deposito/dia?fecha=2027-01-15')).data;
    x.tarjetas = x.tarjetas.filter((y) => y.pdv === NPDV);
    for (const y of x.tarjetas) for (const a of y.productos) a.foto = dibujo(a.nombre) ?? a.foto;
    await r.fulfill({ json: x });
  });
  await d.goto(CRM);
  await d.locator('.dep-fila').first().click();
  await d.locator('.chip-sin-logo.grande').waitFor();
  assert.equal(await d.locator('.chip-sin-logo').count(), 1);
  await foto(d.locator('body'), '5-deposito');
});
