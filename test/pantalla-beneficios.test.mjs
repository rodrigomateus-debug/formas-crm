// Beneficios al personal en pantalla (Ro, 29/12/2026; docs/BENEFICIOS.md), con personas inventadas: en Pedidos van aparte, con su botón, y
// aparecen al buscarlos; la ficha lo dice y deja sacarlo o confirmarlo; Producción los marca y los filtra; en Configuración, la lista.
// Claro y oscuro, 1440 y 390. Necesita `npm run build` y `npm run dev` corriendo. CAPTURAS=<carpeta> las guarda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;
const RUN = Date.now().toString(36);
const N0 = 1980000 + Math.floor(Math.random() * 900) * 10;   // rango propio de esta prueba
const GENTE = ['Julia Ferreyra', 'Mateo Aguirre', 'Carla Domínguez', 'Bruno Villalba'].map((nombre, i) => ({ nombre, doc: String(80000000 + (N0 % 100000) * 10 + i), desde: `202${i + 2}-03-0${i + 1}`, hasta: i === 3 ? '2026-10-30' : '' }));

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) { try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; } }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => { enLaBase(`UPDATE personal SET borrada_at = '2026-12-29' WHERE doc IN (${GENTE.map((g) => `'${g.doc}'`).join(',')});
  UPDATE records SET archived = 1 WHERE object_type = 'order' AND json_extract(props, '$.pedido_finnegans') IN (${[0, 1, 2, 3].map((i) => `'PEDVTASTP - ${N0 + i}'`).join(',')})`); return navegador?.close(); });

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}

test('Beneficios al personal: Pedidos, ficha, Producción y Configuración', navegador ? {} : { skip: motivo }, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const H = { authorization: `Bearer ${(await call('POST', '/tokens', { name: `Pantalla beneficios ${RUN}`, source: 'api' })).data.token}` };
  assert.equal((await call('POST', '/beneficios/personas', { personas: GENTE })).status, 200);
  const clave = (i) => `PEDVTASTP - ${N0 + i}`;
  const pedidos = { [clave(0)]: { cliente: 'Julia Ferreyra', cuit: GENTE[0].doc }, [clave(1)]: { cliente: 'Viento Norte SA', cuit: '30711111119' },
    [clave(2)]: { cliente: 'Bruno Villalba', cuit: GENTE[3].doc }, [clave(3)]: { cliente: 'Mateo Aguirre', cuit: GENTE[1].doc } };
  for (const p of Object.values(pedidos)) p.fecha = new Date().toISOString().slice(0, 10);   // Producción arma los de hoy en adelante, desde que se apagó la réplica
  const alta = (await call('POST', '/hooks/pedidos/totales', { totales: { [clave(0)]: 48200, [clave(1)]: 1350000, [clave(2)]: 31500, [clave(3)]: 22900 }, pedidos }, H)).data;
  assert.equal(alta.nuevos?.creados, 4, JSON.stringify(alta));
  const id = (i) => JSON.parse(enLaBase(`SELECT id FROM records WHERE json_extract(props, '$.pedido_finnegans') = '${clave(i)}'`)).at(-1).results[0].id;
  const [julia, comun, bruno, mateo] = [0, 1, 2, 3].map(id);
  for (const x of [julia, comun, mateo]) enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${x}, 0, 'MOC${RUN}', 'Mochila urbana', 1);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${x}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  enLaBase("DELETE FROM settings WHERE key = 'clickup_estados'");
  await call('POST', '/integrations/clickup/sync', {});
  const pdvs = (await call('GET', '/produccion?unidades=FORMAS SHOP')).data.pdvs;
  assert.equal(pdvs.find((x) => x.record_id === julia)?.beneficio, true); assert.equal(!!pdvs.find((x) => x.record_id === comun)?.beneficio, false);
  // Arriba de la lista, aunque la base tenga los pedidos de otras pruebas.
  enLaBase(`UPDATE records SET updated_at = '${new Date().toISOString()}' WHERE id IN (${[julia, comun, bruno, mateo].join(',')})`);

  // Cronograma y Depósito también lo dicen.
  enLaBase(`UPDATE produccion SET estado = 'listo para entregar', entrega_real = '2027-01-19' WHERE record_id IN (${julia}, ${comun}) AND es_pdv = 0`);
  const dia = (await call('GET', '/deposito/dia?fecha=2027-01-19')).data.tarjetas;
  assert.deepEqual([0, 1].map((i) => !!dia.find((x) => x.pdv === String(N0 + i))?.beneficio), [true, false]);
  const crono = JSON.stringify((await call('GET', '/cronograma?desde=2027-01-18&hasta=2027-01-24')).data);
  assert.match(crono, /"beneficio":true/);

  const pagina = async (width, tema = 'light', extra = {}) => {
    const c = await navegador.newContext({ viewport: { width, height: 1000 }, colorScheme: tema, deviceScaleFactor: CAPTURAS ? 2 : 1, ...extra });
    const p = await c.newPage(); p.setDefaultTimeout(15000);
    p.on('dialog', (d) => d.accept());
    await p.addInitScript((t) => { localStorage.setItem('crm:preview-chat', '0'); localStorage.setItem('crm-tema', t); }, tema);
    return p;
  };
  const foto = async (l, n) => { if (CAPTURAS) { await l.page().waitForTimeout(600); await l.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  const luz = (x) => { const [r, g, b] = x.match(/[\d.]+/g).map((v) => { const k = v / 255; return k <= 0.03928 ? k / 12.92 : ((k + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const seLee = async (l, que) => { const { f, t } = await l.evaluate((e) => { const s = getComputedStyle(e); return { f: s.backgroundColor, t: s.color }; }); const [a, b] = [luz(f), luz(t)].sort((x, y) => y - x); assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `${que}: ${t} sobre ${f}`); };

  // Pedidos: van aparte, con su botón; al buscarlos aparecen.
  for (const tema of ['light', 'dark']) {
    const p = await pagina(1440, tema);
    await p.goto(`${CRM}/orders`);
    const enlace = (x) => p.locator(`a[href="/orders/${x}"]`).first();
    await enlace(comun).waitFor();
    assert.equal(await enlace(julia).count(), 0, 'no se mezcla con las ventas');
    const boton = p.getByRole('button', { name: /Beneficios al personal/ });
    await boton.click();
    await enlace(julia).waitFor(); await enlace(comun).waitFor({ state: 'detached' });
    await seLee(p.locator('.chip-beneficio').first(), `la marca (${tema})`);
    await foto(p.locator('body'), `1-pedidos-solo-beneficios-${tema}`);
    await boton.click(); await enlace(comun).waitFor();
    await p.getByPlaceholder('Buscar PDV, cliente o producto…').fill(String(N0));
    await enlace(julia).waitFor();
    await p.context().close();
  }

  // La ficha: la marca, sacarlo y volverlo a poner desde «⋯»; el dudoso pregunta.
  const f = await pagina(1440);
  await f.goto(`${CRM}/orders/${julia}`);
  await f.locator('.beneficio-aviso .chip-beneficio').waitFor();
  await foto(f.locator('body'), '2-ficha');
  const menu = async (nombre) => { await f.getByRole('button', { name: 'Más acciones' }).first().click(); await f.locator('.popover .opt, [role=menuitem]').filter({ hasText: nombre }).first().click(); };
  await menu('Sacar de Beneficios al personal');
  await f.locator('.beneficio-aviso').waitFor({ state: 'detached' });
  await menu('Es de Beneficios al personal');
  await f.locator('.beneficio-aviso .chip-beneficio').waitFor();
  await f.goto(`${CRM}/orders/${bruno}`);
  await f.getByText('¿Es de Beneficios al personal?').waitFor();
  await foto(f.locator('body'), '3-ficha-para-confirmar');

  // Configuración: lo que falta confirmar y la lista.
  await f.goto(`${CRM}/settings?tab=beneficios`);
  await f.getByRole('cell', { name: 'Julia Ferreyra', exact: true }).waitFor();
  await foto(f.locator('body'), '4-configuracion');
  await f.getByPlaceholder('Buscar nombre o documento…').fill('domin');
  await f.getByRole('cell', { name: 'Julia Ferreyra', exact: true }).waitFor({ state: 'detached' });
  await f.getByRole('cell', { name: 'Carla Domínguez', exact: true }).waitFor();
  await f.getByRole('row').filter({ has: f.locator(`a[href="/orders/${bruno}"]`) }).getByRole('button', { name: 'Es de beneficios' }).click();
  await f.locator(`a[href="/orders/${bruno}"]`).waitFor({ state: 'detached' });
  await f.context().close();

  // Producción: la marca y el filtro.
  for (const [width, tema, extra] of [[1440, 'light'], [1440, 'dark'], [390, 'light', { isMobile: true, hasTouch: true }]]) {
    const p = await pagina(width, tema, extra);
    await p.goto(`${CRM}/produccion`);
    await p.locator('.chip-beneficio').first().waitFor();
    if (width > 400) {
      await p.locator('select[aria-label="Beneficios al personal"], [aria-label="Beneficios al personal"]').first().click();
      await p.getByRole('option', { name: 'Solo beneficios' }).click();
      await p.getByText('Viento Norte SA').waitFor({ state: 'detached' });
      await seLee(p.locator('.chip-beneficio').first(), `Producción (${tema})`);
    }
    assert.ok(await p.locator('body').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `Producción entra (${width})`);
    await foto(p.locator('body'), `5-produccion-${width}-${tema}`);
    await p.context().close();
  }
});
