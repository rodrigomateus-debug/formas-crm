// El menú y las listas no deben pedirle a D1 todas las vistas de todos los módulos al navegar.
// Se simulan los registros para que la prueba sea igual con una base vacía o llena.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(async () => { await browser?.close(); });
const opciones = browser ? {} : { skip: 'sin Chromium' };
const rutas = ['/api/tasks', '/api/remitos/revisar/cuantos', '/api/facturacion/bandeja/cuantos'];

test('navegar respeta los contadores, la vista elegida y las fotos que se ven', opciones, async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  const contadores = [], listas = [], fotos = [];
  p.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (rutas.includes(pathname)) contadores.push(pathname);
  });
  const contactos = Array.from({ length: 50 }, (_, i) => ({
    id: 101 + i, type: 'contact', name: `Prueba ${i}`, props: { email: `fila${i}@example.test` },
  }));
  await p.route('**/api/avatar/*', (r) => {
    fotos.push(decodeURIComponent(r.request().url()).split('/').pop());
    return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>' });
  });
  await p.route('**/api/views/*', (r) => r.fulfill({ json: [] }));
  await p.route('**/api/records/*?*', (r) => {
    const tipo = new URL(r.request().url()).pathname.split('/').pop();
    listas.push(tipo);
    const results = tipo === 'contact' ? contactos : [];
    return r.fulfill({ json: { results, total: results.length } });
  });

  try {
    await p.goto(CRM + '/contacts?view=table');
    const tabla = p.locator('.table-wrap[aria-busy="false"]');
    await tabla.locator('tbody tr').nth(49).waitFor({ state: 'attached' });
    // Superar la espera de la antigua precarga automática de las demás pestañas.
    await p.waitForTimeout(1650);
    assert.ok(fotos.includes('fila0@example.test'), 'se carga la foto visible');
    assert.ok(!fotos.includes('fila49@example.test'), 'no se adelanta a la última fila');
    await tabla.locator('tbody tr').last().scrollIntoViewIfNeeded();
    await p.waitForFunction(() => document.querySelector('tbody tr:last-child .avatar img')?.naturalWidth > 0);
    assert.ok(fotos.includes('fila49@example.test'));
    const check = tabla.locator('tbody tr').last().getByRole('checkbox');
    await check.check();
    assert.equal(await check.isChecked(), true);
    await check.uncheck();
    assert.equal(await check.isChecked(), false);
    for (const [path, titulo] of [['companies', 'Empresas'], ['deals', 'Negocios'], ['orders', 'Pedidos']]) {
      await p.locator(`nav a[href="/${path}"]`).click();
      await p.locator('h1', { hasText: titulo }).waitFor();
      await tabla.waitFor();
      await p.waitForTimeout(500);
    }
    assert.deepEqual(listas, ['contact', 'company', 'deal', 'order']);
    assert.deepEqual(contadores.sort(), [...rutas].sort());
    assert.deepEqual(errores, []);
  } finally { await p.close(); }
});

test('si D1 devuelve 429 al contador, la lista sigue disponible y el menú no reintenta en ráfaga', opciones, async () => {
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  try {
    let veces = 0;
    await p.route('**/api/tasks?*', (r) => {
      veces++;
      return r.fulfill({ status: 429, json: { reintentar: true, error: 'Base ocupada' } });
    });
    await p.goto(CRM + '/deals?view=table');
    await p.locator('.table-wrap[aria-busy="false"]').waitFor();
    await p.waitForTimeout(2000);
    assert.equal(veces, 1);
    assert.equal(await p.locator('.aviso-guardando').count(), 0);
    assert.ok(await p.locator('input[aria-label="Buscar"]').isEditable());
  } finally { await p.close(); }
});

test('Destinos corta la ubicación automática si deja de avanzar o D1 se ocupa', opciones, async () => {
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  let lotes = 0, lecturas = 0;
  try {
    await p.route('**/api/recorridos/libreta', async (r) => {
      const res = await r.fetch();
      const datos = await res.json();
      datos.resumen.sin_buscar = 5;
      lecturas++;
      await r.fulfill({ json: datos });
    });
    await p.route('**/api/recorridos/libreta/mapa', (r) => {
      lotes++;
      return lotes <= 2 ? r.fulfill({ json: { pendientes: 4 } })
        : r.fulfill({ status: 429, json: { reintentar: true, error: 'Base ocupada' } });
    });
    await p.goto(CRM + '/recorridos?tab=destinos');
    await p.locator('.ds-pag-cuenta').waitFor();
    await p.waitForTimeout(1000);
    assert.equal(lotes, 2, 'dos respuestas seguidas con los mismos pendientes');
    assert.equal(lecturas, 2, 'la actualización de la libreta no reinicia el ciclo');
    const respuesta = p.waitForResponse((res) => res.url().endsWith('/libreta/mapa') && res.status() === 429);
    await p.reload();
    await respuesta;
    await p.waitForTimeout(500);
    assert.equal(lotes, 3);
    assert.equal(await p.evaluate(() => localStorage.getItem('crm:fila-cambios')), null);
    assert.equal(await p.locator('.aviso-guardando').count(), 0);
  } finally { await p.close(); }
});

test('notificaciones y conversaciones ocupadas dejan trabajar y esperan el próximo turno', opciones, async () => {
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  try {
    await p.clock.install();
    const veces = [0, 0];
    const rutas = ['**/api/notificaciones?limite=40', '**/api/conversaciones?no_leidas=1'];
    for (const [i, ruta] of rutas.entries()) {
      await p.route(ruta, (r) => {
        veces[i]++;
        return r.fulfill({ status: 429, headers: { 'retry-after': '60' }, json: { reintentar: true, error: 'Base ocupada' } });
      });
    }
    await p.goto(CRM + '/contacts?view=table');
    await p.locator('.table-wrap[aria-busy="false"]').waitFor();
    assert.deepEqual(veces, [1, 1]);
    assert.equal(await p.locator('.aviso-guardando').count(), 0);
    await p.clock.fastForward(46_000);
    assert.equal(await p.locator('input[aria-label="Buscar"]').isEditable(), true);
    assert.deepEqual(veces, [1, 1], 'se saltea la actualización de los 45 segundos');
    const siguientes = rutas.map(ruta => p.waitForResponse(ruta));
    await p.clock.fastForward(45_000);
    await Promise.all(siguientes);
    assert.deepEqual(veces, [2, 2]);
  } finally { await p.close(); }
});

test('la lista de Contactos se recupera sola cuando se libera D1', opciones, async () => {
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  try {
    let solicitudes = 0;
    await p.route('**/api/records/contact?*', r => ++solicitudes === 1
      ? r.fulfill({ status: 429, json: { reintentar: true, error: 'Base ocupada' } })
      : r.fulfill({ json: { total: 1, results: [{ id: 1, type: 'contact', name: 'Registro de prueba', props: {} }] } }));
    await p.goto(CRM + '/contacts?view=table');
    await p.locator('.table-wrap[aria-busy="false"]').getByText('Registro de prueba').first().waitFor();
    assert.equal(solicitudes, 2);
    assert.equal(await p.locator('.aviso-guardando, .toast.err').count(), 0);
    assert.equal(await p.evaluate(() => localStorage.getItem('crm:fila-cambios')), null);
  } finally { await p.close(); }
});

test('Salud muestra dónde falló una lectura y qué consulta coincidió con el pico', opciones, async () => {
  const p = await browser.newPage({ timezoneId: 'America/Argentina/Buenos_Aires' });
  p.setDefaultTimeout(15000);
  try {
    const informe = { at: '2026-12-22T07:40:00Z', base: {}, consultas: [], minutosOcupados: 1,
      sobrecargas: { medido: true, total24: 35, motivos: [{ motivo: 'Cola saturada', n: 35 }],
        donde: [{ origen: 'pantalla', donde: 'GET /api/me', n: 35 }],
        minutos: [{ minuto: '2026-12-21T13:20', n: 30, principal: 'SELECT id FROM records WHERE id = ?', principalVeces: 20, principalMs: 19000 }] } };
    const corridas = [
      { cron: '*/10 * * * *', corridas: 10, msMax: 200, msProm: 100, pasos: [] },
      { cron: '4-59/10 * * * *', corridas: 10, postergadas: 3, msMax: 300, msProm: 200, pasos: [] },
    ];
    await p.route('**/api/salud/base', r => r.fulfill({ json: { informe, semaforo: 'amarillo', alertas: [], tablas: [], corridas } }));
    await p.goto(CRM + '/settings');
    await p.getByRole('button', { name: 'Salud del Hub' }).click();
    const solidez = p.locator('.panel').filter({ has: p.getByRole('heading', { name: 'Solidez del Hub' }) });
    await solidez.getByText('Mostrar detalle').click();
    await solidez.getByText('Cola saturada (35)').waitFor();
    await solidez.getByText('GET /api/me').waitFor();
    await solidez.getByText('ClickUp y Finnegans (cada 10 min)').waitFor();
    await solidez.getByText('Mantenimiento (cada 10 min)').waitFor();
    await solidez.getByText('Se postergó 3 veces').waitFor();
    await solidez.getByText(/Minutos con más avisos/).click();
    assert.match(await solidez.locator('details li').innerText(), /10:20.*30 avisos/);
    await solidez.getByText('SELECT id FROM records WHERE id = ?').waitFor();
  } finally { await p.close(); }
});
