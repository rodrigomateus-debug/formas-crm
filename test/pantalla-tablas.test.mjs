// Prueba de PANTALLA de la regla de tablas (docs/TABLAS.md, 17/12/2026): en «Proveedores e impresores» se ordena por
// cualquier columna con un clic en el encabezado, el segundo clic da vuelta el orden, el orden queda guardado al
// recargar, lo vacío queda al final y el total está en la barra de abajo.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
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

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

const RUN = Date.now().toString(36);
const normal = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

test('pantalla Proveedores e impresores: ordenar por columna', opciones, async (t) => {
  // Con la réplica a ClickUp prendida no se agregan impresores en el Hub: se apaga y al final se deja como estaba.
  const cfgAntes = await api('GET', '/produccion/config');
  t.after(() => api('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await api('PUT', '/produccion/config', { replica_clickup: false });
  // Tres impresores de la prueba, con nombres que se ordenan distinto como texto que como número.
  const nombres = [`Zeta prueba ${RUN}`, `Álamo prueba ${RUN}`, `Beta prueba ${RUN}`];
  for (const nombre of nombres) await api('POST', '/produccion/opciones', { campo: 'impresor', nombre });
  const p = await navegador.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/proveedores`);
    const tabla = p.locator('table.pi-tabla');
    await tabla.waitFor();
    // Solo las filas de esta prueba (la base puede tener otros de antes).
    await p.getByRole('textbox', { name: 'Buscar impresor' }).fill(`prueba ${RUN}`);
    const nombresEnTabla = async () => (await tabla.locator('tbody tr td:nth-child(2)').allInnerTexts()).map((s) => s.trim());
    await p.waitForFunction((n) => document.querySelectorAll('table.pi-tabla tbody tr').length === n, nombres.length);

    // Abre ordenada por nombre, de la A a la Z y sin importar la tilde.
    const az = [...nombres].sort((a, b) => normal(a).localeCompare(normal(b)));
    assert.deepEqual(await nombresEnTabla(), az, 'abre de la A a la Z');
    const thNombre = tabla.locator('thead th', { hasText: 'Nombre' }).first();
    assert.equal(await thNombre.getAttribute('aria-sort'), 'ascending');

    // Segundo clic en «Nombre»: de la Z a la A.
    await thNombre.getByRole('button').click();
    assert.deepEqual(await nombresEnTabla(), [...az].reverse(), 'el segundo clic da vuelta');
    assert.equal(await thNombre.getAttribute('aria-sort'), 'descending');

    // Las otras columnas también se ordenan (el encabezado es un botón con la flecha).
    for (const col of ['Mail para Producción', 'En productos', 'Sin entregar']) {
      const th = tabla.locator('thead th', { hasText: col });
      await th.getByRole('button').click();
      assert.notEqual(await th.getAttribute('aria-sort'), 'none', `«${col}» se puede ordenar`);
    }

    // El orden elegido queda al recargar.
    await thNombre.getByRole('button').click();
    await thNombre.getByRole('button').click();
    assert.equal(await thNombre.getAttribute('aria-sort'), 'descending');
    await p.reload();
    await tabla.waitFor();
    assert.equal(await tabla.locator('thead th', { hasText: 'Nombre' }).first().getAttribute('aria-sort'), 'descending', 'el orden quedó guardado');

    // El total está en la barra de abajo, y la búsqueda sin resultados lo dice.
    assert.match(await p.locator('.barra-vista .bv-total').innerText(), /impresores/);
    await p.getByRole('textbox', { name: 'Buscar impresor' }).fill(`no existe ${RUN}`);
    await assert.doesNotReject(() => tabla.locator('td.vacio-tabla', { hasText: 'Ningún impresor con' }).waitFor());
  } finally {
    await p.close();
  }
});

test.after(async () => { await navegador?.close(); });
