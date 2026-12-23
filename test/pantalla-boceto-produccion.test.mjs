// Prueba de PANTALLA del boceto en Producción (Producción 23/12/2026; bocetoProduccion.tsx): el producto avanza sin boceto y la
// marca lo acompaña debajo del nombre. Con datos inventados controla que:
// - al pasar a «impresión aprobada» sin boceto pregunta; cancelar no cambia nada y «Pasarlo igual» deja a la vista que falta;
// - al salir de «boceto pendiente» pregunta si ya está, y con «está aprobado» queda aprobado;
// - tocar la marca la cambia; quien no edita la ve y no la puede tocar;
// - «Sin boceto» deja solo esos productos; con la marca, ninguna fila pasa de dos renglones;
// - en lote pregunta una sola vez; en el celular, lo mismo que en la computadora.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};

test('Producción: la marca del boceto y la pregunta al avanzar', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const logi = (await call('POST', '/users', { email: `logi.bo.${RUN}@formas.ar`, name: `Logi ${RUN}`, role: 'member', perfiles: ['logistica'] })).data;
  const ceci = (await call('POST', '/users', { email: `ceci.bo.${RUN}@formas.ar`, name: `Ceci ${RUN}`, role: 'member', perfiles: ['produccion'] })).data;
  const npdv = String(600000 + Math.floor(Math.random() * 90000));
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Boceto ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' } })).data;
  // Otra prueba puede dejar guardada la lista de estados de su ClickUp simulado, sin «boceto pendiente».
  sql(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${['Gorra', 'Taza', 'Botella', 'Libreta'].map((n, i) => `(${ped.id}, ${i}, '${n.slice(0, 3)}${RUN}', '${n} ${RUN}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const arts = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).articulos;
  const art = async (n) => (await arts()).find((a) => a.nombre.startsWith(n));
  const espera = async (n, estado, boceto) => { let a; for (let i = 0; i < 40; i++) { a = await art(n); if (a.estado === estado && a.boceto === boceto) return; await new Promise((r) => setTimeout(r, 150)); } assert.deepEqual([a.estado, a.boceto], [estado, boceto]); };
  for (const [n, valor, boceto] of [['Gorra', 'boceto pendiente'], ['Gorra', 'en el impresor', 'falta'], ['Taza', 'boceto pendiente']]) {
    const r = await call('PATCH', `/produccion/${(await art(n)).task_id}`, { campo: 'estado', valor, boceto });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  const abrir = async (extra = {}, ruta = '/produccion') => {
    const c = await navegador.newContext({ viewport: { width: 1366, height: 720 }, ...extra });
    t.after(() => c.close());
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await p.goto(`${CRM}${ruta}`);
    return p;
  };
  const buscar = async (p) => {
    await p.getByLabel('Buscar', { exact: true }).fill(RUN);
    await p.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 1);
  };
  const p = await abrir();
  await buscar(p);
  const fila = (n, q = p) => q.locator('tr.prod-art', { hasText: `${n} ${RUN}` }).first();
  const estado = async (n, e) => { await p.getByLabel(`Estado de ${n} ${RUN}`).click(); await p.getByRole('option', { name: e, exact: false }).first().click(); };
  const ventana = (titulo) => p.getByRole('dialog', { name: titulo });

  assert.equal(await fila('Gorra').locator('.prod-boceto').innerText(), 'Falta boceto');
  assert.equal(await fila('Taza').locator('.prod-boceto').count(), 0, 'en «boceto pendiente» ya lo dice el estado');
  const alto = (n) => fila(n).evaluate((x) => x.offsetHeight);
  assert.ok(await alto('Gorra') <= 44, 'con la marca, la fila sigue en dos renglones');

  await estado('Gorra', 'impresión aprobada');
  await ventana('¿Está aprobado el boceto?').getByRole('button', { name: 'Cancelar' }).click();
  await espera('Gorra', 'en el impresor', 'falta');
  await estado('Gorra', 'impresión aprobada');
  await ventana('¿Está aprobado el boceto?').getByRole('button', { name: /Pasarlo igual/ }).click();
  await espera('Gorra', 'impresión aprobada', 'falta');
  assert.equal(await fila('Gorra').locator('.prod-boceto').innerText(), 'Falta boceto');

  await estado('Taza', 'en el impresor');
  await ventana('¿Ya está el boceto?').getByRole('button', { name: /está aprobado/ }).click();
  await espera('Taza', 'en el impresor', 'aprobado');
  await estado('Taza', 'impresión aprobada');
  await espera('Taza', 'impresión aprobada', 'aprobado');
  assert.equal(await p.getByRole('dialog').count(), 0, 'con el boceto aprobado no pregunta');

  await p.getByRole('button', { name: /^Sin boceto/ }).click();
  await p.waitForFunction(() => document.querySelectorAll('tr.prod-art').length === 1);
  await fila('Gorra').locator('.prod-boceto').click();
  await ventana('Boceto').getByRole('button', { name: /No lleva/ }).click();
  await espera('Gorra', 'impresión aprobada', 'no_lleva');
  await p.getByRole('button', { name: /^Sin boceto/ }).click();

  // Un boceto cargado arranca aprobado (Ro 23/12/2026); si está mal, se pasa a «para aprobar» desde la marca. No se ofrece «falta».
  sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, size, drive_id) VALUES (${ped.id}, 'Taz${RUN}', 'Taza ${RUN}', 'tecnico', 'aprobado', 1, 'taza.pdf', 'application/pdf', 10, 'dp-${RUN}')`);
  await p.reload();
  await buscar(p);
  await fila('Taza').locator('.prod-boceto').click();
  assert.equal(await ventana('Boceto').getByRole('button', { name: /falta/ }).count(), 0);
  await ventana('Boceto').getByRole('button', { name: /Está mal/ }).click();
  await espera('Taza', 'impresión aprobada', 'para_aprobar');
  await fila('Taza').getByText('Boceto para aprobar').waitFor();

  // En lote: una pregunta para los dos.
  for (const n of ['Botella', 'Libreta']) await fila(n).getByRole('checkbox').check();
  const barra = p.getByRole('region', { name: 'Editar en lote' });
  await barra.getByRole('button', { name: 'Estado' }).click();
  const lote = p.getByRole('dialog', { name: /Cambiar el estado/ });
  await p.getByRole('option', { name: 'impresión aprobada' }).first().click();
  await lote.getByRole('button', { name: /Cambiar en/ }).click();
  await ventana('¿Está aprobado el boceto?').getByRole('button', { name: /está aprobado/ }).click();
  await espera('Botella', 'impresión aprobada', 'aprobado');
  await espera('Libreta', 'impresión aprobada', 'aprobado');

  const mira = await abrir({ extraHTTPHeaders: { 'x-dev-user': logi.email } });
  await buscar(mira);
  assert.equal(await fila('Botella', mira).locator('span.prod-boceto').innerText(), 'Boceto aprobado');
  assert.equal(await mira.locator('button.prod-boceto, .prod-art-acc [aria-label^="Boceto de"]').count(), 0, 'quien no edita no lo toca');

  // En el celular, desde la hoja del artículo.
  const m = await abrir({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-dev-user': ceci.email } }, `/produccion/${encodeURIComponent((await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).task_id)}`);
  await m.getByRole('button', { name: new RegExp(`Botella ${RUN}`) }).click();
  await m.getByRole('button', { name: /^Boceto/ }).click();
  await m.getByRole('dialog', { name: 'Boceto', exact: true }).last().getByRole('button', { name: /Todavía falta/ }).click();
  await espera('Botella', 'impresión aprobada', 'falta');
});
