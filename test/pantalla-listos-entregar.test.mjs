// «Listos para entregar», la barra de abajo del Cronograma (29/12/2026; cronograma.ts → listosFuera, Cronograma.tsx → Listos):
// lo listo que falta entregar y no está en la semana a la vista. Datos inventados, contra el Hub local, con hoy fijo.
// - Sin fecha primero y después por fecha, de la más vieja a la más lejana.
// - No repite lo de la semana ni Colgados; no van los anulados, los de un pedido archivado, lo entregado ni lo que sigue en producción.
// - De un pedido en partes, solo las que faltan. La vendedora ve las suyas; el Depósito no cambia; el filtro «Comercial» vale.
// - Pantalla: en una notebook no tapa ni saca de lugar la semana, elegir el día la pasa ahí, y se acuerda si quedó cerrada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;   // carpeta donde dejar las capturas, para mirarlas
const RUN = Date.now().toString(36), HOY = '2026-12-29';
const SEMANA = 'desde=2026-12-28&hasta=2027-01-03';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) { try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; } }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function call(method, path, body, como) {
  const pedir = () => fetch(`${CRM}/api${path}`, { method, headers: { 'x-hoy-prueba': HOY, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await pedir().catch(pedir);   // la conexión pudo quedar cortada mientras se escribía la base
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const BASE = 1990000 + Math.floor(Math.random() * 9000);
let n = 0, antes = null, vende = null, otra = null, logi = null;
const P = {}, tareas = [];
async function pedido(clave, cliente, unidad, owner, arts) {
  const npdv = String(BASE + ++n), pdv = `hub-le-${RUN}-${n}`;
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Listos ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: unidad, owner_id: owner,
    hs_pipeline_stage: '4b27b500-f031-4927-9811-68a0b525cbae' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  const q = (x) => (x == null ? 'NULL' : `'${x}'`);
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, unidad, cliente, estado, talles_v) VALUES ('${pdv}', ${p.id}, '${pdv}', 1, 'PDV - ${npdv}', '${npdv}', '${unidad}', '${cliente}', 'pedido al proveedor', 999)`);
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, entrega_real, cantidad, orden) VALUES ${arts.map(([nombre, cant, estado, fecha], i) =>
    `('${pdv}-${i}', ${p.id}, '${pdv}', 0, '${nombre}', '${unidad}', '${estado}', ${q(fecha)}, ${cant}, ${i})`).join(', ')}`);
  tareas.push(pdv, ...arts.map((_, i) => `${pdv}-${i}`));
  P[clave] = { id: p.id, npdv, pdv, ids: arts.map((_, i) => `${pdv}-${i}`) };
}
const LISTO = 'listo para entergar';
before(async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const alta = async (x, profile = 'comercial') => (await call('POST', '/users', { email: `${x}.le.${RUN}@formas.ar`, name: `${x} ${RUN}`, role: 'member', profile })).data;
  vende = await alta('Ana'); otra = await alta('Eva'); logi = await alta('Leo', 'logistica');
  // A propósito, desordenados.
  await pedido('lejana', 'Transportes Ñandú', 'CORPORATE', otra.id, [['Mochila urbana', 300, LISTO, '2027-01-11']]);
  await pedido('vieja', 'Clínica del Parque', 'FORMAS SHOP', vende.id, [['Botella térmica', 70, LISTO, '2026-12-14']]);
  await pedido('sin', 'Vivero El Ceibo', 'FORMAS SHOP', vende.id, [['Cuaderno A5', 120, LISTO, null], ['Lapicera de bambú', 120, LISTO, null], ['Taza enlozada', 60, LISTO, null], ['Llavero', 60, 'en el impresor', null]]);
  await pedido('semana', 'Estudio Lindero', 'CORPORATE', otra.id, [['Gorra trucker', 200, LISTO, '2026-12-30']]);
  await pedido('partes', 'Cooperativa Los Aromos', 'CORPORATE', otra.id, [['Remera de algodón', 1000, 'parcial entregado', '2027-01-07']]);
  await pedido('reciente', 'Hotel Las Lomas', 'NO ESTRÉS', otra.id, [['Paraguas largo', 50, LISTO, '2026-12-22']]);
  // Pedidos que podrían salir repetidos: una parte sin fecha y otras con dos fechas; una en la semana y otra no; uno que ya
  // entregó una parte esta semana; y uno colgado con otra parte lista.
  await pedido('mixto', 'Museo del Agua', 'CORPORATE', otra.id, [['Lámina', 40, LISTO, null], ['Catálogo', 80, LISTO, '2026-12-15'], ['Tubo', 40, LISTO, '2027-01-20']]);
  await pedido('repartido', 'Bodega Tres Ríos', 'CORPORATE', otra.id, [['Copa grabada', 30, LISTO, '2026-12-31'], ['Sacacorchos', 45, LISTO, '2027-01-14'], ['Estuche', 15, LISTO, null]]);
  await pedido('salio', 'Club Náutico Sur', 'CORPORATE', otra.id, [['Gorro', 500, 'entregados', '2026-12-28'], ['Toalla', 400, LISTO, '2027-01-05']]);
  await pedido('colgado', 'Librería Andén', 'FORMAS SHOP', otra.id, [['Bolsa de tela', 90, LISTO, '2026-12-21'], ['Cinta', 25, LISTO, '2026-12-23']]);
  await pedido('anulado', 'Anulado SA', 'FORMAS SHOP', otra.id, [['Pin', 90, 'anulado', '2026-12-21']]);
  await pedido('archivado', 'Archivado SA', 'FORMAS SHOP', otra.id, [['Pin', 90, LISTO, '2026-12-21']]);
  await pedido('entregado', 'Entregado SA', 'FORMAS SHOP', otra.id, [['Pin', 90, 'entregados', '2026-12-21']]);
  await pedido('hecho', 'Hecho SA', 'FORMAS SHOP', otra.id, [['Pin', 90, LISTO, '2026-12-21']]);
  // En partes al mismo lugar: la primera ya salió, falta la del 7/1.
  enLaBase(`INSERT INTO entrega_direcciones (record_id, direccion, position, fecha, hecho_at) VALUES (${P.partes.id}, 'Calle Falsa 123', 0, '2026-12-21', '2026-12-21T15:00:00Z'), (${P.partes.id}, 'Calle Falsa 123', 1, '2027-01-07', NULL)`);
  enLaBase(`INSERT INTO cronograma_colgados (task_id, tipo, dir, motivo, fecha, at) VALUES ('${P.colgado.ids[0]}', 'entrega', 0, 'Nadie recibió', '2026-12-21', '2026-12-21T15:00:00Z')`);
  enLaBase(`INSERT INTO cronograma_hechos (task_id, tipo, at) VALUES ('${P.hecho.ids[0]}', 'entrega', '2026-12-21T15:00:00Z')`);
  assert.ok((await call('DELETE', `/records/order/${P.archivado.id}`)).status < 300);
});
after(async () => {
  await navegador?.close();
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
  const ids = tareas.map((t) => `'${t}'`).join(',');
  if (ids) for (const t of ['cronograma_colgados', 'cronograma_hechos', 'produccion']) enLaBase(`DELETE FROM ${t} WHERE task_id IN (${ids})`);
  for (const p of Object.values(P)) { enLaBase(`DELETE FROM entrega_direcciones WHERE record_id = ${p.id}`); await call('DELETE', `/records/order/${p.id}`); }
});
// Lo de esta prueba, sin lo que hayan dejado otras en la misma base.
const nuestros = (xs) => { const de = new Map(Object.entries(P).map(([k, p]) => [p.pdv, k])); return xs.filter((m) => de.has(m.pdv_task)).map((m) => de.get(m.pdv_task)); };
const ver = async (q = SEMANA, como) => { const r = await call('GET', `/cronograma?${q}`, undefined, como); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };

test('lo listo fuera de la semana: sin fecha primero, después por fecha, sin repetir nada', async () => {
  const v = await ver();
  assert.deepEqual(nuestros(v.listos), ['sin', 'sin', 'sin', 'mixto', 'repartido', 'vieja', 'mixto', 'reciente', 'colgado', 'salio', 'partes', 'lejana', 'repartido', 'mixto']);
  assert.deepEqual([...new Set(nuestros(v.listos.filter((m) => m.ya_a_la_vista)))], ['repartido', 'colgado', 'salio'], 'los que ya tienen su entrega en la semana o en Colgados');
  assert.ok(nuestros(v.movimientos).includes('semana'));
  assert.ok(nuestros(v.colgados).includes('colgado'));
  const parte = v.listos.find((m) => m.pdv_task === P.partes.pdv);
  assert.deepEqual([parte.fecha, parte.parte, parte.partes], ['2027-01-07', 2, 2], 'de un pedido en partes, solo la que falta');
  assert.equal(v.listos[0].fecha === null || v.listos.some((m) => m.fecha === null), true);
  assert.deepEqual(nuestros(v.sin_fecha), ['sin', 'sin', 'sin', 'mixto', 'repartido'], 'las pantallas abiertas de antes siguen andando');
  // En otra semana, sale lo que ya se ve ahí y entra lo de esta.
  assert.deepEqual(nuestros((await ver('desde=2027-01-04&hasta=2027-01-10')).listos), ['sin', 'sin', 'sin', 'mixto', 'repartido', 'vieja', 'mixto', 'reciente', 'colgado', 'semana', 'repartido', 'lejana', 'repartido', 'mixto']);
});

test('perfiles: la vendedora ve las suyas y el filtro «Comercial» vale', async () => {
  assert.deepEqual([...new Set(nuestros((await ver(SEMANA, vende.email)).listos))], ['sin', 'vieja']);
  assert.deepEqual(nuestros((await ver(`${SEMANA}&comercial=${otra.id}`)).listos), ['mixto', 'repartido', 'mixto', 'reciente', 'colgado', 'salio', 'partes', 'lejana', 'repartido', 'mixto']);
  assert.deepEqual(nuestros((await ver(`${SEMANA}&comercial=${otra.id}`, vende.email)).listos), [], 'el filtro nunca le suma lo que no ve');
});

test('la consulta va por su índice y no recorre Producción', () => {
  const plan = JSON.parse(enLaBase(`EXPLAIN QUERY PLAN SELECT a.* FROM produccion a JOIN produccion p ON p.task_id = a.pdv_task
    WHERE (a.es_pdv = 0 OR NOT EXISTS (SELECT 1 FROM produccion h WHERE h.pdv_task = a.task_id AND h.es_pdv = 0)) AND a.estado NOT IN ('anulado', 'anulada', 'cancelado')
    AND a.estado IN ('listo para entergar', 'listo para entregar', 'parcial entregado')`))[0].results.map((r) => r.detail).join('\n');
  assert.match(plan, /produccion_listos/); assert.doesNotMatch(plan, /SCAN a\b(?!.*INDEX)/);
});

async function abrir(viewport, ruta = '/cronograma?semana=2026-12-28', tema, como) {
  const ctx = await navegador.newContext({ viewport, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-hoy-prueba': HOY, ...(como ? { 'x-dev-user': como } : {}) }, ...(tema ? { colorScheme: tema } : {}) });
  await ctx.clock.setFixedTime(new Date(`${HOY}T15:00:00Z`));   // el navegador también vive en ese día
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  await p.goto(`${CRM}${ruta}`);
  if (tema) await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
  return p;
}
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(600); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const nuestras = (p) => p.locator('.cr-listos .cr-tarjeta').evaluateAll((ts) => ts.map((t) => t.innerText));

test('pantalla: la barra entra en una notebook, no tapa la semana y se acuerda si quedó cerrada', opciones, async () => {
  for (const [nombre, viewport] of [['notebook-150', { width: 1280, height: 600 }], ['notebook-hd', { width: 1366, height: 650 }], ['notebook-125', { width: 1536, height: 730 }], ['grande', { width: 1440, height: 900 }]]) {
    const p = await abrir(viewport);
    const cab = p.locator('.cr-listos-cab');
    await cab.waitFor();
    const baja = viewport.height <= 820;
    assert.equal(await cab.getAttribute('aria-expanded'), String(!baja), `${nombre}: en una pantalla baja arranca cerrada`);
    await foto(p, nombre);
    if (baja) { await cab.click(); await foto(p, `${nombre}-abierta`); }
    const m = await p.evaluate(() => { const c = document.querySelector('.content'); c.scrollTop = c.scrollHeight;
      const b = document.querySelector('.cr-listos').getBoundingClientRect(), pie = document.querySelector('#barra-vista').getBoundingClientRect(), s = document.querySelector('.cr-semana').getBoundingClientRect();
      return { ancho: document.documentElement.scrollWidth <= innerWidth, abajo: b.bottom <= pie.top + 1, noTapa: s.bottom <= b.top + 1, semana: s.height }; });
    assert.deepEqual([m.ancho, m.abajo, m.noTapa], [true, true, true], `${nombre}: ${JSON.stringify(m)}`);
    assert.ok(m.semana >= 200, `${nombre}: la semana quedó de ${m.semana} px`);
    const orden = (await nuestras(p)).map((t) => Object.keys(P).find((k) => t.includes(P[k].npdv))).filter(Boolean);
    assert.deepEqual(orden, ['sin', 'mixto', 'vieja', 'reciente', 'partes', 'lejana'], nombre);
    if (nombre === 'grande') {
      await cab.click(); await p.reload(); await cab.waitFor();
      assert.equal(await cab.getAttribute('aria-expanded'), 'false', 'queda como se dejó');
    }
    await p.context().close();
  }
});

test('pantalla: el buscador la filtra, la fecha lleva a su semana y elegir el día la pasa', opciones, async () => {
  const p = await abrir({ width: 1440, height: 900 });
  const de = (k) => p.locator('.cr-listos .cr-tarjeta', { hasText: P[k].npdv });
  await de('vieja').waitFor();
  assert.match(await de('vieja').innerText(), /14\/12/);
  // Dos grupos con su título: cada pedido, en uno solo.
  const grupo = (n) => p.locator('.cr-listos').getByRole('region', { name: n, exact: true });
  const cuales = async (n) => (await grupo(n).locator('.cr-tarjeta').allInnerTexts()).map((t) => Object.keys(P).find((k) => t.includes(P[k].npdv))).filter(Boolean);
  assert.deepEqual(await cuales('Sin fecha'), ['sin', 'mixto']);
  assert.deepEqual(await cuales('Con fecha de otra semana'), ['vieja', 'reciente', 'partes', 'lejana']);
  assert.match(await de('mixto').innerText(), /Otra parte: .*15\/12 y .*20\/1/);
  assert.match(await de('partes').innerText(), /Entrega 2 de 2/);
  await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill(P.vieja.npdv);
  await de('sin').waitFor({ state: 'detached' });
  assert.equal(await p.locator('.cr-listos .cr-tarjeta').count(), 1);
  await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill('');
  await de('lejana').getByRole('button', { name: /11\/1/ }).click();
  await p.waitForURL(/semana=2027-01-11/);
  await p.locator('.cr-dia .cr-tarjeta', { hasText: P.lejana.npdv }).waitFor();
  assert.equal(await de('lejana').count(), 0, 'ya está a la vista: no se repite');
  await p.goto(`${CRM}/cronograma?semana=2026-12-28`);
  // Arrastrada al jueves 31: sale de la barra y queda en ese día.
  await de('vieja').waitFor();
  await de('vieja').dragTo(p.locator('.cr-dia', { hasText: '31/12' }));
  await p.locator('.cr-dia', { hasText: '31/12' }).locator('.cr-tarjeta', { hasText: P.vieja.npdv }).waitFor();
  await de('vieja').waitFor({ state: 'detached' });
  await assert.doesNotReject(async () => { for (let i = 0; i < 40; i++) { const f = JSON.parse(enLaBase(`SELECT entrega_real FROM produccion WHERE task_id = '${P.vieja.ids[0]}'`))[0].results[0].entrega_real; if (f === '2026-12-31') return; await new Promise((r) => setTimeout(r, 250)); } throw new Error('no quedó guardada'); });
  await p.context().close();
});

// En cada tarjeta de entrega de la página: de qué pedido de la prueba es y si está en la barra.
const aLaVista = (p) => p.locator('.cr-k-E .cr-tarjeta').evaluateAll((ts) => ts.map((t) => ({ barra: !!t.closest('.cr-listos'), texto: t.innerText })))
  .then((ts) => ts.map((t) => ({ ...t, k: Object.keys(P).find((k) => t.texto.includes(P[k].npdv)) })).filter((t) => t.k));
async function sinRepetir(p, donde) {
  const ts = await aLaVista(p), barra = ts.filter((t) => t.barra).map((t) => t.k), semana = ts.filter((t) => !t.barra).map((t) => t.k);
  assert.equal(new Set(barra).size, barra.length, `${donde}: repetidos en la barra: ${barra}`);
  assert.deepEqual(barra.filter((k) => semana.includes(k)), [], `${donde}: en la barra y también en la semana o Colgados`);
  return ts;
}
test('pantalla: ningún pedido sale dos veces, en ninguna semana, con filtros ni al arrastrar, y no se pierde nada', opciones, async () => {
  const p = await abrir({ width: 1440, height: 900 });
  for (const semana of ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18']) {
    await p.goto(`${CRM}/cronograma?semana=${semana}`);
    await p.locator('.cr-listos .cr-tarjeta').first().waitFor();
    const ts = await sinRepetir(p, semana);
    for (const k of ['lejana', 'vieja', 'sin', 'semana', 'partes', 'reciente', 'mixto', 'repartido', 'salio', 'colgado']) assert.ok(ts.some((t) => t.k === k), `${semana}: falta ${k}`);
  }
  await p.goto(`${CRM}/cronograma?semana=2026-12-28`);
  const enSemana = (k) => p.locator('.cr-semana .cr-tarjeta', { hasText: P[k].npdv }), enBarra = (k) => p.locator('.cr-listos .cr-tarjeta', { hasText: P[k].npdv });
  await enSemana('repartido').waitFor();
  // Lo demás de cada uno, anotado en su tarjeta: la pendiente, la ya entregada y la colgada.
  assert.match(await enSemana('repartido').innerText(), /Falta entregar, ya listo[\s\S]*15 Estuche[\s\S]*Sin fecha[\s\S]*45 Sacacorchos[\s\S]*14\/1/);
  assert.match(await enSemana('salio').innerText(), /400 Toalla[\s\S]*5\/1/);
  assert.match(await enSemana('colgado').innerText(), /25 Cinta[\s\S]*23\/12/);
  await foto(p, 'sin-repetir');
  // Con «Solo lo pendiente» se esconde lo entregado: lo que falta de ese pedido pasa a la barra.
  await p.getByRole('button', { name: 'Solo lo pendiente' }).click();
  await enBarra('salio').waitFor(); await sinRepetir(p, 'solo lo pendiente');
  await p.getByRole('button', { name: 'Solo lo pendiente' }).click();
  // Buscando un producto de la otra parte, sale en la barra y una sola vez.
  await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill('sacacorchos');
  await enBarra('repartido').waitFor(); await sinRepetir(p, 'buscando');
  await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill('');
  // Al arrastrar, se mueve solo la parte sin fecha; las otras dos quedan anotadas en la tarjeta de ese día, con su fecha.
  await enBarra('mixto').dragTo(p.locator('.cr-dia', { hasText: '31/12' }));
  await enSemana('mixto').waitFor(); await enBarra('mixto').waitFor({ state: 'detached' });
  await p.waitForTimeout(1500); await sinRepetir(p, 'después de arrastrar');
  assert.match(await enSemana('mixto').innerText(), /40 *\n? *Lámina[\s\S]*Falta entregar, ya listo[\s\S]*15\/12[\s\S]*20\/1/);
  const fechas = JSON.parse(enLaBase(`SELECT entrega_real FROM produccion WHERE pdv_task = '${P.mixto.pdv}' AND es_pdv = 0 ORDER BY orden`))[0].results.map((x) => x.entrega_real);
  assert.deepEqual(fechas, ['2026-12-31', '2026-12-15', '2027-01-20'], 'las otras partes no cambian de día');
  await p.context().close();
});

test('pantalla: en oscuro y en el celular', opciones, async () => {
  const o = await abrir({ width: 1440, height: 900 }, undefined, 'dark');
  await o.locator('.cr-listos .cr-tarjeta').first().waitFor(); await foto(o, 'oscuro'); await o.context().close();
  const c = await abrir({ width: 390, height: 844 }, '/cronograma?vista=sinfecha', undefined, logi.email);
  const grupo = (n) => c.getByRole('region', { name: n, exact: true });
  const cuales = async (n) => (await grupo(n).locator('.m-item').allInnerTexts()).map((t) => Object.keys(P).find((k) => t.includes(P[k].npdv))).filter(Boolean);
  await grupo('Listos sin fecha').getByText(P.sin.npdv, { exact: false }).first().waitFor();
  assert.deepEqual(await cuales('Listos sin fecha'), ['sin']);
  // El celular no muestra Colgados: lo demás listo de ese pedido va acá.
  assert.deepEqual(await cuales('Listos con fecha de otra semana'), ['reciente', 'colgado', 'partes', 'lejana']);
  assert.ok(await grupo('Listos sin fecha').getByRole('button', { name: 'Poner día' }).count() >= 1);
  assert.ok(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se sale a lo ancho');
  await foto(c, 'celular');
  await c.goto(`${CRM}/cronograma?dia=2026-12-31`);
  const suya = c.locator('.m-mov', { hasText: P.repartido.npdv });
  assert.match(await suya.innerText(), /Falta entregar, ya listo[\s\S]*Estuche · Sin fecha[\s\S]*Sacacorchos · .*14\/1/);
  assert.ok(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se sale a lo ancho');
  await foto(c, 'celular-dia'); await c.context().close();
});
