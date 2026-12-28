// Prueba de PANTALLA de la orden de compra del cliente (web/src/pages/OcCliente.tsx, 28/12/2026): el recuadro de la ficha del
// pedido (adjuntar, número, ver), el renglón de la vista previa y, en la conversación, la pregunta por un archivo que lo
// parece, que no se marca solo. Controla también que nada se salga a lo ancho en una pantalla chica y en el celular.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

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
after(() => navegador?.close());

async function api(method, path, body) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined || form ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

// Un PDF de una hoja con texto, para que el visor tenga qué mostrar.
function pdf(lineas) {
  const texto = `BT /F1 20 Tf 60 760 Td 30 TL ${lineas.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${texto.length} >>\nstream\n${texto}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let s = '%PDF-1.4\n';
  const desde = objs.map((o, i) => { const d = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return d; });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${desde.map((d) => `${String(d).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(s, 'latin1');
}
const OC = pdf(['ORDEN DE COMPRA 4500123', 'Libreria El Faro S.A.', '', '50  Botella acero 750 ml', '20  Termo 1 L']);

async function armar(n) {
  const emp = await api('POST', '/records/company', { props: { name: `Librería El Faro ${n}` } });
  const { id } = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Librería El Faro ${RUN}`, hs_pipeline_stage: '1237498994', hs_total_price: 1000000 }, associations: [emp.id] });
  enLaBase(`UPDATE records SET props = json_set(props, '$.saldo_pendiente_de_pago_mxn', 600000, '$.importe_cobrado', 400000, '$.importe_por_facturar', 600000) WHERE id = ${id}`);
  return id;
}
async function mandar(id, nombre, texto) {
  const fd = new FormData();
  fd.append('archivo', new File([OC], nombre, { type: 'application/pdf' }));
  const a = await api('POST', `/records/order/${id}/conversacion/adjuntos`, fd);
  await api('POST', `/records/order/${id}/conversacion`, { body: texto, adjuntos: [a.id] });
}
async function pagina(ancho, alto, { tema = 'light', chat = '1', movil = false } = {}) {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: FOTOS ? 2 : 1, ...(movil ? { isMobile: true, hasTouch: true } : {}) });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  await p.addInitScript(([t, c]) => { try { localStorage.setItem('crm-tema', t); localStorage.setItem('crm:preview-chat', c); } catch { /* sin memoria */ } }, [tema, chat]);
  return p;
}
const foto = async (p, nombre) => { if (FOTOS) { await p.waitForTimeout(500); await p.screenshot({ path: `${FOTOS}/${nombre}.png` }); } };
const entra = async (loc, donde) => assert.ok(await loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${donde}: nada se sale a lo ancho`);
async function previa(p, n) {
  await p.goto(`${CRM}/orders?q=${RUN}`);
  const fila = p.locator('tr', { hasText: `PDV ${n}` }).first();
  await fila.waitFor();
  await fila.locator('button.peek').dispatchEvent('click');
  await p.locator('.drawer .oc-cliente-fila').waitFor();
}

test('ficha del pedido: adjuntar, número, ver y agregar otra', opciones, async () => {
  const id = await armar(52001);
  const p = await pagina(1440, 900);
  await p.goto(`${CRM}/orders/${id}`);
  const caja = p.locator('.oc-cliente');
  await caja.getByText('Todavía no hay ninguna').waitFor();
  await caja.scrollIntoViewIfNeeded();
  await foto(p, '1-ficha-vacia');
  await caja.locator('input[type=file]').setInputFiles({ name: 'OC 4500123.pdf', mimeType: 'application/pdf', buffer: OC });
  await caja.getByRole('button', { name: 'N° 4500123', exact: true }).waitFor();
  await caja.getByRole('button', { name: 'Agregar', exact: true }).waitFor();
  await foto(p, '2-ficha-cargada');
  await caja.getByRole('button', { name: /^Acciones de la orden/ }).click();
  await foto(p, '3-ficha-menu');
  await p.getByRole('menuitem', { name: 'Cambiar el número' }).click();
  await caja.getByLabel('Número de la orden de compra').fill('4500124');
  await caja.getByLabel('Número de la orden de compra').press('Enter');
  await caja.getByRole('button', { name: 'N° 4500124', exact: true }).click();
  await p.locator('.visor-pdf canvas').first().waitFor();
  assert.equal(await p.getByRole('button', { name: 'Es la orden de compra' }).count(), 0, 'desde el recuadro no se ofrece marcarla');
  await foto(p, '4-visor');
  await p.keyboard.press('Escape');
  await p.context().close();

  for (const [w, h] of [[1366, 650], [1280, 600]]) {
    const q = await pagina(w, h);
    await q.goto(`${CRM}/orders/${id}`);
    const c = q.locator('.oc-cliente');
    await c.getByRole('button', { name: 'N° 4500124', exact: true }).waitFor();
    await c.scrollIntoViewIfNeeded();
    await entra(c, `${w}×${h}`);
    await foto(q, `5-ficha-${w}`);
    await q.context().close();
  }
});

test('conversación y vista previa: pregunta, no marca sola, y al decir que sí queda en la vista previa', opciones, async () => {
  const id = await armar(52002);
  await mandar(id, 'Orden de compra 4500123.pdf', 'Nos mandaron la orden, ya podemos avanzar');
  await mandar(id, 'medidas caja.pdf', 'Y las medidas de la caja');
  const p = await pagina(1440, 900);
  await previa(p, 52002);
  const fila = p.locator('.drawer .oc-cliente-fila');
  await fila.getByRole('button', { name: 'Adjuntar' }).waitFor();
  const sug = p.locator('.oc-sugerida');
  await sug.waitFor();
  assert.equal(await sug.count(), 1, 'solo pregunta por el que lo parece');
  assert.equal(await p.getByRole('button', { name: 'medidas caja.pdf es la orden de compra del cliente' }).count(), 1, 'cualquier otro se puede marcar');
  await foto(p, '6-previa-pregunta');
  await sug.getByRole('button', { name: 'Sí' }).click();
  await fila.getByRole('button', { name: 'N° 4500123', exact: true }).waitFor();
  await p.locator('.adj-asignado', { hasText: 'Orden de compra' }).waitFor();
  assert.equal(await sug.count(), 0);
  await entra(fila, 'vista previa');
  await p.locator('.toast').waitFor({ state: 'detached' }).catch(() => undefined);
  await foto(p, '7-previa-cargada');
  await p.context().close();

  const o = await pagina(1440, 900, { tema: 'dark' });
  await previa(o, 52002);
  await o.locator('.drawer .oc-cliente-fila').getByRole('button', { name: 'N° 4500123', exact: true }).waitFor();
  await foto(o, '8-previa-oscuro');
  await o.context().close();
});

test('celular: el recuadro está en la ficha del pedido', opciones, async () => {
  const id = await armar(52003);
  await mandar(id, 'OC 88.pdf', 'Va la orden');
  const p = await pagina(390, 844, { movil: true });
  await p.goto(`${CRM}/orders/${id}`);
  const caja = p.locator('.oc-cliente');
  await caja.waitFor();
  await caja.scrollIntoViewIfNeeded();
  await entra(caja, 'celular');
  await foto(p, '9-celular');
  await p.context().close();
});
