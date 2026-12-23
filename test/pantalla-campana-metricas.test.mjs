// Email marketing, parte 7: los resultados arriba de la ficha de una campaña real (CampanaMetricas.tsx). Datos simulados
// (inventados) para que la prueba sea igual con cualquier base: tablero, cómo fue llegando, qué tocaron y quiénes, con
// link al contacto, orden por columna y buscador. Una campaña en borrador no muestra resultados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(async () => { await browser?.close(); });
const opciones = browser ? {} : { skip: 'sin Chromium' };

const salio = '2027-01-12T13:00:00.000Z';
const campana = (estado, modo) => ({
  id: 9001, nombre: 'Promo de verano (ejemplo)', plantilla_id: null, plantilla: null, asunto: 'Coolers y botellas con tu logo', preheader: '',
  bloques: [], segmento_id: null, tema: 'ofertas_shop', remitente_user_id: null, utm_campaign: 'promo-verano-9001', modo, estado,
  revision_por: null, revision_at: null, aprobada_por: null, aprobada_at: null, programada_para: salio, programada_por: null,
  iniciada_at: estado === 'borrador' ? null : salio, terminada_at: estado === 'borrador' ? null : '2027-01-12T13:20:00.000Z', resumen: null,
  user_id: 1, updated_by: 1, created_at: salio, updated_at: salio, archivado_at: null, segmento: 'Clientes de ejemplo', segmento_tipo: 'dinamico',
  creo: 'Ana Ejemplo', aprobo: 'Beto Ejemplo', pidio: 'Ana Ejemplo', remitente: 'Formas', eventos: [],
  envios: { pendiente: 0, enviando: 0, simulado: 0, enviado: 412, salteado: 0, cancelado: 0, error: 0, dudoso: 0, salteados: {}, entregados: 405, rebotes: 5, quejas: 0 },
  tope: 2, envio_real: true, puede: { probar: true }, aprueba_otro: false, aprueba_propia: false,
});
const horas = [[0, 38, 9], [1, 26, 6], [2, 15, 3], [3, 10, 2], [4, 8, 1], [5, 6, 1], [8, 4, 0], [20, 9, 2], [21, 12, 3], [22, 7, 1], [26, 3, 0], [44, 5, 1], [45, 3, 0]];
const metricas = {
  seguimiento: true, enviados: 412, entregados: 405, abrieron: 171, abrieron_solo_apple: 52, clickearon: 38, por_confirmar: 4, clics: 64, tasa_apertura: 42.2, ctr: 9.4, ctor: 22.2,
  rebotes: 5, quejas: 0, bajas: 2, descartados_antivirus: 23,
  links: [
    { n: 1, url: 'https://api.whatsapp.com/send?phone=5490000000000&text=Quiero+cotizar+coolers', clics: 18, personas: 14 },
    { n: 2, url: 'https://formas.shop/botellas', clics: 9, personas: 8 },
    { n: 3, url: 'https://formas.shop/sets', clics: 5, personas: 5 },
    { n: 4, url: 'https://api.whatsapp.com/send?phone=5490000000000&text=Quiero+cotizar+kits+materos', clics: 14, personas: 11 },
    { n: 5, url: 'https://api.whatsapp.com/send?phone=5490000000000&text=Quiero+pedir+un+presupuesto', clics: 18, personas: 15 },
    { n: 6, url: 'https://formas.shop/un-link-que-ya-no-esta', clics: 1, personas: 1 },
  ].map((l) => ({ ...l, clave: l.url })),
  por_hora: horas.map(([h, a, c]) => ({ hora: new Date(Date.parse(salio) + h * 3600_000).toISOString().slice(0, 13), aperturas: a, clics: c })),
  por_estado: [
    ['Activo', 214, 98, 21, 1, 111, 2, 2], ['Recuperado', 46, 22, 5, 0, 22, 1, 1], ['Nuevo', 38, 15, 4, 0, 22, 0, 0],
    ['En riesgo', 52, 19, 5, 0, 32, 1, 0], ['Perdido', 37, 12, 2, 1, 23, 1, 1], ['Sin estado', 25, 5, 1, 0, 20, 0, 0],
  ].map(([estado, enviados, apertura, clic, bajas, sin_abrir, rebotes, por_confirmar]) => ({ estado, enviados, apertura, clic, bajas, sin_abrir, rebotes, por_confirmar })),
};
const personas = [
  ['Laura Méndez', 'laura@ejemplo-bebidas.test', 'Comercial A', 4, ['https://formas.shop/botellas', metricas.links[4].url]],
  ['Julián Pereyra', 'julian@demo-seguros.test', 'Comercial B', 3, [metricas.links[3].url]],
  ['Sofía Ríos', 'sofia@prueba-logistica.test', 'Comercial A', 2, ['https://formas.shop/botellas']],
  ['Martín Gómez', 'martin@ficticia-agro.test', null, 1, [metricas.links[4].url]],
  ['Carla Acosta', 'carla@inventada-tech.test', 'Comercial C', 2, ['https://formas.shop/sets']],
].map(([name, email, comercial, clics, links], i) => ({ empresa_id: i === 3 ? null : 900 + i, empresa: i === 3 ? null : ['Bebidas Ejemplo', 'Seguros Demo', 'Logística Prueba', '', 'Tech Inventada'][i],
  estado_cliente: ['Perdido', 'Activo', 'Perdido', 'Sin estado', 'Recuperado'][i], comercial_id: null, enviado_at: salio, baja_at: null, queja_at: null, clic_dudoso_at: null, rebote: null, envio_id: 100 + i, email, contact_id: 500 + i, name, comercial, clics, links,
  abierto_at: new Date(Date.parse(salio) + (i * 37 + 5) * 60_000).toISOString(), clic_at: new Date(Date.parse(salio) + (i * 41 + 8) * 60_000).toISOString() }));

async function abrir(estado, modo, conPedidos = true) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: process.env.CAPTURA_ESTADO ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  await p.route('**/api/marketing/campanas/9001', (r) => r.fulfill({ json: campana(estado, modo) }));
  await p.route('**/api/marketing/campanas/9001/metricas', (r) => r.fulfill({ json: metricas }));
  await p.route('**/api/marketing/campanas/9001/quienes?*', (r) => {
    const u = new URL(r.request().url()).searchParams;
    return r.fulfill({ json: { quienes: u.get('que') === 'sin_abrir' ? [] : (u.get('que') === 'por_confirmar' ? personas.slice(0, 4).map((x) => ({ ...x, clic_at: null, clic_dudoso_at: new Date(Date.parse(salio) + 150_000 + x.envio_id * 1000).toISOString() })) : personas).filter((x) => !u.get('estado') || x.estado_cliente === u.get('estado')) } });
  });
  // El mail del mapa de calor: bloques de colores en lugar de fotos (datos inventados).
  const caja = (url, color, texto) => `<tr><td style="padding:0 24px 12px"><a href="${url}&utm_source=formas_hub"><img alt="${texto}" width="552" height="130" src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='552' height='130'><rect width='552' height='130' rx='6' fill='${color}'/><text x='16' y='114' font-family='sans-serif' font-size='18' font-weight='700' fill='white'>${texto}</text></svg>`)}" style="display:block;width:100%;height:130px"></a></td></tr>`;
  const mail = `<!DOCTYPE html><html><body style="margin:0;background:#fff;font-family:sans-serif"><table width="600" style="margin:0 auto">
    <tr><td style="padding:24px;text-align:center"><h1 style="margin:0;font-size:24px;color:#000085">Armá tu pedido como quieras</h1><p>Combiná productos con tu logo.</p></td></tr>
    ${caja(metricas.links[0].url, '#65a7dd', 'Coolers')}
    ${caja('https://formas.shop/botellas?x=1', '#9aa7b5', 'Botellas').replace('?x=1&', '?')}
    ${caja('https://formas.shop/sets?x=1', '#a57c52', 'Sets').replace('?x=1&', '?')}
    ${caja(metricas.links[3].url, '#5e9a63', 'Kit matero')}
    <tr><td style="padding:12px;text-align:center"><a href="${metricas.links[4].url}" style="display:inline-block;background:#000085;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:700">Pedir presupuesto</a></td></tr>
    <tr><td style="padding:16px;text-align:center;color:#888;font-size:12px">Boceto en 24 hs · Envíos a todo el país</td></tr></table></body></html>`;
  await p.route('**/api/marketing/campanas/9001/que-salio', (r) => r.fulfill({ json: {
    clickearon: 38, ventanas: { whatsapp_dias: 7, negocios_dias: 30 },
    whatsapp: { cantidad: 2, contactos: [{ contact_id: 500, name: 'Laura Méndez' }, { contact_id: 501, name: 'Julián Pereyra' }] },
    negocios: { cantidad: 2, monto: 4850000, lista: [{ id: 700, name: 'Coolers Ejemplo Bebidas', amount: 3200000, created_at: '2027-01-13T15:00:00.000Z', contacto: 'Laura Méndez' },
      { id: 701, name: 'Mates Demo Seguros', amount: 1650000, created_at: '2027-01-15T15:00:00.000Z', contacto: 'Julián Pereyra' }] },
    pedidos: conPedidos ? { cantidad: 1, monto: 2120000, lista: [{ id: 800, name: 'Pedido 99901', amount: 2120000, created_at: '2027-01-20T15:00:00.000Z', contacto: 'Laura Méndez' }] } : null,
  } }));
  await p.route('**/api/marketing/campanas/9001/mapa', (r) => r.fulfill({ json: { html: mail } }));
  await p.route('**/api/marketing/campanas/9001/vista-previa', (r) => r.fulfill({ json: { asunto: 'Ejemplo', html: '<p>Mail de ejemplo</p>', texto: '', kb: 10, max_kb: 95, errores: [], avisos: [], riesgo: 0, condiciones: [] } }));
  await p.route('**/api/marketing/segmentos', (r) => r.fulfill({ json: { segmentos: [] } }));
  await p.route('**/api/marketing/opciones', (r) => r.fulfill({ json: { temas: [{ clave: 'ofertas_shop', nombre: 'Ofertas de formas.shop' }] } }));
  await p.goto(`${CRM}/marketing/campanas/9001`);
  return { p, errores };
}

test('ficha de campaña: resultados, cómo fue llegando, qué tocaron y quiénes', opciones, async () => {
  const { p, errores } = await abrir('enviada', 'real');
  try {
    await p.getByRole('heading', { name: 'Resultados' }).waitFor();
    const tablero = p.locator('.mk-kpis');
    for (const t of ['412', '405 entregados', '171', '42,2 %', '38', 'CTR 9,4 %', '22,2 %', '5 · 0']) assert.ok((await tablero.innerText()).includes(t), t);
    assert.match(await p.locator('.panel', { hasText: 'Resultados' }).first().innerText(), /No cuentan 23/);
    await p.getByRole('heading', { name: 'Cómo fue llegando' }).waitFor();
    assert.equal(await p.locator('svg[aria-label="Aperturas y clics por hora"] path').count(), 2);
    const tocaron = p.locator('.panel', { has: p.getByRole('heading', { name: 'Qué tocaron' }) });
    assert.match(await tocaron.innerText(), /WhatsApp: «Quiero cotizar coolers»/);
    // El mapa: las 4 imágenes y el botón pintados (UTM aparte), con su número; el link que ya no está, avisado.
    await tocaron.locator('.mk-mapa-caja').nth(4).waitFor();
    assert.equal(await tocaron.locator('.mk-mapa-caja').count(), 5);
    assert.deepEqual(await tocaron.locator('.mk-mapa-tag').allInnerTexts(), ['18 · 28 %', '9 · 14 %', '5 · 8 %', '14 · 22 %', '18 · 28 %']);
    assert.match(await tocaron.innerText(), /Un link no está en el mail de ahora/);
    await tocaron.getByRole('button', { name: 'Personas' }).click();
    assert.equal(await tocaron.locator('.mk-mapa-tag').first().innerText(), '14 · 26 %');
    await tocaron.getByRole('button', { name: 'Clics' }).click();
    if (process.env.CAPTURA_MAPA) { await p.waitForTimeout(400); await tocaron.screenshot({ path: process.env.CAPTURA_MAPA }); }

    const quienes = p.locator('.panel', { has: p.getByRole('heading', { name: 'Quiénes' }) });
    await quienes.locator('tbody tr').nth(4).waitFor();
    assert.equal(await quienes.getByRole('link', { name: 'Laura Méndez' }).getAttribute('href'), '/contacts/500');
    assert.match(await quienes.locator('tbody tr').filter({ hasText: 'Martín Gómez' }).innerText(), /Sin comercial/);
    // Por estado del cliente: tocar un número abre la lista de esa gente; también los de arriba.
    const estados = p.locator('.panel', { has: p.getByRole('heading', { name: 'Por estado del cliente' }) });
    assert.equal(await estados.locator('tbody tr').count(), 6);
    await estados.getByRole('button', { name: /^Enviados/ }).click();
    assert.match(await estados.locator('tbody tr').first().innerText(), /Activo/);
    await estados.getByRole('button', { name: /^Perdido, clickearon: 2/ }).click();
    await quienes.getByRole('link', { name: 'Julián Pereyra' }).waitFor({ state: 'detached' });
    assert.deepEqual((await quienes.locator('tbody tr td:first-child a').allInnerTexts()).sort(), ['Laura Méndez', 'Sofía Ríos']);
    assert.equal(await quienes.getByRole('link', { name: 'Bebidas Ejemplo' }).getAttribute('href'), '/companies/900');
    // Los títulos de números terminan justo donde terminan sus números, y la lista corta no deja un hueco abajo.
    const corridos = await p.evaluate(() => [...document.querySelectorAll('.mk-por-estado, .mk-quienes table')].flatMap((t) => [...t.querySelectorAll('thead th')].map((th, i) => {
      const celda = t.querySelectorAll('tbody tr:first-child td')[i];
      if (!th.classList.contains('numcol') || !celda) return 0;
      const fin = (el) => { const r = document.createRange(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.sort-ind') || !n.data.trim() ? 2 : 1)); let u; while (w.nextNode()) u = w.currentNode; r.selectNodeContents(u); return r.getBoundingClientRect().right; };
      return Math.abs(fin(th) - fin(celda));
    })));
    assert.ok(Math.max(...corridos) < 2, `títulos corridos: ${corridos}`);
    assert.ok(await quienes.locator('.table-wrap').evaluate((e) => e.clientHeight - e.querySelector('table').offsetHeight) < 4, 'sin hueco debajo de la lista');
    assert.equal(await p.getByText(/Terminó el .*\.\./).count(), 0, 'un solo punto');
    assert.equal(await quienes.locator('.table-wrap').evaluate((e) => e.scrollWidth - e.clientWidth), 0, 'la lista entra a lo ancho');
    // Los clics dudosos van aparte, con la aclaración, y se ve quiénes son.
    await estados.getByRole('button', { name: /^Perdido, por confirmar: 1/ }).waitFor();
    await p.getByRole('button', { name: /^Por confirmar: 4/ }).click();
    await quienes.getByRole('button', { name: 'Por confirmar (4)' }).waitFor();
    await quienes.getByRole('link', { name: 'Julián Pereyra' }).waitFor();
    assert.equal(await quienes.locator('tbody tr').count(), 4);
    assert.match(await p.locator('.panel', { has: p.getByRole('heading', { name: 'Resultados' }) }).innerText(), /No suman en «Clickearon»/);
    assert.equal(await quienes.locator('.table-wrap').evaluate((e) => e.scrollWidth - e.clientWidth), 0, 'la lista entra a lo ancho');
    assert.equal(await p.evaluate(() => new Set([...document.querySelectorAll('.mk-kpi-v, .mk-kpi-s')].map((e) => Math.round(e.getBoundingClientRect().top) + ':' + Math.round(e.offsetHeight))).size), 2, 'los números de Resultados, a la misma altura');
    if (process.env.CAPTURA_ESTADO) {
      await p.evaluate(() => document.querySelectorAll('main, .content, .main, html').forEach((e) => e.scrollTo?.(0, 0)));
      await p.setViewportSize({ width: 1440, height: 1500 });
      await p.waitForTimeout(700);
      await p.screenshot({ path: process.env.CAPTURA_ESTADO, clip: { x: 256, y: 0, width: 1184, height: 1500 } });
      await p.setViewportSize({ width: 1440, height: 1000 });
    }
    // Crear la tarea para su comercial, con el contacto y la empresa.
    await estados.getByRole('button', { name: /^Perdido, clickearon: 2/ }).click();
    await quienes.getByRole('link', { name: 'Julián Pereyra' }).waitFor({ state: 'detached' });
    await quienes.locator('tbody tr').filter({ hasText: 'Laura Méndez' }).getByRole('button', { name: 'Crear tarea' }).click();
    const modal = p.getByRole('dialog');
    assert.equal(await modal.locator('.tarea-titulo-nuevo').inputValue(), 'Llamar a Laura Méndez: tocó un link de «Promo de verano (ejemplo)»');
    assert.match(await modal.innerText(), /Bebidas Ejemplo/);
    if (process.env.CAPTURA_TAREA) await p.screenshot({ path: process.env.CAPTURA_TAREA });
    await modal.getByRole('button', { name: 'Cancelar' }).click();
    await tablero.getByRole('button', { name: /^Clickearon/ }).click();
    await quienes.locator('tbody tr').nth(4).waitFor();
    // Ordenar por clics (de mayor a menor) y buscar.
    await quienes.getByRole('button', { name: /Clics/ }).click();
    assert.match(await quienes.locator('tbody tr').first().innerText(), /Laura Méndez/);
    await quienes.getByRole('button', { name: /Clics/ }).click();
    assert.match(await quienes.locator('tbody tr').first().innerText(), /Martín Gómez/);
    await quienes.getByLabel('Buscar en quiénes').fill('seguros');
    assert.equal(await quienes.locator('tbody tr').count(), 1);
    assert.match(await p.locator('.barra-vista').innerText(), /1 de 5 personas/);
    await quienes.getByLabel('Buscar en quiénes').fill('');
    // Qué salió: WhatsApp, negocios y pedidos (Admin), con el detalle al tocar.
    const salio = p.locator('.panel', { has: p.getByRole('heading', { name: 'Qué salió de la campaña' }) });
    await salio.locator('tbody tr').nth(2).waitFor();
    assert.match(await salio.innerText(), /Negocios nuevos \(en 30 días\)\s+2\s+\$ 4\.850\.000/);
    await salio.getByRole('button', { name: /Negocios nuevos/ }).click();
    assert.equal(await salio.getByRole('link', { name: 'Coolers Ejemplo Bebidas' }).getAttribute('href'), '/deals/700');
    assert.match(await salio.innerText(), /Pedidos nuevos/);
    await quienes.getByRole('button', { name: /No abrieron/ }).click();
    await quienes.getByText('Todos los que lo recibieron lo abrieron.').waitFor();
    if (process.env.CAPTURA) {
      await quienes.getByRole('button', { name: /Clickearon/ }).click();
      await quienes.locator('tbody tr').nth(4).waitFor();
      // Sin la barra lateral (lleva el usuario de quien corre la prueba).
      await p.setViewportSize({ width: 1440, height: 2300 });
      await p.waitForTimeout(500);
      await p.screenshot({ path: process.env.CAPTURA, clip: { x: 256, y: 0, width: 1184, height: 1420 } });
    }
    assert.deepEqual(errores, []);
  } finally { await p.close(); }
});

test('ficha de campaña: sin resultados mientras no salió', opciones, async () => {
  const { p, errores } = await abrir('borrador', 'prueba');
  try {
    await p.getByRole('heading', { name: 'Qué y a quién' }).waitFor();
    assert.equal(await p.getByRole('heading', { name: 'Resultados' }).count(), 0);
    assert.deepEqual(errores, []);
  } finally { await p.close(); }
});

test('ficha de campaña: sin pedidos para quien no los ve', opciones, async () => {
  const { p, errores } = await abrir('enviada', 'real', false);
  try {
    const salio = p.locator('.panel', { has: p.getByRole('heading', { name: 'Qué salió de la campaña' }) });
    await salio.locator('tbody tr').nth(1).waitFor();
    assert.doesNotMatch(await salio.innerText(), /Pedidos nuevos/);
    assert.match(await salio.innerText(), /Los pedidos los ve un administrador/);
    assert.deepEqual(errores, []);
  } finally { await p.close(); }
});
