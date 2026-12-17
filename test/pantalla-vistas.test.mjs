// Pruebas de PANTALLA (navegador de verdad) del «Guardar» de las vistas (pedido de Rodrigo del 17/12/2026: que los
// errores de pantalla los encuentre una prueba y no él). Las demás pruebas hablan con el servidor; esta abre el Hub
// en Chromium, como lo usa la gente.
//
// Qué cuida, en las cinco listas con vistas (Contactos, Empresas, Negocios, Pedidos y Producción):
// - Una vista guardada «vieja» (creada solo con filtros, sin columnas) abre sin cambios pendientes.
// - Sacar una columna marca la vista con cambios y habilita «Guardar».
// - Guardar, recargar: la columna sigue afuera y no quedan cambios pendientes.
// - En «Todos», sacar una columna también habilita «Guardar».
//
// Necesita `npm run build` y `npm run dev` (o wrangler dev) corriendo, como el resto. Si en la máquina no hay Chromium
// para Playwright, se saltea; en CI (variable CI) no se saltea nunca: tiene que correr.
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
async function pagina() {
  const p = await navegador.newPage({ viewport: { width: 1500, height: 900 } });
  p.setDefaultTimeout(15000);
  return p;
}
const barra = (p) => p.locator('.barra-vista');
// El botón se llama «Guardar «nombre de la vista»» (el grupo de botones también, por eso se pide un botón).
const botonGuardar = (p) => barra(p).locator('.bv-grupo button').last();
async function esperarLista(p) {
  // La lista se sigue actualizando sola (no llega a «networkidle»): se espera la barra de abajo y un momento a que
  // se aplique la vista.
  await barra(p).waitFor();
  await p.waitForTimeout(1500);
}
async function sinCambios(p, donde) {
  assert.equal(await botonGuardar(p).isEnabled(), false, `${donde}: «Guardar» no tendría que estar habilitado`);
}
async function conCambios(p, donde) {
  await assert.doesNotReject(() => botonGuardar(p).waitFor({ state: 'visible' }));
  assert.equal(await botonGuardar(p).isEnabled(), true, `${donde}: «Guardar» tendría que estar habilitado`);
}
const encabezados = async (p) => (await p.locator('table thead th').allInnerTexts()).map((s) => s.trim().toLowerCase()).filter(Boolean);

// Contactos, Empresas, Negocios y Pedidos: el modal «Editar columnas» (ObjectIndex.tsx).
async function sacarColumnaObjeto(p) {
  await p.getByRole('button', { name: 'Columnas', exact: true }).click();
  const modal = p.locator('.modal');
  await modal.waitFor();
  const primera = (await modal.locator('.grid-2 > .stack').nth(1).locator('.row span.grow').first().innerText()).trim();
  await modal.getByRole('button', { name: 'Quitar la columna' }).first().click();
  await modal.getByRole('button', { name: 'Aplicar' }).click();
  await modal.waitFor({ state: 'detached' });
  return primera.toLowerCase();
}

const LISTAS = [
  { tipo: 'contact', ruta: '/contacts', nombre: 'Contactos' },
  { tipo: 'company', ruta: '/companies', nombre: 'Empresas' },
  { tipo: 'deal', ruta: '/deals', nombre: 'Negocios' },
  { tipo: 'order', ruta: '/orders', nombre: 'Pedidos' },
];

for (const l of LISTAS) {
  test(`pantalla ${l.nombre}: sacar una columna en una vista vieja se puede guardar`, opciones, async () => {
    // Como «Proveedores» de Empresas: guardada solo con filtros, sin columnas ni orden.
    const v = await api('POST', `/views/${l.tipo}`, { name: `Vieja ${RUN}`, shared: false, team_id: null, config: { groups: [], mode: 'table' } });
    const p = await pagina();
    try {
      await p.goto(`${CRM}${l.ruta}?v=${v.id}&view=table`);
      await esperarLista(p);
      await sinCambios(p, `${l.nombre}, vista vieja recién abierta`);
      const sacada = await sacarColumnaObjeto(p);
      assert.ok(!(await encabezados(p)).includes(sacada), `«${sacada}» ya no se ve`);
      await conCambios(p, `${l.nombre}, después de sacar «${sacada}»`);
      await botonGuardar(p).click();
      await barra(p).locator('.bv-grupo button.bv-ok').waitFor();
      await p.reload();
      await esperarLista(p);
      await sinCambios(p, `${l.nombre}, recargada después de guardar`);
      assert.ok(!(await encabezados(p)).includes(sacada), `«${sacada}» sigue afuera después de recargar`);
      const guardada = (await api('GET', `/views/${l.tipo}`)).find((x) => x.id === v.id);
      assert.ok(Array.isArray(guardada.config.columns), 'la vista guardó sus columnas');
    } finally {
      await p.close();
      await api('DELETE', `/views/${l.tipo}/${v.id}`).catch(() => {});
    }
  });

  test(`pantalla ${l.nombre}: en «Todos», sacar una columna habilita «Guardar»`, opciones, async () => {
    const p = await pagina();
    try {
      await p.goto(`${CRM}${l.ruta}?v=all&view=table`);
      await esperarLista(p);
      await sinCambios(p, `${l.nombre}, Todos recién abierto`);
      await sacarColumnaObjeto(p);
      await conCambios(p, `${l.nombre}, Todos sin una columna`);
    } finally { await p.close(); }
  });
}

// Producción: «Columnas» es un desplegable con casillas (vistaControles.tsx) y la vista guarda las ocultas.
async function sacarColumnaProduccion(p, etiqueta) {
  await p.getByRole('button', { name: /^Columnas/ }).click();
  await p.locator('.popover label', { hasText: etiqueta }).click();
  await p.keyboard.press('Escape');
}

test('pantalla Producción: sacar una columna en una vista vieja se puede guardar', opciones, async () => {
  const v = await api('POST', '/views/produccion', { name: `Vieja ${RUN}`, shared: false, team_id: null, config: { q: '', unidades: [], persona: '', cerrados: false, modo: 'lista' } });
  const p = await pagina();
  try {
    await p.goto(`${CRM}/produccion?v=${v.id}`);
    await esperarLista(p);
    await sinCambios(p, 'Producción, vista vieja recién abierta');
    await sacarColumnaProduccion(p, 'Cantidad');
    await conCambios(p, 'Producción, después de sacar «Cantidad»');
    await botonGuardar(p).click();
    await barra(p).locator('.bv-grupo button.bv-ok').waitFor();
    await p.reload();
    await esperarLista(p);
    await sinCambios(p, 'Producción, recargada después de guardar');
    const guardada = (await api('GET', '/views/produccion')).find((x) => x.id === v.id);
    assert.deepEqual(guardada.config.ocultas, ['cantidad']);
  } finally {
    await p.close();
    await api('DELETE', `/views/produccion/${v.id}`).catch(() => {});
  }
});

test('pantalla Producción: en «Todos», sacar una columna habilita «Guardar»', opciones, async () => {
  const p = await pagina();
  try {
    await p.goto(`${CRM}/produccion?v=all`);
    await esperarLista(p);
    await sinCambios(p, 'Producción, Todos recién abierto');
    await sacarColumnaProduccion(p, 'Cantidad');
    await conCambios(p, 'Producción, Todos sin «Cantidad»');
  } finally { await p.close(); }
});

test.after(async () => { await navegador?.close(); });
