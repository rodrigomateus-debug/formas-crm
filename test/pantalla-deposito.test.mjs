// Prueba de PANTALLA (navegador de verdad) de la tarjeta de Depósito (Rodrigo 17/12/2026: «está todo descuajeringado»).
// Al cargar los bultos de un producto, el editor se salía de su columna: el «+» pisaba «Contá primero» en la compu y en el
// celular la tarjeta entera quedaba más ancha que la pantalla. Esta prueba abre la tarjeta como la mesa, en el celular y
// en la compu, con los bultos abiertos y en las variantes (por llegar, a entregar, controlado y con problema), y controla:
// - que nada se salga a lo ancho (sin barra horizontal en la tarjeta abierta);
// - que el editor de bultos no se monte sobre los botones del control;
// - que los botones del contador queden dentro de la tarjeta del producto.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const DIA = '2026-11-25';   // un miércoles fijo: la pantalla pide ese día (ver page.route abajo)

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

// Las inserciones con wrangler tardan unos segundos: la conexión que quedó abierta puede venir cerrada; se reintenta una vez.
const traer = (url, init) => fetch(url, init).catch(() => fetch(url, init));
async function api(method, path, body, headers = {}) {
  const res = await traer(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sql = (command) => enLaBase(command);

// Un PDV con sus productos; `entra`: llega del proveedor ese día; si no, se entrega ese día.
async function pdv(cliente, npdv, productos, entra, unidad) {
  const pedido = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${cliente}` } });
  const P = `pd${RUN}${npdv}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, unidad, estado) VALUES ('${P}', ${pedido.id}, '${P}', 1, 'PDV', '${npdv}', '${cliente}', '${unidad}', 'en produccion')`);
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, ingreso_proveedor, entrega_real) VALUES ` +
    productos.map(([nombre, cant], i) => `('${P}${i}', ${pedido.id}, '${P}', 0, '${nombre}', ${cant}, '${entra ? 'pedido al proveedor' : 'listo para entregar'}', ${entra ? `'${DIA}'` : 'NULL'}, ${entra ? 'NULL' : `'${DIA}'`})`).join(', '));
  return pedido.id;
}
// Un boceto del pedido (atado a un producto por su nombre, o general), directo en la base: el archivo lo sirve la prueba.
const boceto = (pedido, producto, mime = 'image/png') => JSON.parse(enLaBase(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, nombre, mime, drive_id)
   VALUES (${pedido}, ${producto ? `'${producto}'` : 'NULL'}, ${producto ? `'${producto}'` : 'NULL'}, 'tecnico', 'aprobado', 'boceto-${RUN}', '${mime}', 'falso-${RUN}') RETURNING id`).toString())[0].results[0].id;
// Un PDF de dos hojas, armado a mano (con sus posiciones bien contadas), para el visor.
function pdfDeDosHojas() {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>'];
  let pdf = '%PDF-1.4\n';
  const pos = objs.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}
const PDF = pdfDeDosHojas();
// Un PNG de 1×1 para las miniaturas.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function revisar(p, donde) {
  // Nada más ancho que la tarjeta abierta.
  const ancho = await p.locator('.dep-detalle').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  assert.ok(ancho.sw <= ancho.cw + 1, `${donde}: la tarjeta se sale a lo ancho (${ancho.sw} > ${ancho.cw})`);
  // Cada contador, dentro de su producto; el editor de bultos, sin pisar los botones del control.
  const choques = await p.evaluate(() => {
    const dentro = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1;
    const pisa = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const malos = [];
    for (const li of document.querySelectorAll('.dep-producto')) {
      const caja = li.getBoundingClientRect();
      for (const b of li.querySelectorAll('.dep-contador button, .dep-contador input, .dep-renglon-sacar, .dep-grande, .dep-b, .dep-boceto')) {
        if (!dentro(b.getBoundingClientRect(), caja)) malos.push(`afuera: ${b.textContent || b.getAttribute('aria-label')}`);
      }
      const ed = li.querySelector('.dep-bultos-prod-ed');
      if (ed) for (const b of li.querySelectorAll('.dep-producto-ctl button')) {
        if (pisa(ed.getBoundingClientRect(), b.getBoundingClientRect())) malos.push(`pisado: ${b.textContent}`);
      }
    }
    return malos;
  });
  assert.deepEqual(choques, [], `${donde}: ${choques.join(', ')}`);
}

test('Depósito: la tarjeta abierta no se monta ni se sale, en el celular y en la compu', opciones, async (t) => {
  t.after(() => navegador?.close());
  const dep = await api('POST', '/users', { name: `Mesa pantalla ${RUN}`, role: 'member', perfiles: ['deposito'] });
  const D = { 'x-dev-user': dep.email };
  const n = (k) => String(8000000 + ((Date.now() + k) % 999999));
  const [uno, varios, sale] = [n(1), n(2), n(3)];
  const pUno = await pdv(`Uno ${RUN}`, uno, [['Set de asado de madera', 400]], true, 'NO ESTRÉS');
  const pVarios = await pdv(`Varios ${RUN}`, varios, [['Gorra bordada', 100], ['Botella térmica', 60], ['Mochila', 40], ['Cuaderno A5', 80]], true, 'FORMAS SHOP');
  const pSale = await pdv(`Sale ${RUN}`, sale, [['Taza blanca', 120], [`Lapicera ${RUN}`, 300]], false, 'CORPORATE');
  sql(`INSERT INTO deposito_entran (producto, caja, tarea, por_caja, at) VALUES ('lapicera ${RUN}', '40x30', 'otra${RUN}', 100, '2026-12-01'), ('lapicera ${RUN}', '40x30', 'otrb${RUN}', 100, '2026-12-01')`);
  // Bocetos (17/12/2026): uno en el producto, uno en un producto de la grilla y uno general (PDF).
  boceto(pUno, 'Set de asado de madera');
  boceto(pVarios, 'Mochila');
  const pdfGeneral = boceto(pSale, null, 'application/pdf');
  // Quién lo tiene en Producción (18/12/2026): una persona de ClickUp con foto, para ver «Comercial» y «Producción» con fotito.
  const CU = 700000000 + (Date.now() % 100000000);
  sql(`INSERT OR REPLACE INTO clickup_personas (clickup_id, nombre, foto) VALUES (${CU}, 'Prod Pantalla ${RUN}', '${CRM}/foto-prueba-${RUN}.png')`);
  sql(`UPDATE produccion SET asignados = '[${CU}]' WHERE es_pdv = 1 AND record_id = ${pSale}`);
  // Variantes ya controladas: en lo que sale, uno OK; en lo que entra, uno con menos de los esperados (queda con problema).
  const dia = await api('GET', `/deposito/dia?fecha=${DIA}`, undefined, D);
  const tSale = dia.tarjetas.find((x) => x.pdv === sale), tVarios = dia.tarjetas.find((x) => x.pdv === varios);
  assert.ok(tSale && tVarios, 'las tarjetas de prueba están en el día');
  await api('POST', '/deposito/control', { tarjeta: tSale.clave, producto: tSale.productos[0].id, estado: 'ok' }, D);
  await api('POST', '/deposito/control', { tarjeta: tVarios.clave, producto: tVarios.productos[0].id, estado: 'ok', recibido: 90 }, D);

  for (const [nombre, viewport] of [['celular', { width: 390, height: 844 }], ['compu', { width: 1440, height: 900 }], ['compu ancha', { width: 1800, height: 1000 }]]) {
    const ctx = await navegador.newContext({ viewport, extraHTTPHeaders: D, hasTouch: nombre === 'celular' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    await p.route('**/api/deposito/dia', (r) => r.continue({ url: `${CRM}/api/deposito/dia?fecha=${DIA}` }));
    await p.route('**/api/deposito/bocetos/*', (r) => (r.request().url().endsWith(`/${pdfGeneral}`)
      ? r.fulfill({ status: 200, contentType: 'application/pdf', body: PDF }) : r.fulfill({ status: 200, contentType: 'image/png', body: PNG })));
    await p.route(`**/foto-prueba-${RUN}.png`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await p.goto(`${CRM}/`);
    for (const [cliente, sentido, abrirBultos] of [[`Uno ${RUN}`, 'Entra', true], [`Varios ${RUN}`, 'Entra', true], [`Sale ${RUN}`, 'Sale', true]]) {
      await p.locator('.dep-sentido', { hasText: new RegExp(sentido, 'i') }).click();
      if (cliente.startsWith('Varios')) {
        // La fila (Rodrigo 18/12/2026): primero el N° de PDV, bien grande; después el cliente, y cuántos ítems y unidades.
        const fila = p.locator('.dep-fila', { hasText: cliente }).first();
        assert.equal((await fila.locator('.dep-fila-pdv-n').innerText()).trim(), varios, `${nombre}: el N° de PDV`);
        assert.match(await fila.locator('.dep-fila-cant').innerText(), /^4 ítems · 280 productos$/, `${nombre}: ítems y total`);
        const orden = await fila.evaluate((f) => ['.dep-fila-pdv', '.dep-fila-titulo', '.dep-fila-cant'].map((c) => f.querySelector(c).getBoundingClientRect().top));
        assert.ok(orden[0] < orden[1] && orden[1] < orden[2], `${nombre}: PDV, cliente y cantidades en ese orden (${orden})`);
        const tam = await fila.evaluate((f) => [f.querySelector('.dep-fila-pdv-n'), f.querySelector('.dep-fila-titulo')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
        assert.ok(tam[0] > tam[1], `${nombre}: el PDV más grande que el cliente`);
      }
      await p.locator('.dep-fila', { hasText: cliente }).first().click();
      await p.locator('.dep-producto').first().waitFor();
      const donde = `${nombre}, ${cliente}`;
      // La unidad de negocio, con su logo (22/12/2026) y sin el nombre escrito: el del tema claro, cargado.
      const [clave, nombreUnidad] = cliente.startsWith('Uno') ? ['noestres', 'NoEstres'] : cliente.startsWith('Varios') ? ['shop', 'Formas Shop'] : ['corporate', 'Corporate'];
      const unidad = p.locator('.dep-det-datos').getByRole('img', { name: nombreUnidad, exact: true });
      assert.equal(await unidad.count(), 1, `${donde}: el logo de ${nombreUnidad}`);
      assert.equal((await unidad.innerText()).trim(), '', `${donde}: la unidad, solo con el logo`);
      const logo = unidad.locator('img:visible');
      assert.equal(await logo.getAttribute('src'), `/unidades/${clave}-claro.png`, `${donde}: el logo de su unidad`);
      assert.ok(await logo.evaluate((i) => i.decode().then(() => i.naturalWidth > 0, () => false)), `${donde}: el logo carga`);
      // Los bocetos: en su producto, o arriba como «Bocetos del PDV».
      if (cliente.startsWith('Sale')) {
        assert.equal(await p.locator('.dep-bocetos-gral .dep-boceto').count(), 1, `${donde}: el boceto general`);
        // Comercial y Producción, cada uno con su foto (o sus iniciales): la de Producción es una imagen.
        const personas = p.locator('.dep-det-datos .dep-persona');
        assert.equal(await personas.count(), 2, `${donde}: Comercial y Producción`);
        assert.equal(await personas.nth(1).locator('.avatar img').count(), 1, `${donde}: la foto de quien lo tiene en Producción`);
        assert.equal(await personas.nth(0).locator('.avatar').count(), 1, `${donde}: la fotito de la comercial`);
        // Al tocarlo, el visor con el PDF entero (las dos hojas), sin «aprobado» a la vista; se cierra con la X.
        await p.locator('.dep-bocetos-gral .dep-boceto').click();
        await p.locator('.dep-visor .boceto-paginas canvas').nth(1).waitFor();
        assert.equal(await p.locator('.dep-visor .boceto-paginas canvas').count(), 2, `${donde}: las dos hojas del PDF`);
        assert.doesNotMatch(await p.locator('.dep-det').innerText(), /aprobad/i, `${donde}: no dice si está aprobado`);
        await p.locator('.dep-visor').getByRole('button', { name: 'Cerrar' }).click();
        assert.equal(await p.locator('.dep-visor').count(), 0, `${donde}: el visor se cierra`);
      } else assert.equal(await p.locator('.dep-producto .dep-boceto').count(), 1, `${donde}: el boceto en su producto`);
      await revisar(p, donde);
      if (abrirBultos) {
        // El último producto (el primero puede estar controlado): poner los bultos no corre nada; después, otra medida.
        const ultimo = p.locator('.dep-producto').last(), alto = () => ultimo.evaluate((e) => e.getBoundingClientRect().height);
        // Lo que dejó la pantalla anterior, afuera.
        while (await ultimo.getByRole('button', { name: /^Sacar esta medida/ }).count()) await ultimo.getByRole('button', { name: /^Sacar esta medida/ }).last().click();
        await ultimo.getByRole('button', { name: 'Entran', exact: true }).click(); await ultimo.getByLabel(/^Entran por bulto/).fill('1'); await ultimo.getByLabel(/^Entran por bulto/).fill('');
        const antes = await alto(), lleva = Number((await ultimo.locator('.dep-producto-cant').innerText()).replace(/\D/g, ''));
        if (cliente.startsWith('Sale')) {
          // Lo que entró otras veces se sugiere (no se carga solo), y usarlo tampoco corre nada.
          assert.match(await ultimo.locator('.dep-renglon-pie').innerText(), /Otras veces entraron 100/, `${donde}: dice cuántos entraron`);
          await ultimo.getByRole('button', { name: 'Usar 100' }).click();
          assert.match(await ultimo.locator('.dep-renglon-pie').innerText(), /3 bultos de 100/, `${donde}: con la sugerencia, los bultos se calculan`);
          assert.equal(await alto(), antes, `${donde}: al usar la sugerencia no se corre nada`);
        }
        await ultimo.getByLabel(/^Entran por bulto/).fill(String(lleva - 1));
        assert.match(await ultimo.locator('.dep-renglon-pie').innerText(), /1 bulto de [\d.]+ y 1 de 1/, `${donde}: dice cómo quedan`);
        assert.equal(await alto(), antes, `${donde}: al cargar los bultos no se corre nada`);
        assert.equal(await ultimo.getByLabel(/^Cuántos bultos/).count(), 0, `${donde}: un solo dato para escribir`);
        // Dos medidas: en la primera se dicen los dos datos, y el resto va en la otra.
        await ultimo.getByRole('button', { name: /otra medida/i }).click();
        await ultimo.getByLabel(/^Cuántos bultos/).fill('1');
        assert.match(await ultimo.locator('.dep-renglon-pie').innerText(), /Faltan 1:/, `${donde}: avisa lo que falta`);
        await ultimo.getByRole('button', { name: 'Otra', exact: true }).last().click();
        await ultimo.getByLabel(/^Qué medida/).fill('30x50');
        await ultimo.getByLabel(/^Entran por bulto/).last().fill('10');
        assert.match(await ultimo.locator('.dep-renglon-pie').innerText(), /1 bulto de [\d.]+ y 1 de 1/, `${donde}: la otra medida lleva lo que falta`);
        await revisar(p, `${donde}, con dos medidas`);
      }
      if (nombre === 'celular') await p.locator('.dep-volver').click();
    }
    await ctx.close();
  }
});
