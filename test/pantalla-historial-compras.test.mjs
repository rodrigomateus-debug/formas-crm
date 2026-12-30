// Prueba de PANTALLA del historial de compras de cada empresa (30/12/2026, docs/CLIENTES.md): en la lista, lo que compró en
// 12 meses, en total y lo que se puede recuperar, con cuántos pedidos; una vista guardada de antes las suma una sola vez; en la
// ficha, el detalle por año; y a una comercial no le llegan los importes de una empresa de otra.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function llamar(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const RUN = Date.now().toString(36);
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };

test('pantalla Empresas: cuánto compró, cuántos pedidos y cuánto se puede recuperar', opciones, async () => {
  const persona = (n) => llamar('POST', '/api/users', { email: `${n.toLowerCase()}.hp${RUN}@formas.ar`, name: `${n} Prueba`, role: 'member', profile: 'comercial' });
  const [ana, beto] = [await persona('Ana'), await persona('Beto')];
  const { token } = await llamar('POST', '/api/tokens', { name: `Historial pantalla ${RUN}`, source: 'api' });
  const emp = async (name, owner, estado, ultima, anios, doce, ped12) => {
    const { id } = await llamar('POST', '/api/records/company', { props: { name: `${name} ${RUN}`, owner_id: owner.id } });
    const total = anios.reduce((a, x) => a + x[2], 0), pedidos = anios.reduce((a, x) => a + x[1], 0), mejor = Math.max(...anios.map((x) => x[2]));
    return { id, props: { estado_cliente: estado, estado_propio: estado, fecha_ultima_compra: ultima, fecha_primera_compra: `${anios.at(-1)[0]}-03-10`, compra_12m_usd: doce, pedidos_12m: ped12,
      compra_historica_usd: total, cantidad_de_compras: pedidos, mejor_ano_usd: mejor, por_recuperar_usd: Math.max(0, mejor - doce), ticket_promedio_usd: Math.round(total / pedidos),
      anios: anios.map(([anio, pedidos, usd]) => ({ anio, pedidos, usd })) } };
  };
  const lista = [
    await emp('Aceros del Sur', ana, 'Perdido', '2025-08-14', [[2025, 4, 9200], [2024, 9, 31000], [2023, 14, 68400], [2022, 11, 52100], [2021, 6, 20300], [2020, 2, 5100], [2019, 5, 17800]], 0, 0),
    await emp('Café del Puerto', ana, 'Activo', '2026-12-02', [[2026, 12, 41800], [2025, 10, 36500], [2024, 7, 22100]], 41800, 12),
    await emp('Vivero Los Álamos', ana, 'En riesgo', '2026-05-20', [[2026, 1, 2300], [2025, 6, 19400], [2024, 5, 15200]], 2300, 1),
    await emp('Molinos Prueba', beto, 'Perdido', '2025-02-11', [[2025, 1, 77777]], 0, 0),
  ];
  await llamar('POST', '/hooks/clientes/aplicar', { updates: lista }, { authorization: `Bearer ${token}` });

  const abrir = async (ancho, alto, extra = {}) => {
    const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': ana.email }, ...extra });
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    return [ctx, p];
  };
  const texto = async (l) => (await l.innerText()).replace(/\u00a0/g, ' ');

  const [ctx, p] = await abrir(1366, 700);
  try {
    // Una vista de este navegador de antes de las columnas nuevas.
    await p.goto(`${CRM}/companies`);
    await p.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('crm.view.company.')) localStorage.removeItem(k);
      localStorage.setItem('crm.view.company', JSON.stringify({ groups: [], columns: ['estado_cliente', 'fecha_ultima_compra', 'compra_12m_usd'], sort: 'hs_lastmodifieddate', dir: 'desc' }));
    });
    await p.goto(`${CRM}/companies?todos=1&q=${RUN}`);
    const fila = (n) => p.locator('table tbody tr', { hasText: `${n} ${RUN}` });
    await fila('Aceros del Sur').waitFor();
    for (const h of [/Compró en 12 meses/, /Compró en total/, /Por recuperar/]) assert.equal(await p.locator('table thead th', { hasText: h }).count(), 1, `${h}`);
    assert.match(await texto(fila('Aceros del Sur')), /51 ped/);
    assert.match(await texto(fila('Café del Puerto')), /12 ped/);
    await foto(p, '1-lista');

    // Ordenar por lo que se puede recuperar: primero la que más compraba.
    const th = p.locator('table thead th', { hasText: 'Por recuperar' });
    await th.click();
    await p.waitForTimeout(600);
    if (!/Aceros/.test(await texto(p.locator('table tbody tr').first()))) { await th.click(); await p.waitForTimeout(600); }
    assert.match(await texto(p.locator('table tbody tr').first()), /Aceros del Sur/);
    await foto(p, '2-ordenada');
    // La de Beto se ve, sin importes.
    await p.getByRole('button', { name: 'Ver todas y de quién es cada una' }).click();
    await p.getByPlaceholder(/Buscar nombre/).fill(RUN);
    await fila('Molinos Prueba').waitFor();
    assert.match(await texto(fila('Molinos Prueba')), /Beto Prueba|Perdido/);
    assert.equal(await p.locator('table thead th', { hasText: 'Por recuperar' }).count(), 1, 'también en «Todos»: la columna queda');
    assert.ok(!/ped\./.test(await texto(fila('Molinos Prueba'))), 'ni cuántos pedidos');
    assert.ok(!/77[.,]?777|77,8/.test(await p.content()), 'los importes de la de otro no llegan');
    await foto(p, '2b-todas');

    // La ficha, con el detalle por año.
    await p.goto(`${CRM}/companies/${lista[0].id}`);
    const tabla = p.locator('.compras-anios');
    await tabla.waitFor();
    assert.match(await texto(tabla), /2025\s+4\s/);
    assert.equal(await tabla.locator('tbody tr').count(), 5);
    await tabla.getByRole('button').click();
    assert.equal(await tabla.locator('tbody tr').count(), 7);
    await tabla.scrollIntoViewIfNeeded();
    await foto(p, '3-ficha');

    await p.goto(`${CRM}/companies/${lista[3].id}`);
    await p.locator('.emp-resumen').waitFor();
    assert.equal(await p.locator('.compras-anios').count(), 0);
  } finally { await ctx.close(); }

  if (!CAPTURAS) return;
  const [c14, q] = await abrir(1280, 600);
  await q.goto(`${CRM}/companies?todos=1&q=${RUN}`);
  await q.getByText(`Aceros del Sur ${RUN}`).first().waitFor();
  await foto(q, '4-lista-14-pulgadas');
  await c14.close();
  const [osc, o] = await abrir(1366, 700, { colorScheme: 'dark' });
  await o.goto(`${CRM}/companies/${lista[0].id}`);
  await o.locator('.compras-anios').scrollIntoViewIfNeeded();
  await foto(o, '5-ficha-oscuro');
  await osc.close();
  const [cel, m] = await abrir(390, 844, { isMobile: true, hasTouch: true });
  await m.goto(`${CRM}/companies/${lista[0].id}`);
  await m.waitForTimeout(1500);
  if (await m.locator('.compras-anios').count()) await m.locator('.compras-anios').scrollIntoViewIfNeeded().catch(() => {});
  await foto(m, '6-celular');
  await cel.close();
});
test.after?.(() => navegador?.close());
