// Prueba de PANTALLA de la pestaña EOS del Inicio (docs/EOS.md, «Lo de cada uno»): quién la ve, que el Inicio abra como siempre, el
// numerito de lo que falta, cargar un número, pasar algo a los recordatorios, agendar un uno a uno y anotar algo para la reunión.
// Google Calendar está simulado en el puerto 8799 (las claves de .dev.vars las genera `node test/gmail-dev-vars.mjs`).
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, diaSemana, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', { CAPTURAS } = process.env;
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
if (chromium) try { navegador = await chromium.launch({ env: { ...process.env, LANGUAGE: 'es_AR', LC_ALL: 'es_AR.UTF-8' } }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36), hoy = diaAr(Date.now());
async function llamar(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sinSufijo = (run) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, ''); };
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.evaluate(sinSufijo, RUN); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const persona = async (nombre, extra = {}) => { const email = `${nombre.toLowerCase().replace(' ', '.')}.ini${RUN}@formas.ar`, r = await llamar('POST', '/users', { email, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id, nombre }; };
const abrir = async (u, ancho = 1440, alto = 800, extra = {}) => {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  return [ctx, p];
};
// Nada se sale de la pantalla a lo ancho.
const entra = async (p, donde) => { const [a, b] = await p.evaluate(() => { const c = document.querySelector('.content') ?? document.documentElement; return [Math.max(c.scrollWidth - c.clientWidth, 0), Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, 0)]; }); assert.ok(a <= 1 && b <= 1, `${donde}: se sale ${a}/${b} px`); };

let dire, beto, caro, otra, dir, ventas, servidor, hayGoogle;
const creados = [];
test.before(async () => {
  servidor = http.createServer(async (req, res) => {
    let body = '';
    for await (const x of req) body += x;
    res.setHeader('content-type', 'application/json');
    const de = /^Bearer tok:([^:]+):/.exec(req.headers.authorization ?? '')?.[1];
    if (req.url === '/token') { const c = JSON.parse(Buffer.from(new URLSearchParams(body).get('assertion').split('.')[1], 'base64url').toString()); return res.end(JSON.stringify({ access_token: `tok:${c.sub}:${c.scope}`, expires_in: 3600 })); }
    if (req.url.startsWith('/calendar/')) {
      if (req.method === 'GET') return res.end('{"items":[]}');
      creados.push({ de, ...JSON.parse(body) });
      return res.end(JSON.stringify({ id: `ev${RUN}${creados.length}`, htmlLink: 'https://calendar.google.com/event?eid=1' }));
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => servidor.listen(8799, r));
});
test.after(async () => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}'`); await navegador?.close(); servidor?.close(); });

test('preparar dos equipos con datos', opciones, async () => {
  [dire, beto, caro, otra] = [await persona('Ana Ruiz', { role: 'admin', profile: 'admin', direccion: true }), await persona('Beto Sosa'), await persona('Caro Vega', { profile: 'produccion' }), await persona('Dani Paz')];
  enLaBase(`UPDATE users SET direccion = 1 WHERE id = ${dire.id}`);
  const tk = (await llamar('POST', '/tokens', { name: `EOS inicio ${RUN}`, source: 'api' })).token;
  hayGoogle = (await (await fetch(`${CRM}/hooks/avisos`, { headers: { authorization: `Bearer ${tk}` } })).json()).has_credentials;
  // Las dos reuniones son hoy: lo que vence hoy cuenta para el numerito.
  dir = (await llamar('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: dire.id, miembros: [dire.id, beto.id, caro.id], dia: diaSemana(hoy), hora: '18:00' })).id;
  ventas = (await llamar('POST', '/eos/equipos', { nombre: `Ventas online ${RUN}`, lider_id: beto.id, miembros: [beto.id, dire.id], dia: diaSemana(hoy), hora: '19:30', padre_id: dir, pregunta: '¿Qué te está trabando?' })).id;
  const semanas = semanasCerradas(hoy);
  const num = async (equipo, nombre, duenio, meta, valores, extra = {}) => {
    const { id } = await llamar('POST', `/eos/equipos/${equipo}/numeros`, { nombre, duenio_id: duenio.id, meta, ...extra }, equipo === dir ? dire : beto);
    enLaBase(valores.map((v, i) => (v == null ? '' : `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${id}, '${semanas[i]}', ${v}, '${new Date().toISOString()}');`)).join(''));
    return id;
  };
  await num(dir, 'Ventas de la semana', beto, 18000000, [16200000, 19400000, 21000000, 17500000, 18800000], { unidad: 'pesos' });
  await num(dir, 'Reuniones con clientes', beto, 8, [null, 9, 7, 8, 10]);
  const entregas = await num(dir, 'Entregas a tiempo', caro, 95, [91, 94, 96, 97, 95], { unidad: 'pct' });
  await num(dir, 'Reclamos abiertos', caro, 4, [3, 5, 4, 2, 3], { regla: 'max' });
  await num(dir, 'Cobranza a 30 días', dire, 60000000, [66000000, 61000000, 58000000, 63000000, 62000000], { unidad: 'pesos' });
  await num(ventas, 'Pedidos de la tienda', beto, 30, [34, 31, 28, 36, 33]);
  const vence = sumarDias(hoy, 60);
  await llamar('POST', `/eos/equipos/${dir}/rocas`, { titulo: 'Tablero de compras andando', duenio_id: beto.id, vence, hitos: [{ titulo: 'Definir los datos', vence: hoy }, { titulo: 'Probarlo un mes', vence }] }, dire);
  await llamar('POST', `/eos/equipos/${dir}/rocas`, { titulo: 'Llegar al 97 % de entregas a tiempo', duenio_id: caro.id, empresa: true, vence, numero_id: entregas, num_desde: 90, num_meta: 97 }, dire);
  await llamar('POST', `/eos/equipos/${dir}/rocas`, { titulo: 'Catálogo nuevo publicado', duenio_id: dire.id, empresa: true, vence, hitos: [{ titulo: 'Elegir las líneas', vence: sumarDias(hoy, 12) }] }, dire);
  for (const [u, titulo, d] of [[beto, 'Pedir precio a dos proveedores nuevos', hoy], [beto, 'Actualizar la lista de precios', sumarDias(hoy, 9)], [caro, 'Pasar el listado de entregas demoradas', hoy], [dire, 'Confirmar el lugar de la capacitación', hoy]]) await llamar('POST', `/eos/equipos/${dir}/todos`, { titulo, duenio_id: u.id, vence: d }, dire);
  await llamar('POST', `/eos/equipos/${dir}/uno`, { titulo: 'Ordenar el pase de ventas a producción', a_id: beto.id, b_id: caro.id }, dire);
  enLaBase(`UPDATE eos_uno SET created_at = '${new Date(Date.now() - 16 * 864e5).toISOString()}' WHERE equipo_id = ${dir}`);
});

test('la pestaña aparece solo para quien participa, y el Inicio abre como siempre', opciones, async () => {
  const [ctx, p] = await abrir(otra);
  try {
    await p.goto(`${CRM}/?eos=1`);
    await p.locator('.page-head h1').waitFor();
    assert.equal(await p.locator('.inicio-pestanas').count(), 0, 'quien no participa no ve nada, ni con el link');
  } finally { await ctx.close(); }
  const [c2, q] = await abrir(dire);
  try {
    await q.goto(`${CRM}/`);
    await q.getByRole('tab', { name: /^EOS/ }).locator('.inicio-falta', { hasText: '1' }).waitFor();
    assert.deepEqual(await q.locator('.inicio-pestanas [role=tab]').evaluateAll((xs) => xs.map((x) => [x.firstChild.textContent, x.getAttribute('aria-selected')])), [['Comercial', 'true'], ['Producción y entregas', 'false'], ['EOS', 'false']]);
    await q.getByRole('tab', { name: /^EOS/ }).click();
    await q.getByText('Confirmar el lugar de la capacitación').waitFor();
    assert.equal(await q.locator('.eq-panel', { hasText: 'Cómo viene cada equipo' }).locator('tbody tr').getByRole('link').count(), 2);
    await entra(q, 'Dirección');
    await foto(q, '01-direccion');
    await q.getByRole('tab', { name: 'Comercial' }).click();
    await q.waitForURL((u) => !u.searchParams.has('eos'));
    await q.goto(`${CRM}/`);
    assert.equal(await q.getByRole('tab', { name: 'Comercial' }).getAttribute('aria-selected'), 'true', 'EOS no queda recordado');
  } finally { await c2.close(); }
});

test('su parte: cargar el número, marcar lo hecho, pasar algo a sus recordatorios y contestar la pregunta', opciones, async () => {
  const [ctx, p] = await abrir(beto, 1440, CAPTURAS ? 1160 : 800);
  try {
    await p.goto(`${CRM}/`);
    const falta = p.getByRole('tab', { name: /^EOS/ }).locator('.inicio-falta');
    await falta.filter({ hasText: '3' }).waitFor();   // un número, un to-do y un hito
    await foto(p, '02-inicio-como-siempre');
    await p.getByRole('tab', { name: /^EOS/ }).click();
    const suya = p.locator('.eq-panel', { hasText: `Tu parte para Dirección` });
    await suya.getByText('Faltan 3').waitFor();
    await foto(p, '03-comercial');
    await entra(p, 'Comercial');
    await suya.getByLabel(/^Reuniones con clientes, semana/).fill('9');
    await suya.getByRole('button', { name: 'Cargar' }).click();
    await suya.getByText('Faltan 2').waitFor();
    await suya.getByRole('button', { name: /^Definir los datos: marcar hecho/ }).click();
    await suya.getByText('Falta 1').waitFor();
    await falta.filter({ hasText: '1' }).waitFor();
    // Un to-do pasa a sus Tareas; otra vez, sale.
    const renglon = suya.locator('.eq-it', { hasText: 'Actualizar la lista' });
    await renglon.getByRole('button', { name: /A mis recordatorios/ }).click();
    await renglon.getByText('En tus tareas').waitFor();
    const { results } = await llamar('GET', '/tasks?limit=50', undefined, beto);
    assert.equal(results.filter((x) => x.subject === 'Actualizar la lista de precios').length, 1);
    await suya.getByRole('button', { name: /^Pedir precio.*marcar hecho$/ }).click();
    await suya.getByText('Lista', { exact: true }).waitFor();
    await falta.waitFor({ state: 'detached' });
    // La pregunta del otro equipo.
    const otraParte = p.locator('.eq-panel', { hasText: 'Tu parte para Ventas online' });
    await otraParte.getByPlaceholder('Opcional. Queda en Asuntos').fill('Faltan fotos de tres productos');
    await p.keyboard.press('Enter');
    await otraParte.getByText('En Asuntos').waitFor();
    assert.equal((await llamar('GET', `/eos/equipos/${ventas}`, undefined, beto)).asuntos.find((a) => a.titulo.startsWith('Faltan fotos')).origen, 'pregunta');
    // Anotar algo, eligiendo para qué reunión.
    const anotar = p.locator('.eq-panel', { hasText: 'Anotar algo' });
    await anotar.getByLabel('Para qué reunión').click();
    await p.getByRole('option', { name: 'Ventas online' }).click();
    await anotar.getByRole('button', { name: 'Titular' }).click();
    await anotar.getByPlaceholder('En una línea').fill('Un cliente pidió el catálogo entero');
    await p.keyboard.press('Enter');
    await p.getByText('Quedó en Titulares, en Ventas online').waitFor();
    assert.equal((await llamar('GET', `/eos/equipos/${ventas}`, undefined, beto)).titulares.at(-1).texto, 'Un cliente pidió el catálogo entero');
    await foto(p, '04-todo-listo');
    // Una roca lleva a esa roca, no a la primera.
    await p.locator('.eq-panel', { hasText: 'Tus rocas' }).getByRole('link', { name: 'Tablero de compras andando' }).click();
    await p.locator('.eq-panel h2', { hasText: 'Tablero de compras andando' }).waitFor();
  } finally { await ctx.close(); }
});

test('un uno a uno con tarjeta amarilla se agenda en un rato libre de los dos', opciones, async (t) => {
  if (!hayGoogle) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba'); return; }
  const [ctx, p] = await abrir(caro, 1366, CAPTURAS ? 980 : 768);
  try {
    await p.goto(`${CRM}/?eos=1`);
    const uno = p.locator('.eq-panel', { hasText: 'Tus uno a uno' });
    await uno.getByRole('img', { name: 'Tarjeta amarilla' }).waitFor();
    await uno.getByRole('button', { name: 'Agendar' }).click();
    const horario = uno.locator('.eq-horarios').getByRole('button', { name: /^(lun|mar|mié|jue|vie) \d/ }).first();
    await horario.waitFor();
    assert.equal(creados.length, 0, 'nada se agenda sin elegir');
    await foto(p, '05-produccion-agendar');
    await entra(p, 'Agendar');
    const dice = (await horario.textContent()).trim();
    await horario.click();
    await uno.getByRole('link', { name: dice }).waitFor();
    assert.deepEqual([creados.length, creados[0].de, creados[0].attendees], [1, caro.email, [{ email: beto.email }]]);
    await foto(p, '06-agendado');
  } finally { await ctx.close(); }
});

test('en el celular entra, y en «Antes de empezar» se ve quién llegó con su parte lista', opciones, async () => {
  const [ctx, p] = await abrir(caro, 390, 844, { isMobile: true, hasTouch: true });
  try {
    await p.goto(`${CRM}/?eos=1`);
    await p.getByText('Pasar el listado de entregas demoradas').waitFor();
    await entra(p, 'Celular');
    await foto(p, '07-celular');
  } finally { await ctx.close(); }
  const [c2, q] = await abrir(dire, 1366, 650);
  try {
    await q.goto(`${CRM}/eos?e=${dir}&t=reunion`);
    await q.locator('.eq-it', { hasText: 'Beto Sosa' }).getByRole('img', { name: 'Llegó con su parte lista' }).waitFor();
    await q.locator('.eq-it', { hasText: 'Caro Vega' }).getByText('Falta 1').waitFor();
    await entra(q, 'Antes de empezar');
    await foto(q, '08-antes-de-empezar');
  } finally { await c2.close(); }
});
