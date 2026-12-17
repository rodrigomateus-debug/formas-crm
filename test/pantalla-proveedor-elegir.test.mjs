// Prueba de PANTALLA del «Agregar» de Proveedores e impresores (pedido de Rodrigo del 17/12/2026): al escribir uno nuevo,
// si ya está en la lista lo avisa; si no, ofrece las empresas del Hub (también clientes) para elegir una y no duplicarla.
// Necesita `npm run dev` corriendo. Sin Chromium se saltea, salvo en CI. Datos ficticios.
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

test('Proveedores e impresores: agregar uno eligiendo un cliente del Hub', opciones, async (t) => {
  const cfg = await api('GET', '/produccion/config');
  t.after(() => api('PUT', '/produccion/config', { replica_clickup: cfg.replica_clickup, unidades: cfg.unidades }));
  await api('PUT', '/produccion/config', { replica_clickup: false });
  const cliente = await api('POST', '/records/company', { props: { name: `Bordados Prueba ${RUN}`, cuit: '30-70000000-1' } });

  const p = await navegador.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/proveedores`);
  const nuevo = p.getByLabel('Nombre del impresor nuevo');
  await nuevo.fill(`bordados prueba ${RUN}`);
  const panel = p.locator('.pi-sugerencias.panel');
  await panel.getByText(`Bordados Prueba ${RUN}`).waitFor();
  await panel.getByText('CUIT 30-70000000-1').waitFor();
  await p.getByRole('button', { name: 'Agregar como nueva' }).waitFor();
  await panel.getByRole('button', { name: 'Elegir' }).first().click();
  await p.locator('.pi-tabla').getByText(`Bordados Prueba ${RUN}`).waitFor();
  // Escribirlo otra vez: ya está en la lista, no ofrece empresas.
  await nuevo.fill(`Bordados Prueba ${RUN}`);
  await p.getByText(/Ya está en la lista/).waitFor();
  assert.equal(await panel.count(), 0);
  const ficha = await api('GET', `/records/company/${cliente.id}`);
  assert.equal((ficha.record ?? ficha).props.tipo_de_relacion, 'cliente;impresor');
  assert.deepEqual(errores, []);
  await p.close();
});
