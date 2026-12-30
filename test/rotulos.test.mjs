// Los rótulos de las cajas de una entrega (pedido de Rodrigo del 23/12/2026; docs/ROTULOS.md): cuántos salen, qué dice cada
// uno, qué falta, quién los ve y que en la pantalla entren enteros en el papel. Datos inventados (el repositorio es público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { enLaBase } from './enLaBase.mjs';
import { build } from 'esbuild';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const DIA = '2026-11-18';
const { outputFiles } = await build({ stdin: { contents: "export * from './web/src/rotulo'; export * from './web/src/porBulto'; export * from './web/src/rotuloMarca';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm' });
const R = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);

const llamar = async (method, path, body, headers = {}) => {
  const init = { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) };
  const res = await fetch(`${CRM}/api${path}`, init).catch(() => fetch(`${CRM}/api${path}`, init));
  const t = await res.text();
  let data = t; try { data = JSON.parse(t); } catch { /* es una hoja */ }
  return { status: res.status, data };
};
const api = async (...a) => { const r = await llamar(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const sql = (command) => enLaBase(command);

test('rótulos: qué dice cada caja', () => {
  const ps = [{ id: 'a', nombre: 'Taza', cantidad: 120 }, { id: 'b', nombre: 'Gorra', cantidad: 50 }];
  const linea = (b) => b.items.map((i) => [i.cantidad, i.nombre, i.nota]);
  // Cada producto en sus cajas: la caja no dice 120 si las 120 están repartidas en 2.
  const x = R.armarBultos(ps, [{ cantidad: 2, productos: ['a'] }, { cantidad: 1, productos: ['b'] }], 3);
  assert.deepEqual(x.map((b) => [b.n, b.de, b.propio, linea(b)]), [
    [1, 3, true, [[60, 'Taza', '120 en 2 bultos']]], [2, 3, true, [[60, 'Taza', '120 en 2 bultos']]], [3, 3, true, [[50, 'Gorra', undefined]]]]);
  // Combinados: cuentan solo los puestos a mano, y dicen el contenido de toda la entrega.
  const y = R.armarBultos(ps, [{ cantidad: 2, productos: ['a'] }, { cantidad: 4, productos: [] }], 4);
  assert.equal(y.length, 4);
  assert.ok(y.every((b) => !b.propio && b.items.length === 2));
  // Otra cantidad que la anotada: no se sabe qué va en cada una.
  assert.ok(R.armarBultos(ps, [{ cantidad: 2, productos: ['a'] }], 5).every((b) => b.de === 5 && !b.propio));
  assert.equal(R.armarBultos(ps, [], 0).length, 0);
  assert.deepEqual(R.partirDireccion('Av. Inventada 1234, B1638 Vicente López, Provincia de Buenos Aires, Argentina', 'Piso 3'),
    { calle: 'Av. Inventada 1234, Piso 3', localidad: 'B1638 Vicente López, Provincia de Buenos Aires' });
  const d = { destinatario: 'X', contacto: '', calle: 'Y 1', localidad: '', expreso: '', pdv: '1', unidad: '', fragil: false };
  assert.equal(R.faltaRotulo(d, 1), '');
  assert.match(R.faltaRotulo({ ...d, calle: ' ' }, 1), /dirección/);
  assert.match(R.faltaRotulo(d, 0), /cuántos bultos/);
  assert.match(R.faltaRotulo(d, 201), /200/);
  // Lo escrito nunca entra como HTML.
  assert.ok(!R.htmlRotulos({ ...d, destinatario: '<img src=x>' }, x, '100x100').includes('<img'));
});

test('rótulos: con cuántos entran por bulto, el último lleva lo que sobra', () => {
  const p = [{ id: 'a', nombre: 'Llavero', cantidad: 5000 }], r = (cantidad, por_caja) => ({ cantidad, productos: ['a'], ...(por_caja ? { por_caja } : {}) });
  const van = (rs, q = 5000) => R.armarBultos([{ ...p[0], cantidad: q }], rs, R.totalRenglones(rs)).map((b) => b.items[0].cantidad);
  assert.equal(R.bultosPara(5000, 300), 17);
  assert.deepEqual(van([r(17, 300)]), [...Array(16).fill(300), 200]);
  assert.equal(R.textoPorBulto(van([r(17, 300)])), '16 bultos de 300 y 1 de 200');
  // En dos medidas, y con una sin decir cuántos entran: esas llevan lo que queda.
  assert.deepEqual(van([r(10, 300), r(4, 500)]), [...Array(10).fill(300), ...Array(4).fill(500)]);
  assert.deepEqual(van([r(10, 300), r(3)]), [...Array(10).fill(300), 667, 667, 666]);
  // Si no cierra (cambió la cantidad del pedido), el rótulo no inventa: dice el total.
  assert.deepEqual(van([r(2, 300)]), [null, null]); assert.deepEqual(van([r(3, 300)], 600), [null, null, null]); assert.deepEqual(van([r(1, 300)]), [null]);
  // A mano arranca de lo que ya se dijo.
  assert.deepEqual(R.repartoInicial(p, [r(17, 300)], 17).a.slice(-2), [300, 200]);
  // Corregido a mano, bulto por bulto (la carga en sí la prueba por-bulto.test.mjs).
  assert.deepEqual(van([{ ...r(3), por_bulto: [2000, 2900, 100] }]), [2000, 2900, 100]);
  assert.deepEqual(van([{ ...r(3), por_bulto: [2000, 2900, 100] }], 6000), [null, null, null]);
  assert.match(R.resumenBultos(5000, [{ cantidad: 10, por_caja: 300 }]).texto, /Faltan 2\.000/);
  assert.match(R.resumenBultos(100, [{ cantidad: 3, por_caja: 100 }]).texto, /Sobran/);
  assert.deepEqual(R.resumenBultos(20000, [{ cantidad: null, por_caja: 1 }]).mal, true);
});

test('rótulos: la cantidad se reparte entre los bultos y siempre suma el total', () => {
  const taza = [{ id: 'a', nombre: 'Taza', cantidad: 1200, total: 1200 }];
  const van = (...a) => R.armarBultos(...a).map((b) => b.items.map((i) => i.cantidad));
  assert.deepEqual(van(taza, [], 4), [[300], [300], [300], [300]]);
  assert.equal(R.armarBultos(taza, [], 4)[0].items[0].nota, '1.200 en los 4 bultos');
  // Si no da exacta, los primeros llevan uno más. Siempre suma lo mismo.
  assert.deepEqual(van([{ ...taza[0], cantidad: 1000 }], [], 3), [[334], [333], [333]]);
  for (const q of [7, 120, 999, 1201]) for (const n of [2, 3, 7]) assert.equal(van([{ ...taza[0], cantidad: q }], [], n).flat().reduce((x, y) => x + y, 0), q, `${q} en ${n}`);
  // Parte de lo que lleva el PDV: dice las dos cosas. Menos unidades que bultos, o apagado: solo el total.
  assert.equal(R.armarBultos([{ ...taza[0], cantidad: 800 }], [], 4)[0].items[0].nota, '800 en los 4 bultos, 1.200 en el PDV');
  assert.equal(R.armarBultos([{ ...taza[0], cantidad: 800 }], [], 1)[0].items[0].nota, '1.200 en el PDV');
  assert.deepEqual(van([{ ...taza[0], cantidad: 3 }], [], 5), Array(5).fill([null]));
  assert.deepEqual(van(taza, [], 2, { repartir: false }), [[null], [null]]);
  // Varios productos y sin saber dónde va cada uno: no se inventa. A mano sí, y tiene que cerrar.
  const dos = [taza[0], { id: 'b', nombre: 'Gorra', cantidad: 50 }];
  assert.equal(R.seSabeQueVa(dos, [], 2), false);
  assert.deepEqual(van(dos, [], 2), [[1200, 50], [1200, 50]]);
  assert.deepEqual(R.repartoInicial(dos, [], 2), { a: [600, 600], b: [25, 25] });
  const manual = { a: [1200, 0], b: [0, 50] };
  assert.equal(R.faltaReparto(dos, 2, manual), '');
  assert.deepEqual(R.armarBultos(dos, [], 2, { manual }).map((b) => b.items.map((i) => [i.cantidad, i.nombre, i.nota])), [[[1200, 'Taza', undefined]], [[50, 'Gorra', undefined]]]);
  assert.match(R.faltaReparto(dos, 2, { a: [1100, 0], b: [0, 50] }), /suman 1\.100 y son 1\.200/);
  assert.match(R.faltaReparto(dos, 3, { a: [1200, 0, 0], b: [0, 50, 0] }), /bulto 3 quedó vacío/);
});

test('rótulos: el QR es el de formas.shop', () => {
  // El dibujo se generó y se leyó con un lector de QR (https://formas.shop, versión 2, corrección Q). Si cambia, hay que volver a leerlo.
  assert.equal(R.QR_DIRECCION, 'https://formas.shop');
  assert.equal(createHash('sha256').update(R.QR).digest('hex'), '0a3b0badcc58ae84c6c82e946380d073837c4986e52f0f9009129e124e295e6c');
});

test('rótulos: una coma suelta en la dirección no queda colgada', () => {
  const d = { destinatario: 'Cliente Inventado', contacto: '', calle: 'Oficinas - Depósito , Calle Inventada 1170 ,', localidad: ', B1000 Localidad Inventada,, Buenos Aires', expreso: '', pdv: '1', unidad: '', fragil: false };
  const h = R.htmlRotulos(d, R.armarBultos([{ id: 'a', nombre: 'Taza', cantidad: 1 }], [], 1), '100x100');
  assert.match(h, /<p class="calle">Oficinas - Depósito, Calle Inventada 1170<\/p>/);
  assert.match(h, /<p class="localidad">B1000 Localidad Inventada, Buenos Aires<\/p>/);
});

test('rótulos: una hoja por etiqueta, del tamaño del papel', { skip: navegador ? false : motivo }, async () => {
  const p = await navegador.newPage();
  const d = { destinatario: 'Cliente Inventado', contacto: '', calle: 'Calle Inventada 1170', localidad: 'B1000 Localidad Inventada', expreso: '', pdv: '1', unidad: '', fragil: false };
  for (const m of R.MEDIDAS_ROTULO) {
    for (const [html, hojas] of [[R.htmlPrueba(m.id), 1], [R.htmlRotulos(d, R.armarBultos([{ id: 'a', nombre: 'Taza', cantidad: 1 }], [], 3), m.id), 3]]) {
      await p.setContent(html);
      const pdf = (await p.pdf({ preferCSSPageSize: true })).toString('latin1');
      const cajas = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((x) => [x[1], x[2]].map((v) => Math.round(v / 72 * 25.4)));
      assert.deepEqual(cajas, Array.from({ length: hojas }, () => [m.ancho, m.alto]), `${m.id}: ${hojas} hojas justas, sin etiquetas de más`);
    }
  }
  await p.close();
});

test('rótulos: entran enteros en el papel, a un solo color, con textos largos', { skip: navegador ? false : motivo }, async (t) => {
  t.after(() => navegador?.close());
  const p = await navegador.newPage();
  await p.goto(`${CRM}/login`);
  const largo = { destinatario: 'Cooperativa Inventada de Trabajo, Servicios Generales y Construcciones del Litoral Limitada · Depósito Central', contacto: 'Fulana de Tal Ejemplo, Recepción de mercadería · 11 5555-0000',
    calle: 'Avenida Intendente Municipal Doctor Ejemplo de la Prueba 12345, Parque Industrial Norte, nave 14, portón 3', localidad: 'S3000 Ciudad Inventada del Paraná, Provincia de Santa Fe', expreso: 'Expreso Inventado del Interior y Litoral', pdv: '99999', unidad: 'Formas Shop', fragil: true };
  const items = Array.from({ length: 14 }, (_, i) => ({ id: String(i), nombre: `Producto inventado número ${i + 1} con un nombre bastante largo`, cantidad: 1000 + i }));
  // Con el código y el nombre del cliente en cada producto y su orden de compra, también largos.
  const delCliente = items.map((x, i) => ({ ...x, codigo: `MAT-AR-000012345${i}`, en_cliente: `NOMBRE DEL CLIENTE PARA EL PRODUCTO INVENTADO ${i} TEMPORADA 27` }));
  const casos = [[largo, items], [{ ...largo, oc: '4500012345 / 4500012399 / 4500012400' }, delCliente], [{ ...largo, oc: '4500012345' }, delCliente.slice(0, 1)]];
  for (const m of R.MEDIDAS_ROTULO) for (const [datos, items] of casos) {
    await p.setContent(R.htmlRotulos(datos, R.armarBultos(items, [], 120), m.id).replaceAll('url(/', `url(${CRM}/`));
    await p.waitForFunction(() => document.documentElement.dataset.listo);
    assert.equal(await p.evaluate(() => document.documentElement.dataset.listo), 'si', `${m.id}, ${datos.oc ? 'con orden de compra' : 'sin orden'}`);
    const r = await p.evaluate(() => { const h = document.querySelectorAll('.rotulo'); return { hojas: h.length, mas: h[0].querySelector('li:last-child').textContent, fuera: h[0].scrollHeight > h[0].clientHeight + 1 || h[0].scrollWidth > h[0].clientWidth + 1,
      colores: [...new Set([...h[0].querySelectorAll('*')].map((e) => getComputedStyle(e).color))] }; });
    assert.equal(r.hojas, 120);
    if (items.length > 1) assert.match(r.mas, /^y \d+ productos más \(ver remito\)$/, `${m.id}, ${datos.oc ?? 'sin orden'}`);
    assert.equal(r.fuera, false, `${m.id}: nada se sale del papel`);
    assert.ok(r.colores.every((c) => c === 'rgb(0, 0, 0)' || c === 'rgb(255, 255, 255)'), r.colores.join());
  }
  await p.close();

  // De punta a punta: una entrega con dirección y bultos, en Depósito y en el Cronograma.
  const dep = await api('POST', '/users', { name: `Mesa rotulos ${RUN}`, role: 'member', perfiles: ['deposito'] });
  const vende = await api('POST', '/users', { email: `vende.rot.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' });
  const D = { 'x-dev-user': dep.email };
  const npdv = String(6000000 + (Date.now() % 999999)), cliente = `Cliente Inventado ${RUN}`;
  const pedido = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${cliente}` } });
  const P = `rot${RUN}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado) VALUES ('${P}', ${pedido.id}, '${P}', 1, 'PDV', '${npdv}', '${cliente}', 'FORMAS SHOP', 'en produccion');`
    + `INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES ('${P}0', ${pedido.id}, '${P}', 0, 'Taza inventada', 120, 'listo para entregar', '${DIA}'), ('${P}1', ${pedido.id}, '${P}', 0, 'Gorra inventada', 50, 'listo para entregar', '${DIA}');`
    + `INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, ingreso_proveedor) VALUES ('${P}2', ${pedido.id}, '${P}', 0, 'Otra cosa', 5, 'pedido al proveedor', '${DIA}')`);
  const dia = await api('GET', `/deposito/dia?fecha=${DIA}`, undefined, D);
  const sale = dia.tarjetas.find((x) => x.pdv === npdv && x.tipo === 'entrega'), entra = dia.tarjetas.find((x) => x.pdv === npdv && x.tipo !== 'entrega');
  const de = (clave, h = D) => llamar('GET', `/deposito/rotulos?tarjeta=${encodeURIComponent(clave)}`, undefined, h);
  const hoja = (q, h = D) => llamar('GET', `/deposito/rotulos/hoja?${new URLSearchParams({ tarjeta: sale.clave, ...q })}`, undefined, h);

  // Sin dirección ni bultos: lo dice y no imprime.
  const antes = (await de(sale.clave)).data;
  assert.equal(antes.pdv, npdv);
  assert.equal(antes.bultos, null);
  assert.match(antes.destinos[0].avisos.join(' '), /Falta la dirección/);
  assert.equal((await hoja({ bultos: '2' })).status, 400);
  assert.equal((await de(entra.clave)).status, 400, 'lo que entra no lleva rótulo');
  assert.equal((await de(sale.clave, { 'x-dev-user': vende.email })).status, 403, 'Ventas no');

  // Con la dirección del pedido, quién recibe y los bultos por producto.
  sql(`INSERT INTO entrega_direcciones (record_id, position, direccion, contacto, precisa) VALUES (${pedido.id}, 0, 'Calle Inventada 742, B1638 Vicente López, Provincia de Buenos Aires, Argentina', 'Fulana · 11 5555-0000', 1)`);
  await api('POST', '/deposito/bultos', { tarjeta: sale.clave, renglones: [{ cantidad: 2, medida: '40x30', productos: [sale.productos.find((x) => x.nombre.includes('Taza')).id] }, { cantidad: 1, medida: '40x30', productos: [sale.productos.find((x) => x.nombre.includes('Gorra')).id] }] }, D);
  const r = (await de(sale.clave)).data;
  assert.equal(r.bultos, 3);
  assert.equal(r.unidad, 'Formas Shop');
  const { destinatario, calle, localidad, contacto, avisos } = r.destinos[0];
  assert.deepEqual({ destinatario, calle, localidad, contacto, avisos }, { destinatario: cliente, calle: 'Calle Inventada 742', localidad: 'B1638 Vicente López, Provincia de Buenos Aires', contacto: 'Fulana · 11 5555-0000', avisos: [] });
  const h = await hoja({});
  assert.equal(h.status, 200);
  assert.equal(h.data.match(/<section class="rotulo">/g).length, 3);
  assert.ok(!h.data.includes('Otra cosa'));
  assert.equal((await hoja({ bultos: '5' })).data.match(/<section class="rotulo">/g).length, 5);

  // Por expreso: el rótulo es del cliente final, con el expreso arriba.
  sql(`INSERT OR REPLACE INTO entrega_expresos (clave, expreso) VALUES ('p:${P}', 'Expreso Inventado')`);
  const e = (await de(sale.clave)).data.destinos[0];
  assert.equal(e.expreso, 'Expreso Inventado');
  assert.equal(e.destinatario, cliente);
  assert.equal(e.calle, 'Calle Inventada 742');
  assert.equal(e.contacto, 'Fulana · 11 5555-0000');

  // Claude, con los mismos permisos y el enlace a la hoja.
  const token = (await api('POST', '/tokens', { name: `MCP rot ${RUN}`, source: 'mcp', user_id: dep.id })).token;
  const rpc = async (args) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deposito_rotulos', arguments: args } }) })).json()).result;
  const c = JSON.parse((await rpc({ tarjeta: sale.clave, fragil: true })).content[0].text);
  assert.equal(c.bultos, 3);
  assert.match(c.imprimir, /\/api\/deposito\/rotulos\/hoja\?tarjeta=.*fragil=1/);
  const mal = JSON.parse((await rpc({ tarjeta: sale.clave, reparto: { inventado: [1, 2, 3] } })).content[0].text);
  const hojaMal = new URL(mal.imprimir);
  assert.equal((await llamar('GET', hojaMal.pathname.replace('/api', '') + hojaMal.search, undefined, D)).status, 400, 'un reparto que no es de la entrega no imprime');

  // La pantalla: la ventana viene cargada, la vista previa entra y se imprime un rótulo por bulto.
  for (const [donde, viewport] of [['deposito', { width: 1440, height: 900 }], ['celular', { width: 390, height: 844 }], ['cronograma', { width: 1440, height: 900 }]]) {
    const ctx = await navegador.newContext({ viewport, deviceScaleFactor: process.env.CAPTURAS ? 2 : 1, extraHTTPHeaders: donde === 'cronograma' ? {} : D });
    const q = await ctx.newPage();
    q.setDefaultTimeout(15000);
    await q.addInitScript(() => { window.print = () => { window.top.impreso = document.querySelectorAll('.rotulo').length; window.top.pagina = document.querySelector('style').textContent.match(/@page \{[^}]*\}/)[0]; }; });
    if (donde === 'cronograma') {
      await q.goto(`${CRM}/cronograma?semana=2026-11-16&vista=dia&dia=${DIA}`);
      const tarjeta = q.locator('.cr-tarjeta', { hasText: npdv }).filter({ has: q.getByRole('button', { name: 'Imprimir los rótulos' }) }).first();
      await tarjeta.hover();
      await tarjeta.getByText(/Se edita en Depósito/).waitFor();
      assert.equal(await tarjeta.locator('button.cr-bultos').count(), 0);
      await tarjeta.getByRole('button', { name: 'Imprimir los rótulos' }).click();
    } else {
      await q.route('**/api/deposito/dia', (x) => x.continue({ url: `${CRM}/api/deposito/dia?fecha=${DIA}` }));
      await q.goto(`${CRM}/`);
      await q.locator('.dep-sentido', { hasText: /sale/i }).click();
      await q.locator('.dep-fila', { hasText: npdv }).first().click();
      await q.getByRole('button', { name: 'Imprimir rótulos' }).click();
    }
    const modal = q.getByRole('dialog', { name: `Rótulos del PDV ${npdv}` });
    await modal.waitFor();
    await modal.getByText(cliente, { exact: true }).first().waitFor();
    assert.equal(await modal.getByLabel('Destinatario').count(), 0, 'los datos de entrega se leen; se abren con Cambiar');
    assert.equal(await modal.getByLabel('Bultos', { exact: true }).inputValue(), '3', donde);
    const vista = modal.frameLocator('iframe');
    await vista.locator('html[data-listo="si"]').waitFor({ state: 'attached' });
    const ancho = await modal.locator('.modal-body').evaluate((x) => x.scrollWidth - x.clientWidth);
    assert.ok(ancho <= 1, `${donde}: la ventana no se sale a lo ancho (${ancho})`);
    if (process.env.CAPTURAS) await q.screenshot({ path: `${process.env.CAPTURAS}/rotulos-${donde}.png` });
    await modal.getByRole('button', { name: 'Imprimir 3 rótulos' }).click();
    await q.waitForFunction(() => window.impreso);
    assert.deepEqual(await q.evaluate(() => [window.impreso, window.pagina]), [3, '@page { size: 100mm 100mm; margin: 0; }'], donde);
    // La ayuda de la impresora, con su etiqueta de prueba.
    await modal.getByText('¿Sale achicado o cortado?').click();
    if (process.env.CAPTURAS) { await modal.getByRole('button', { name: 'Imprimir etiqueta de prueba' }).scrollIntoViewIfNeeded(); await q.screenshot({ path: `${process.env.CAPTURAS}/rotulos-${donde}-ayuda.png` }); }
    await q.evaluate(() => { window.pagina = ''; });
    await modal.getByRole('button', { name: 'Imprimir etiqueta de prueba' }).click();
    await q.waitForFunction(() => window.pagina);
    // Sin dirección no se imprime.
    await modal.getByRole('button', { name: 'Cambiar los datos de entrega' }).click();
    assert.equal(await modal.getByLabel('Destinatario').inputValue(), cliente, donde);
    await modal.getByLabel('Dirección, piso o depto').fill('');
    assert.equal(await modal.getByRole('button', { name: 'Imprimir 3 rótulos' }).isDisabled(), true, donde);
    await ctx.close();
  }
});
