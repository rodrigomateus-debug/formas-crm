// Prueba de PANTALLA de la vista previa del pedido (Rodrigo 18/12/2026: «saldo pendiente debería ser más claro, como
// hicimos en pedidos; si pagó un anticipo, porcentaje; colores bien distintivos»). Abre la vista previa desde Pedidos con
// un pedido en cada estado de cobro y controla:
// - que el recuadro del saldo diga lo que corresponde y tenga su estado (rojo «Debe todo», ámbar «Pagó el NN %» con su
//   barra, verde «Pagado», sin dato de Finnegans, y «anulado» aunque tenga saldo: antes un anulado se veía como deuda);
// - que la barra salga solo cuando hay un anticipo, con su porcentaje;
// - que la etapa y «Evento» vayan como marcas, sin las filas repetidas («PDV», «Comprador: —», «Tipo»);
// - que nada se salga a lo ancho, en la compu y en una pantalla angosta;
// - que la ficha del pedido muestre el mismo recuadro en «Pago» y que la vista previa de un negocio siga como estaba.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const FOTOS = process.env.CAPTURAS_DIR ?? '';   // si se pasa, guarda capturas ahí

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const traer = (url, init) => fetch(url, init).catch(() => fetch(url, init));
async function api(method, path, body) {
  const res = await traer(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });

const EN_PRODUCCION = '1237498994', ANULADO = '3c85a297-e9ce-400b-b42e-9f16853d69d6';
const dia = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return [x.getFullYear(), String(x.getMonth() + 1).padStart(2, '0'), String(x.getDate()).padStart(2, '0')].join('-'); };
// Los importes los trae Finnegans (la API del Hub no los deja escribir): van directo a la base, como hace la sincronización.
async function pedido(nombre, etapa, finnegans, extra = {}) {
  const r = await api('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, hs_pipeline_stage: etapa, hs_total_price: 1000000, ...extra } });
  const sets = Object.entries(finnegans).map(([k, v]) => `'$.${k}', ${v}`).join(', ');
  if (sets) sql(`UPDATE records SET props = json_set(props, ${sets}) WHERE id = ${r.id}`);
  return r.id;
}

test('vista previa del pedido: el saldo se entiende de un vistazo en cada estado', opciones, async () => {
  const ids = {
    total: await pedido('PDV 51001 · Librería El Faro', EN_PRODUCCION, { saldo_pendiente_de_pago_mxn: 1000000, importe_cobrado: 0, importe_por_facturar: 1000000 }, { tipo_de_pedido: 'EVENTO', fecha_de_entrega: dia(0) }),
    parcial: await pedido('PDV 51002 · Cervecería Los Álamos con un nombre bien largo para que baje de renglón', EN_PRODUCCION, { saldo_pendiente_de_pago_mxn: 600000, importe_cobrado: 400000, importe_por_facturar: 600000, pedido_finnegans: "'51002'" }, { tipo_de_pedido: 'PEDIDO NORMAL', fecha_de_entrega: dia(-2) }),
    pagado: await pedido('PDV 51003 · Estudio Norte', EN_PRODUCCION, { saldo_pendiente_de_pago_mxn: 0, importe_cobrado: 1000000, importe_por_facturar: 0 }, { fecha_de_entrega: dia(9) }),
    'sin-dato': await pedido('PDV 51004 · Club Las Lomas', EN_PRODUCCION, {}),
    anulado: await pedido('PDV 51005 · Panadería La Espiga', ANULADO, { saldo_pendiente_de_pago_mxn: 1000000, importe_cobrado: 0 }),
  };
  const negocio = await api('POST', '/records/deal', { props: { dealname: `Negocio de prueba ${RUN}`, pipeline: 'default', amount: 500000 } });
  const espera = {
    total: { texto: /^Debe todo: \$\s?1 M$/, barra: null, detalle: /sin facturar/i },
    parcial: { texto: /^Pagó el 40 % · debe \$\s?600\.000$/, barra: '40', detalle: /Ya pagó \$\s?400\.000 de \$\s?1 M/ },
    pagado: { texto: /^Pagado$/, barra: null, detalle: null },
    'sin-dato': { texto: /^Sin datos de Finnegans todavía$/, barra: null, detalle: null },
    anulado: { texto: /^Pedido anulado/, barra: null, detalle: null },
  };

  for (const [ancho, alto, nombre] of [[1366, 850, 'compu'], [380, 760, 'angosta']]) {
    const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto } });
    const p = await ctx.newPage();
    await p.addInitScript(() => { try { localStorage.setItem('crm:preview-chat', '0'); } catch { /* sin memoria */ } });
    for (const [estado, id] of Object.entries(ids)) {
      // La vista previa es la misma desde Pedidos, Producción, Cronograma y Conversaciones (RecordPreview): se abre desde la tabla de Pedidos.
      await p.goto(`${CRM}/orders?q=${RUN}`);
      const fila = p.locator('tr', { hasText: `PDV 5100${Object.keys(ids).indexOf(estado) + 1}` }).first();
      await fila.waitFor();
      await fila.locator('button.peek').dispatchEvent('click');
      const caja = p.locator('.drawer .saldo-caja');
      await caja.waitFor();
      const e = espera[estado], donde = `${estado} (${nombre})`;
      assert.equal(await caja.getAttribute('data-estado'), estado, donde);
      assert.match((await caja.locator('.saldo-caja-main b').innerText()).replace(/\u00a0/g, ' '), e.texto, donde);
      const barra = caja.locator('[role=progressbar]');
      if (e.barra) assert.equal(await barra.getAttribute('aria-valuenow'), e.barra, `${donde}: porcentaje de la barra`);
      else assert.equal(await barra.count(), 0, `${donde}: sin anticipo no hay barra`);
      const det = caja.locator('.saldo-caja-det');
      if (e.detalle) assert.match((await det.innerText()).replace(/\u00a0/g, ' '), e.detalle, donde);
      else assert.equal(await det.count(), 0, `${donde}: sin segundo renglón`);
      // Un color por estado: el fondo del recuadro no se repite entre debe todo, anticipo y pagado.
      espera[estado][`fondo-${nombre}`] = await caja.evaluate((el) => getComputedStyle(el).backgroundColor);
      // Marcas bajo el título y sin filas repetidas.
      assert.equal(await p.locator('.drawer .preview-marcas .etapa').count(), 1, `${donde}: la etapa va como marca`);
      assert.equal(await p.locator('.drawer .preview-marcas .chip-evento').count(), estado === 'total' ? 1 : 0, `${donde}: «Evento» solo si lo es`);
      const rotulos = await p.locator('.drawer .preview-datos dt').allInnerTexts();
      for (const no of ['PDV', 'Etapa', 'Tipo', 'Comprador', 'Saldo pendiente']) assert.ok(!rotulos.includes(no), `${donde}: sobra la fila «${no}» (${rotulos.join(', ')})`);
      assert.ok(rotulos.includes('Total sin IVA') && rotulos.includes('Entrega pactada'), `${donde}: faltan datos (${rotulos.join(', ')})`);
      if (estado === 'total') assert.match(await p.locator('.drawer .preview-datos').innerText(), /hoy/, `${donde}: la entrega de hoy avisa`);
      if (estado === 'parcial') assert.match(await p.locator('.drawer .preview-datos').innerText(), /vencida hace 2 días/, `${donde}: la entrega vencida avisa`);
      // Nada se sale a lo ancho.
      const fuera = await p.evaluate(() => {
        const d = document.querySelector('.drawer').getBoundingClientRect();
        return [...document.querySelectorAll('.drawer .saldo-caja, .drawer .saldo-caja *, .drawer .preview-datos, .drawer .preview-datos *, .drawer .preview-marcas *')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.left < d.left - 1 || r.right > d.right + 1); }).map((el) => el.className || el.tagName);
      });
      assert.deepEqual(fuera, [], `${donde}: se sale del panel`);
      if (FOTOS) await p.locator('.drawer').screenshot({ path: `${FOTOS}/previa-${estado}-${nombre}.png` });
    }
    const fondos = ['total', 'parcial', 'pagado'].map((k) => espera[k][`fondo-${nombre}`]);
    assert.equal(new Set(fondos).size, 3, `${nombre}: cada estado con su color (${fondos.join(' / ')})`);

    // La ficha del pedido: el mismo recuadro dentro de «Pago».
    await p.goto(`${CRM}/orders/${ids.parcial}`);
    const enFicha = p.locator('.pago-fin .saldo-caja');
    await enFicha.waitFor();
    assert.equal(await enFicha.getAttribute('data-estado'), 'parcial', `ficha (${nombre})`);
    assert.equal(await enFicha.locator('[role=progressbar]').getAttribute('aria-valuenow'), '40', `ficha (${nombre})`);

    // La vista previa de un negocio no cambió: su resumen de siempre, sin recuadro de saldo.
    await p.goto(`${CRM}/deals?q=${RUN}&mode=table`);
    const filaNegocio = p.locator('tr', { hasText: `Negocio de prueba ${RUN}` }).first();
    if (await filaNegocio.count().then((n) => n || filaNegocio.waitFor({ timeout: 5000 }).then(() => 1, () => 0))) {
      await filaNegocio.locator('button.peek').dispatchEvent('click');
      await p.locator('.drawer .preview-sum').waitFor();
      assert.equal(await p.locator('.drawer .saldo-caja').count(), 0, `negocio (${nombre}): sin recuadro de saldo`);
      assert.equal(await p.locator('.drawer .preview-datos').count(), 0, `negocio (${nombre}): su resumen de siempre`);
    } else assert.fail(`negocio (${nombre}): no apareció en la tabla (id ${negocio.id})`);
    await ctx.close();
  }
});

test.after(async () => { await navegador?.close(); });
