// Prueba de PANTALLA de «Expandir» y «Colapsar» (pedido del 24/12/2026: que el botón diga lo que va a hacer, igual
// en todas las vistas, y que en la tarjeta de Pedidos los productos vayan abajo de todo). Con datos inventados, cuida que:
// - ninguna pantalla escriba el texto a mano: lo arma BotonColapsar (vistaControles.tsx);
// - en el tablero de Pedidos, los productos sean lo último de la tarjeta, con sus fotos cerrados y el detalle (sin repetir
//   las fotos) abiertos; que ande con un solo producto y sin fotos;
// - el botón cambie de texto, también con unos abiertos y otros cerrados, y con entregados solos a la vista;
// - la lista de Pedidos, la tabla de Producción y las columnas vacías hagan lo mismo.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
const ENTREGADO = '1237498998';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

test('el texto de «Expandir» y «Colapsar» lo arma un solo componente', () => {
  const raiz = new URL('../web/src/', import.meta.url);
  const malos = [];
  for (const f of readdirSync(raiz, { recursive: true }).map(String).filter((x) => /\.tsx?$/.test(x) && !x.endsWith('vistaControles.tsx'))) {
    readFileSync(new URL(f.replaceAll('\\', '/'), raiz), 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\{\/\*)/.test(l)) return;
      const codigo = l.replace(/\s\/\/ .*$/, '');
      if (/['"`>](Colapsar|Expandir) (productos|vac[ií]as|tod[oa]s)/.test(codigo)) malos.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(malos, [], 'usar BotonColapsar o verboColapsar (web/src/vistaControles.tsx)');
});

async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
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

const FOTOS = ['#2f5d8a', '#8a5a2f', '#3f7a4f', '#7a3f6b'];
// Los productos de cada pedido inventado: nombre y si tiene foto.
const PEDIDOS = [
  { cliente: 'Lácteos del Sur', etapa: CONFIRMADO, prods: [['Botella térmica', 1], ['Mochila urbana', 1], ['Chaleco polar', 1], ['Lapicera metálica', 1], ['Cuaderno A5', 1], ['Gorra', 1]] },
  { cliente: 'Andes Energía', etapa: CONFIRMADO, prods: [['Camisa Oxford', 1]] },
  { cliente: 'Estudio Norte', etapa: CONFIRMADO, prods: [['Taza cerámica', 0], ['Llavero', 0]] },
  { cliente: 'Café del Puerto', etapa: ENTREGADO, prods: [['Vaso térmico', 1], ['Posavasos', 0]] },
];

test('Expandir y colapsar: tarjetas de Pedidos, lista, Producción y columnas vacías', opciones, async (t) => {
  const antes = await call('GET', '/produccion/config');
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });
  const base = 1200000 + Math.floor(Math.random() * 90000);   // un rango que no usa otra prueba
  for (const [i, x] of PEDIDOS.entries()) {
    x.npdv = String(base + i);
    x.nombre = `PDV ${x.npdv} · ${x.cliente} ${RUN}`;
    x.id = (await call('POST', '/records/order', { props: { hs_order_name: x.nombre, pdv_finnegans: x.npdv, unidad_de_negocio: 'FORMAS SHOP', cliente_clickup: `${x.cliente} ${RUN}`,
      hs_pipeline_stage: x.etapa, hs_total_price: 1250000 * (i + 1) } })).id;
    const cods = x.prods.map((_, j) => `COL${i}${j}${RUN}`.toUpperCase());
    sql([`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${x.npdv}') WHERE id = ${x.id}`,
      `INSERT INTO products (code, name, image_url, checked_at) VALUES ${x.prods.map(([n, foto], j) => `('${cods[j]}', '${n}', ${foto ? `'https://fotos.invalid/${(i + j) % FOTOS.length}.svg'` : 'NULL'}, '2999-01-01T00:00:00Z')`).join(', ')}`,
      `INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${x.prods.map(([n], j) => `(${x.id}, ${j}, '${cods[j]}', '${n}', ${(j + 1) * 50})`).join(', ')}`,
      `INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${x.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`].join('; '));
  }
  await call('POST', '/integrations/clickup/sync', {});

  const p = await navegador.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: process.env.CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.route('https://fotos.invalid/**', (r) => {
    const c = FOTOS[Number(/(\d)\.svg/.exec(r.request().url())[1])];
    return r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#fff"/><rect x="12" y="6" width="16" height="28" rx="5" fill="${c}"/></svg>` });
  });
  const foto = async (n, el = p) => { if (process.env.CAPTURAS) { await p.waitForTimeout(400); await el.screenshot({ path: `${process.env.CAPTURAS}/${n}.png` }); } };
  const boton = (que, verbo) => p.locator('.toolbar.vista').getByRole('button', { name: `${verbo} ${que}`, exact: true });
  const dice = async (que, verbo) => {
    await boton(que, verbo).waitFor();
    assert.equal(await boton(que, verbo === 'Colapsar' ? 'Expandir' : 'Colapsar').count(), 0, `un solo botón, y dice «${verbo} ${que}»`);
  };
  const buscar = async (q) => { await p.locator('.toolbar.vista .search input').fill(q); };

  // ---------- Tablero de Pedidos ----------
  await p.goto(`${CRM}/orders`);
  await p.getByRole('button', { name: 'Tablero', exact: true }).click();
  await buscar(RUN);
  const tarjeta = (x) => p.locator('.board .card', { hasText: x.nombre });
  const [grande, uno, sinFotos, entregado] = PEDIDOS;
  await tarjeta(grande).locator('.ped-hijos').waitFor();
  await tarjeta(entregado).waitFor();
  await dice('productos', 'Colapsar');
  assert.equal(await tarjeta(grande).locator('.card-fotos').count(), 0, 'abierta, las fotos no se repiten');
  assert.equal(await tarjeta(entregado).locator('.ped-hijos').count(), 0, 'los entregados arrancan cerrados');
  await foto('tablero-expandido');
  for (const x of PEDIDOS) assert.ok(await tarjeta(x).evaluate((c) => c.lastElementChild.classList.contains('ped-card-prods')), `${x.cliente}: los productos, al final de la tarjeta`);

  await boton('productos', 'Colapsar').click();
  await dice('productos', 'Expandir');
  await foto('tablero-colapsado');
  assert.equal(await p.locator('.ped-hijos').count(), 0);
  assert.equal(await tarjeta(grande).locator('.card-fotos img').count(), 3);
  assert.equal(await tarjeta(grande).locator('.card-fotos .more').innerText(), '+3');
  assert.equal(await tarjeta(uno).locator('.card-fotos img').count(), 1, 'un producto, una foto');
  assert.equal(await tarjeta(uno).locator('.card-fotos .more').count(), 0);
  assert.equal(await tarjeta(sinFotos).locator('.card-fotos').count(), 0, 'sin fotos, solo «2 productos»');
  assert.ok(await tarjeta(grande).evaluate((c) => c.lastElementChild.classList.contains('ped-card-prods')));

  // Una abierta y las demás cerradas: «Colapsar», y las cierra a todas. Las fotos también expanden.
  await tarjeta(grande).locator('.card-fotos').click();
  await tarjeta(grande).locator('.ped-hijos').waitFor();
  await dice('productos', 'Colapsar');
  assert.equal(await tarjeta(grande).locator('.ped-card-toggle').getAttribute('title'), 'Colapsar los 6 productos');
  await foto('tablero-mixto');
  await boton('productos', 'Colapsar').click();
  await dice('productos', 'Expandir');
  assert.equal(await p.locator('.ped-hijos').count(), 0);
  // Cerradas de a una hasta la última: pasa a «Expandir».
  await boton('productos', 'Expandir').click();
  for (const x of [grande, uno, sinFotos]) await tarjeta(x).locator('.ped-card-toggle').click();
  await dice('productos', 'Expandir');

  // Solo un entregado a la vista: «Expandir» lo abre con un clic.
  await buscar(entregado.npdv);
  await tarjeta(grande).waitFor({ state: 'detached' });
  await dice('productos', 'Expandir');
  await boton('productos', 'Expandir').click();
  await tarjeta(entregado).locator('.ped-hijos').waitFor();
  await dice('productos', 'Colapsar');

  // ---------- Columnas vacías ----------
  await dice('vacías', 'Colapsar');
  await boton('vacías', 'Colapsar').click();
  await dice('vacías', 'Expandir');
  await p.locator('.col.collapsed').first().waitFor();
  await boton('vacías', 'Expandir').click();
  await dice('vacías', 'Colapsar');

  // ---------- Lista de Pedidos ----------
  await p.getByRole('button', { name: 'Tabla', exact: true }).click();
  await buscar(RUN);
  await p.locator('tr.ped-art').first().waitFor();
  await dice('productos', 'Colapsar');
  await boton('productos', 'Colapsar').click();
  await dice('productos', 'Expandir');
  assert.equal(await p.locator('tr.ped-art').count(), 0);
  await foto('lista-colapsada');
  await p.getByRole('button', { name: `Expandir los productos de ${uno.nombre}` }).click();
  await dice('productos', 'Colapsar');

  // ---------- Tabla de Producción ----------
  await p.goto(`${CRM}/produccion`);
  await p.getByLabel('Buscar', { exact: true }).fill(RUN);
  const arts = p.locator('table.prod-grid tbody tr', { hasText: 'Botella térmica' });
  await arts.first().waitFor();
  await dice('productos', 'Colapsar');
  await boton('productos', 'Colapsar').click();
  await dice('productos', 'Expandir');
  assert.equal(await arts.count(), 0);
  await p.getByRole('button', { name: `Expandir PDV ${grande.npdv}` }).click();
  await arts.first().waitFor();
  await dice('productos', 'Colapsar');
  await p.getByRole('button', { name: 'Colapsar todos', exact: true }).click();   // la flecha del encabezado, el mismo criterio
  await dice('productos', 'Expandir');
  await foto('produccion-colapsada');
  assert.deepEqual(errores, []);
  await p.close();
});
