// Prueba de PANTALLA: guardar aunque la base esté ocupada (pedido de Rodrigo del 17/12/2026: «que guarde algo y me dice
// que la base está ocupada… debería quedar en un queue y hacerse»). Se hace como que la base contesta ocupada (429 con
// `reintentar`, como sobrecarga.ts) al guardar una vista, y se controla:
// - que no sale ningún error, sino «Guardando…» chico, y que el cambio entra solo cuando la base se libera;
// - que si se recarga el Hub con el cambio todavía en la fila, se manda solo al volver a abrir y se avisa.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const OCUPADA = { status: 429, contentType: 'application/json', headers: { 'retry-after': '60' },
  body: JSON.stringify({ error: 'La base del CRM está con mucha carga. Probá de nuevo en un minuto.', reintentar: true }) };

const barra = (p) => p.locator('.barra-vista');
const botonGuardar = (p) => barra(p).locator('.bv-grupo button').last();
async function abrirYSacarColumna(p, vista) {
  await p.goto(`${CRM}/contacts?v=${vista}&view=table`);
  await barra(p).waitFor();
  await p.waitForTimeout(1500);
  await p.getByRole('button', { name: 'Columnas', exact: true }).click();
  const modal = p.locator('.modal');
  await modal.waitFor();
  await modal.getByRole('button', { name: 'Quitar la columna' }).first().click();
  await modal.getByRole('button', { name: 'Aplicar' }).click();
  await modal.waitFor({ state: 'detached' });
}
const guardada = async (id) => (await api('GET', '/views/contact')).find((x) => x.id === id);

test('pantalla: con la base ocupada, guardar muestra «Guardando…» y entra solo', opciones, async () => {
  const v = await api('POST', '/views/contact', { name: `Fila ${RUN}`, shared: false, team_id: null, config: { groups: [], mode: 'table' } });
  const p = await navegador.newPage({ viewport: { width: 1500, height: 900 } });
  p.setDefaultTimeout(15000);
  try {
    await abrirYSacarColumna(p, v.id);
    // Las dos primeras veces, ocupada; después pasa.
    let veces = 0;
    await p.route(`**/api/views/contact/${v.id}`, (r) => (r.request().method() !== 'GET' && veces++ < 2 ? r.fulfill(OCUPADA) : r.continue()));
    await botonGuardar(p).click();
    await p.locator('.aviso-guardando', { hasText: 'Guardando' }).waitFor();
    assert.equal(await p.locator('.toast.err').count(), 0, 'no tiene que salir un error');
    const fila = await p.evaluate(() => JSON.parse(localStorage.getItem('crm:fila-cambios') ?? '[]'));
    assert.equal(fila.length, 1, 'el cambio quedó en la fila del navegador');
    await barra(p).locator('.bv-grupo button.bv-ok').waitFor();
    await p.locator('.aviso-guardando').waitFor({ state: 'detached' });
    assert.ok(veces >= 3, `se reintentó solo (${veces} intentos)`);
    assert.ok(Array.isArray((await guardada(v.id)).config.columns), 'la vista se guardó');
    assert.equal(await p.evaluate(() => localStorage.getItem('crm:fila-cambios')), null, 'la fila quedó vacía');
  } finally {
    await p.close();
    await api('DELETE', `/views/contact/${v.id}`).catch(() => {});
  }
});

test('pantalla: lo que quedó en la fila se guarda al volver a abrir el Hub', opciones, async () => {
  const v = await api('POST', '/views/contact', { name: `Fila recarga ${RUN}`, shared: false, team_id: null, config: { groups: [], mode: 'table' } });
  const p = await navegador.newPage({ viewport: { width: 1500, height: 900 } });
  p.setDefaultTimeout(15000);
  try {
    await abrirYSacarColumna(p, v.id);
    await p.route(`**/api/views/contact/${v.id}`, (r) => (r.request().method() !== 'GET' ? r.fulfill(OCUPADA) : r.continue()));
    await botonGuardar(p).click();
    await p.locator('.aviso-guardando', { hasText: 'Guardando' }).waitFor();
    assert.equal((await guardada(v.id)).config.columns, undefined, 'todavía no entró');
    // Se cierra (recarga) con la base todavía ocupada; al volver, ya libre, la fila se manda sola.
    await p.unroute(`**/api/views/contact/${v.id}`);
    await p.reload();
    await p.locator('.toast', { hasText: 'quedado pendiente' }).waitFor();
    assert.ok(Array.isArray((await guardada(v.id)).config.columns), 'la vista se guardó al volver a abrir');
    assert.equal(await p.evaluate(() => localStorage.getItem('crm:fila-cambios')), null, 'la fila quedó vacía');
  } finally {
    await p.close();
    await api('DELETE', `/views/contact/${v.id}`).catch(() => {});
  }
});

test.after(async () => { await navegador?.close(); });
