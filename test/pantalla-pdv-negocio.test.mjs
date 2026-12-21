// Prueba de PANTALLA del N° de PDV de un negocio (pedido de Rodrigo del 17/12/2026): al pasar a «Pasos operativos», el campo
// busca en los pedidos del Hub y se elige uno de la lista (número, cliente, monto, fecha); si el número no está, lo avisa y
// deja guardarlo igual. Necesita `npm run dev` corriendo. Sin Chromium se saltea, salvo en CI. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const RUN = Date.now().toString(36);
const N = 7200000 + Math.floor(Math.random() * 90000);
const CAPTURAS = process.env.CAPTURAS;   // carpeta para guardar capturas (opcional)

test('N° de PDV: se elige de la lista de pedidos del Hub al pasar a «Pasos operativos»', opciones, async () => {
  const empresa = await api('POST', '/records/company', { props: { name: `Eventos Prueba ${RUN} SA` } });
  const pedido = await api('POST', '/records/order', { props: { hs_order_name: `PDV ${N} · Eventos Prueba ${RUN}`, pdv_finnegans: String(N),
    unidad_de_negocio: 'FORMAS SHOP', hs_total_price: 2300000 }, associations: [empresa.id] });
  await api('POST', '/records/order', { props: { hs_order_name: `PDV ${N + 1} · Eventos Prueba ${RUN}`, pdv_finnegans: String(N + 1),
    unidad_de_negocio: 'FORMAS SHOP', hs_total_price: 480000 }, associations: [empresa.id] });
  const negocio = await api('POST', '/records/deal', { props: { dealname: `Eventos Prueba ${RUN} - Canje`, pipeline: 'default', amount: 2300000 }, associations: [empresa.id] });

  const p = await navegador.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/deals/${negocio.id}`);
  await p.locator('.stagebar').getByRole('button', { name: 'Pasos operativos' }).click();
  const modal = p.locator('.modal');
  const campo = modal.getByRole('combobox', { name: 'N° de PDV' });
  await campo.waitFor();
  // Sin escribir: los pedidos de la empresa sin negocio.
  await modal.getByText('Pedidos recientes de la empresa, todavía sin negocio').waitFor();
  await modal.locator('.pdv-opt').filter({ hasText: String(N + 1) }).waitFor();
  if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/1-sugeridos.png` });
  // Un número que no está: lo avisa.
  await campo.fill(String(N + 50));
  await modal.getByText(`El PDV ${N + 50} no está en el Hub todavía`).waitFor();
  if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/3-no-esta.png` });
  // Escribir el principio y elegir de la lista.
  await campo.fill(String(N).slice(0, 5));
  const opcion = modal.locator('.pdv-opt').filter({ hasText: String(N) }).first();
  await opcion.waitFor();
  if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/2-buscando.png` });
  await modal.locator('.pdv-opt').filter({ hasText: new RegExp(`^${N}`) }).first().click();
  await modal.locator('.pdv-elegido').getByText(`PDV ${N}`).waitFor();
  assert.equal(await campo.inputValue(), String(N));
  if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/4-elegido.png` });
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await modal.waitFor({ state: 'detached' });
  // El negocio quedó con el número y asociado al pedido.
  const ficha = await api('GET', `/records/deal/${negocio.id}`);
  assert.equal(String((ficha.record ?? ficha).props.pdv_finnegans), String(N));
  assert.ok((ficha.associations?.order ?? []).some((o) => o.id === pedido.id), 'el pedido quedó asociado al negocio');
  assert.deepEqual(errores, []);
  await p.close();
});
