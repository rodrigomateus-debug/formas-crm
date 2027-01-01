// Prueba de PANTALLA de los vínculos de EOS (docs/EOS.md, «Vínculos»): buscar con «/» mientras se escribe, pegar un link, adjuntar una
// foto, sumar y sacar en algo ya anotado, «Llevar a la reunión» desde un pedido, lo que se ve en la reunión y qué hay detrás de un número.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, diaSemana, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', { CAPTURAS } = process.env;
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
if (chromium) try { navegador = await chromium.launch({ env: { ...process.env, LANGUAGE: 'es_AR', LC_ALL: 'es_AR.UTF-8' } }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36), hoy = diaAr(Date.now());
// Con el sufijo de esta corrida: la base puede tener los de otra.
const TERMOS = new RegExp(`300 termos ${RUN}`), KITS = new RegExp(`kits de fin de año ${RUN}`);
async function llamar(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sinSufijo = (run) => {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, '');
  for (const i of document.querySelectorAll('input')) if (i.value.includes(run)) i.value = i.value.replaceAll(` ${run}`, '');
  window.dispatchEvent(new Event('resize'));
};
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.evaluate(sinSufijo, RUN); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const persona = async (nombre, extra = {}) => { const email = `${nombre.toLowerCase().replace(' ', '.')}.pv${RUN}@formas.ar`, r = await llamar('POST', '/users', { email, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id }; };
const abrir = async (u, ancho = 1440, alto = 800, extra = {}) => {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  return [ctx, p];
};
const entra = async (p, donde) => { const n = await p.evaluate(() => { const c = document.querySelector('.content') ?? document.documentElement; return Math.max(c.scrollWidth - c.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth); }); assert.ok(n <= 1, `${donde}: se sale ${n} px`); };

let ana, beto, afuera, eq, otro, pedido, negocio, numero;
test.after(async () => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}'`); await navegador?.close(); });

test('preparar un equipo con pedidos entregados', opciones, async () => {
  [ana, beto, afuera] = await Promise.all([persona('Ana Ruiz', { role: 'admin', profile: 'admin', direccion: true }), persona('Beto Sosa'), persona('Dani Paz', { role: 'admin', profile: 'admin' })]);
  eq = (await llamar('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id], dia: diaSemana(sumarDias(hoy, 1)) || 1, hora: '10:00' })).id;
  otro = (await llamar('POST', '/eos/equipos', { nombre: `Ventas ${RUN}`, lider_id: ana.id, padre_id: eq, miembros: [ana.id], dia: 3, hora: '10:00' })).id;
  const empresa = (await llamar('POST', '/records/company', { props: { name: `Bodega Las Acacias ${RUN}`, domain: `acacias-${RUN}.com`, hubspot_owner_id: ana.id } }, ana)).id;
  negocio = (await llamar('POST', '/records/deal', { props: { dealname: `Bodega Las Acacias, kits de fin de año ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', amount: 4800000, hubspot_owner_id: ana.id }, associations: [empresa] }, ana)).id;
  pedido = (await llamar('POST', '/records/order', { props: { hs_order_name: `Bodega Las Acacias, 300 termos ${RUN}`, pdv_finnegans: '90417', hs_total_price: 3650000, hubspot_owner_id: ana.id }, associations: [empresa] }, ana)).id;
  const s = semanasCerradas(hoy)[0], filas = [['Clínica del Parque, mochilas', 3, 1, 1900000], ['Estudio Norte, cuadernos', 2, 1, 640000], ['Textil Andina, remeras', 1, 1, 2750000], ['Hotel Mirador, vasos', 4, 4, 880000], ['Logística Sur, camperas', 0, 2, 5100000]];
  for (const [n, e, p, monto] of filas) {
    const id = (await llamar('POST', '/records/order', { props: { hs_order_name: `${n} ${RUN}`, hs_pipeline_stage: '1237498998', fecha_de_entrega: sumarDias(s, p), entregado_el: sumarDias(s, e), hs_total_price: monto, hubspot_owner_id: ana.id } }, ana)).id;
    enLaBase(`UPDATE records SET props = json_set(props, '$.entregado_el', '${sumarDias(s, e)}') WHERE id = ${id}`);
  }
  numero = (await llamar('POST', `/eos/equipos/${eq}/numeros`, { fuente: 'entregas_a_tiempo', nombre: 'Entregas a tiempo', meta: 90, duenio_id: beto.id }, ana)).id;
});

const PNG = async (p) => Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 480; c.height = 320; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 480, 320); g.addColorStop(0, '#3b6ea8'); g.addColorStop(1, '#16324f'); x.fillStyle = g; x.fillRect(0, 0, 480, 320); x.fillStyle = '#e9eef4'; x.fillRect(190, 60, 100, 210); x.fillStyle = '#c7d2de'; x.fillRect(200, 40, 80, 30); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
const pegar = (campo, texto) => campo.evaluate((n, t) => { const d = new DataTransfer(); d.setData('text/plain', t); n.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, texto);

test('con «/» se busca mientras se escribe, y un link y una foto quedan al lado', opciones, async () => {
  const [ctx, p] = await abrir(ana);
  await p.goto(`${CRM}/eos?e=${eq}&t=asuntos`);
  const campo = p.getByRole('combobox', { name: 'Sumar un asunto' });
  await campo.click();
  await campo.pressSequentially('Se atrasa /acacias');
  const lista = p.getByRole('listbox', { name: 'Qué vincular' });
  await lista.getByRole('option', { name: TERMOS }).waitFor();
  assert.match(await lista.getByRole('option', { name: TERMOS }).textContent(), /PDV 90417/);
  await foto(p, '01-buscar-con-barra');
  // Escape cierra sin perder lo escrito, y seguir escribiendo vuelve a buscar.
  await campo.press('Escape'); await lista.waitFor({ state: 'hidden' });
  assert.equal(await campo.inputValue(), 'Se atrasa /acacias');
  await campo.pressSequentially(`, 300 termos ${RUN}`);
  await lista.getByRole('option', { name: TERMOS }).waitFor();
  await campo.press('Enter');
  assert.equal(await campo.inputValue(), `Se atrasa Bodega Las Acacias, 300 termos ${RUN}`);
  await pegar(campo, 'https://docs.google.com/spreadsheets/d/abc123/edit');
  const nombre = p.getByRole('textbox', { name: 'Nombre del link' });
  assert.equal(await nombre.inputValue(), 'Planilla de Google');
  await nombre.fill('Plan de entregas');
  await p.locator('.eq-agregar input[type=file]').first().setInputFiles({ name: 'termo.png', mimeType: 'image/png', buffer: await PNG(p) });
  await p.locator('.eq-agregar .eq-v', { hasText: 'termo.png' }).waitFor();
  await foto(p, '02-antes-de-agregar');
  await p.locator('.eq-agregar').first().getByRole('button', { name: 'Agregar', exact: true }).click();
  const fila = p.locator('.eq-it:not(.eq-agregar)', { hasText: 'Se atrasa Bodega' });
  await fila.locator('.eq-v', { hasText: 'termo.png' }).waitFor();
  assert.match(await fila.locator('.eq-v').first().textContent(), /PDV 90417/, 'el título ya dice cuál es: muestra sus datos');
  assert.equal(await fila.locator('.eq-v a').first().getAttribute('href'), `/orders/${pedido}`);
  assert.equal(await campo.inputValue(), '');
  // Lo que no se encuentra no traba: Enter lo anota como está.
  await campo.pressSequentially('Revisar /zzzz');
  await lista.getByText('No hay nada con «zzzz»').waitFor();
  await campo.press('Enter');
  await p.locator('.eq-it', { hasText: 'Revisar /zzzz' }).waitFor();
  p.once('dialog', (d) => d.accept());
  await p.locator('.eq-it', { hasText: 'Revisar /zzzz' }).getByRole('button', { name: /^Borrar/ }).click();
  await p.locator('.eq-it', { hasText: 'Revisar /zzzz' }).waitFor({ state: 'detached' });
  await entra(p, 'asuntos');
  await ctx.close();
});

test('en algo ya anotado se suma y se saca, y en un uno a uno también', opciones, async () => {
  await llamar('POST', `/eos/equipos/${eq}/uno`, { titulo: 'Cómo seguimos con los kits', a_id: ana.id, b_id: beto.id }, ana);
  const [ctx, p] = await abrir(ana);
  await p.goto(`${CRM}/eos?e=${eq}&t=asuntos`);
  const fila = p.locator('.eq-it', { hasText: 'Cómo seguimos con los kits' });
  await fila.getByRole('button', { name: 'Vincular' }).click();
  const campo = p.getByRole('combobox', { name: /^Buscá un pedido/ });
  await campo.fill('kits de fin');
  await p.getByRole('option', { name: KITS }).click();
  await p.locator('.eq-editar .eq-v', { hasText: 'kits de fin' }).waitFor();
  await foto(p, '03-vincular-algo-anotado');
  await p.getByRole('button', { name: 'Listo' }).click();
  assert.equal(await fila.locator('.eq-v a').getAttribute('href'), `/deals/${negocio}`);
  await fila.getByRole('button', { name: 'Vincular' }).click();
  await p.locator('.eq-editar').getByRole('button', { name: /^Sacar/ }).click();
  await p.locator('.eq-editar .eq-v').waitFor({ state: 'detached' });
  await ctx.close();
  // Beto participa, pero el pedido no es suyo: ve el nombre y no entra.
  const [cb, b] = await abrir(beto);
  await b.goto(`${CRM}/eos?e=${eq}&t=asuntos`);
  const suya = b.locator('.eq-it', { hasText: 'Se atrasa Bodega' });
  await suya.locator('.eq-v.no', { hasText: '300 termos' }).waitFor();
  assert.equal(await suya.locator('a[href^="/orders/"]').count(), 0);
  await cb.close();
});

test('desde un pedido se lleva a la reunión, y lo ve solo quien participa', opciones, async () => {
  const [ctx, p] = await abrir(ana);
  await p.goto(`${CRM}/orders/${pedido}`);
  await p.locator('.eq-hay', { hasText: 'Se atrasa Bodega' }).waitFor();
  await p.getByRole('button', { name: 'Llevar a la reunión' }).click();
  await p.getByRole('textbox', { name: 'Qué hay que resolver' }).fill('El cliente pide adelantar los termos');
  await foto(p, '04-llevar-desde-un-pedido');
  await p.getByRole('button', { name: 'Llevar', exact: true }).click();
  await p.locator('.eq-hay', { hasText: 'El cliente pide adelantar' }).waitFor();
  await foto(p, '05-pedido-en-eos');
  await ctx.close();
  const [ca, a] = await abrir(afuera);
  await a.goto(`${CRM}/orders/${pedido}`);
  await a.getByText('Acerca de este pedido').waitFor();
  await a.waitForTimeout(600);
  assert.equal(await a.getByRole('button', { name: 'Llevar a la reunión' }).count() + await a.locator('.eq-hay').count(), 0);
  await ca.close();
});

test('tocar un número muestra los pedidos que hay detrás, primero los que llegaron tarde', opciones, async () => {
  const [ctx, p] = await abrir(ana, 1366, 768);
  await p.goto(`${CRM}/eos?e=${eq}`);
  await p.getByRole('button', { name: 'Entregas a tiempo' }).click();
  const tabla = p.locator('.eq-detras tbody tr');
  await tabla.filter({ hasText: `Clínica del Parque, mochilas ${RUN}` }).waitFor();
  assert.match(await tabla.first().textContent(), /Clínica del Parque|Estudio Norte/);
  assert.equal(await tabla.filter({ has: p.getByRole('img', { name: 'Llegó tarde' }) }).filter({ hasText: RUN }).count(), 2);
  await entra(p, 'detrás de un número');
  await foto(p, '06-detras-de-un-numero');
  await ctx.close();
});

test('en la reunión, el asunto muestra sus fichas y sus fotos, y el to-do se lleva el vínculo', opciones, async () => {
  const r = await llamar('POST', `/eos/equipos/${eq}/reunion`, { modo: 'aca', auto: false }, ana), id = r.id ?? r.reunion?.id, t = await llamar('GET', `/eos/equipos/${eq}`, undefined, ana);
  await llamar('PATCH', `/eos/reuniones/${id ?? t.reunion.id}`, { paso: 5, de: 0 }, ana);
  const a = t.asuntos.find((x) => x.titulo.startsWith('Se atrasa'));
  await llamar('PATCH', `/eos/reuniones/${id ?? t.reunion.id}`, { asunto_id: a.id }, ana);
  await llamar('POST', `/eos/equipos/${eq}/todos`, { titulo: 'Avisarle la fecha nueva al cliente', duenio_id: ana.id, asunto_id: a.id }, ana);
  const [ctx, p] = await abrir(ana, 1366, 768);
  await p.goto(`${CRM}/eos?e=${eq}&t=reunion`);
  await p.locator('.eq-cartel').click({ timeout: 4000 }).catch(() => undefined);
  await p.locator('.eq-ficha', { hasText: 'PDV 90417' }).waitFor();
  await p.locator('.eq-fotos img').waitFor();
  assert.ok(await p.locator('.eq-fotos img').evaluate((n) => n.decode().then(() => n.naturalWidth > 0)));
  assert.equal(await p.locator('.eq-ficha a', { hasText: '300 termos' }).getAttribute('target'), '_blank', 'en la reunión se abre aparte');
  const todo = p.locator('.eq-it', { hasText: 'Avisarle la fecha nueva' });
  assert.equal((await llamar('GET', `/eos/equipos/${eq}`, undefined, ana)).todos[0].vinculos.length, 3);
  assert.equal(await todo.locator('.eq-v').count(), 0, 'debajo del asunto no se repiten');
  await entra(p, 'reunión');
  await foto(p, '07-reunion-asunto');
  await ctx.close();
});

test('en el celular y en el Inicio', opciones, async () => {
  const [ctx, p] = await abrir(ana, 390, 844, { isMobile: true, hasTouch: true });
  await p.goto(`${CRM}/eos?e=${eq}&t=todos`);
  await p.locator('.eq-it', { hasText: 'Avisarle la fecha nueva' }).locator('.eq-v').first().waitFor();
  await p.getByRole('combobox', { name: /^Agregar un to-do/ }).fill('Llamar por /acacias');
  await p.getByRole('option', { name: TERMOS }).waitFor();
  await entra(p, 'celular');
  await foto(p, '08-celular');
  await ctx.close();
  const [ci, i] = await abrir(ana);
  await i.goto(CRM);
  await i.getByRole('button', { name: /^EOS/ }).or(i.getByRole('tab', { name: /^EOS/ })).first().click();
  await i.locator('.eq-it', { hasText: 'Avisarle la fecha nueva' }).locator('.eq-v').first().waitFor();
  const campo = i.getByRole('combobox', { name: 'Qué hay que resolver' });
  await campo.fill('Cerrar /kits de fin');
  await i.getByRole('option', { name: KITS }).click();
  await i.locator('.eq-agregar .eq-v', { hasText: 'kits de fin' }).waitFor();
  await foto(i, '09-inicio');
  await ci.close();
});
