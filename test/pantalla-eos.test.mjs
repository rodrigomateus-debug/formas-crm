// Prueba de PANTALLA de EOS (docs/EOS.md): quién lo ve en el menú, armar un equipo, cargar un número, la reunión que avanza sola con
// su título grande y se graba, resolver un asunto, el repaso de Claude y la nota desde el celular, que nadie ve hasta que cargaron todos.
// El micrófono es el de mentira de Chromium, y ElevenLabs y Claude están simulados en el puerto 8797.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso (y LOGO=<archivo png> carga ese logo en el menú). Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, diaSemana, horaAr, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const { CAPTURAS, LOGO } = process.env;
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], env: { ...process.env, LANGUAGE: 'es_AR', LC_ALL: 'es_AR.UTF-8' } }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36), hoy = diaAr(Date.now()), MIN = 60_000;
async function llamar(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
// En las capturas, los nombres sin el sufijo de la corrida.
const sinSufijo = (run) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, ''); };
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.evaluate(sinSufijo, RUN); await p.evaluate(() => document.querySelectorAll('option').forEach((o) => { if (/^Fake/.test(o.textContent)) o.textContent = 'Micrófono de la notebook'; })); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const persona = async (n, extra = {}) => { const email = `${n.toLowerCase()}.eos${RUN}@formas.ar`; const r = await llamar('POST', '/users', { email, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id, nombre: n }; };
const abrir = async (u, ancho = 1440, alto = 800, extra = {}) => {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.on('dialog', (d) => d.accept());
  return [ctx, p];
};
// Nada se sale de la pantalla a lo ancho (las tablas se corren adentro de su recuadro).
const entra = async (p, donde) => { const [a, b] = await p.evaluate(() => { const c = document.querySelector('.content') ?? document.documentElement; return [Math.max(c.scrollWidth, document.documentElement.scrollWidth), Math.max(c.clientWidth, document.documentElement.clientWidth)]; }); assert.ok(a <= b + 1, `${donde}: se sale a lo ancho (${a} > ${b})`); };
let ana, beto, caro, dani, otro, eq, shop, servidor;

// Lo que «se habló», inventado: ElevenLabs lo devuelve igual mande lo que mande el micrófono, y Claude propone sobre eso.
const HABLADO = [
  ['a', 'El aviso de las diez lo armo yo, pero alguien les tiene que contar a los clientes que cambia.'], ['b', 'Sí, a los más grandes habría que llamarlos.'],
  ['c', 'Lo de abrir los sábados en temporada lo dejamos para la próxima, hoy no llegamos.'], ['a', 'Dale. Y el pase a producción lo vemos vos y yo aparte.'],
  ['b', 'Los reclamos abiertos son cinco, no tres: entraron dos el viernes.'], ['c', 'Entonces lo de los proveedores te lo paso el quince.'],
];
const proponer = (dice) => {
  const id = (nombre) => Number(dice.match(new RegExp(`^- (\\d+)[.,] ${nombre}`, 'm'))?.[1] ?? 0), [a, b] = ['Ana Ruiz', 'Beto Sosa'].map(id);
  return {
    voces: [{ voz: '1A', persona_id: a }, { voz: '1B', persona_id: b }],
    definir: [
      { tipo: 'todo', titulo: 'Llamar a los clientes grandes por el aviso nuevo', detalle: 'Quedaron en avisarles, pero nadie dijo quién lo hace.', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [0, 1] },
      { tipo: 'asunto', titulo: 'Abrir los sábados en temporada', detalle: 'Lo dejaron para la próxima y no quedó anotado.', persona_id: 0, otra_persona_id: 0, vence: '', lineas: [2] },
      { tipo: 'uno', titulo: 'Cómo pasar los pedidos a producción', detalle: 'Quedaron en verlo aparte.', persona_id: a, otra_persona_id: b, vence: '', lineas: [3] },
    ],
    corregir: [
      { cosa: 'numero', id: id('Reclamos abiertos'), campo: 'valor', valor: '5', detalle: 'En la reunión dijeron que son cinco y en el tablero hay 3.', lineas: [4] },
      { cosa: 'todo', id: id('Pasar el listado de entregas'), campo: 'vence', valor: sumarDias(hoy, 15), detalle: 'Dijeron el quince y quedó para antes.', lineas: [5] },
    ],
    quedo: [{ texto: 'Un solo aviso por día, a las 10', lineas: [0] }, { texto: 'Beto arma el aviso', lineas: [0] }],
  };
};
test.before(async () => {
  servidor = http.createServer(async (req, res) => {
    const partes = [];
    for await (const x of req) partes.push(x);
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/speech-to-text')) {
      let t = 0;
      return res.end(JSON.stringify({ transcription_id: 'tr', words: HABLADO.flatMap(([voz, dice]) => dice.split(' ').map((text) => ({ text, start: (t += 0.4), end: t + 0.3, type: 'word', speaker_id: `speaker_${'abc'.indexOf(voz)}` }))) }));
    }
    const p = JSON.parse(Buffer.concat(partes).toString() || '{}');
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(proponer(p.messages?.[0].content ?? '')) }] }));
  });
  await new Promise((z) => servidor.listen(8797, z));
});

test.after(async () => {
  if (LOGO) await llamar('PUT', '/eos/logo', { data: null });
  enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}'`);
  await navegador?.close();
  servidor?.close();
});

test('preparar un equipo con datos', opciones, async () => {
  [ana, beto, caro, dani] = [await persona('Ana.Ruiz'), await persona('Beto.Sosa'), await persona('Caro.Vega'), await persona('Dani.Paz')];
  for (const [u, n] of [[ana, 'Ana Ruiz'], [beto, 'Beto Sosa'], [caro, 'Caro Vega'], [dani, 'Dani Paz']]) { enLaBase(`UPDATE users SET name = '${n} ${RUN}' WHERE id = ${u.id}`); u.nombre = n; }
  otro = await persona('Otro', { role: 'admin', profile: 'admin' });
  if (LOGO) await llamar('PUT', '/eos/logo', { data: `data:image/png;base64,${readFileSync(LOGO).toString('base64')}` });
  const hace8 = Date.now() - 8 * MIN, tarde = diaAr(hace8) === hoy;
  eq = (await llamar('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id, caro.id, dani.id], dia: diaSemana(hoy), hora: tarde ? horaAr(hace8) : '00:00' })).id;
  shop = (await llamar('POST', '/eos/equipos', { nombre: `Ventas online ${RUN}`, lider_id: ana.id, miembros: [ana.id, caro.id], dia: 3, hora: '11:00', padre_id: eq })).id;
  const semanas = semanasCerradas(hoy);
  const num = async (nombre, duenio, meta, valores, extra = {}) => {
    const { id } = await llamar('POST', `/eos/equipos/${eq}/numeros`, { nombre, duenio_id: duenio.id, meta, ...extra }, ana);
    enLaBase(valores.map((v, i) => (v == null ? '' : `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${id}, '${semanas[i]}', ${v}, '${new Date().toISOString()}');`)).join(''));
    return id;
  };
  await num('Pedidos nuevos', beto, 30, [34, 31, 28, 36, 33, 30, 29, 35, 32, 31, 27, 30, 33]);
  await num('Ventas de la semana', beto, 18000000, [16200000, 19400000, 21000000, 17500000, 18800000, 20100000, 18300000, 16900000, 19000000, 22000000, 18100000, 17800000, 19900000], { unidad: 'pesos' });
  const entregas = await num('Entregas a tiempo', caro, 95, [91, 94, 96, 97, 95, 93, 96, 98, 95, 92, 96, 97, 95], { unidad: 'pct' });
  await num('Reclamos abiertos', caro, 4, [3, 5, 4, 2, 3, 6, 4, 3, 2, 4, 5, 3, 2], { regla: 'max' });
  await num('Reuniones con clientes', ana, 8, [null, 9, 7, 8, 10, 8, 6, 9, 8, 11, 8, 7, 9]);
  enLaBase(`UPDATE eos_numeros SET fuente = CASE nombre WHEN 'Pedidos nuevos' THEN 'pedidos_nuevos' ELSE 'ventas_semana' END WHERE equipo_id = ${eq} AND nombre IN ('Pedidos nuevos', 'Ventas de la semana')`);   // con las 13 semanas ya guardadas, no se recalculan
  const vence = sumarDias(hoy, 60);
  await llamar('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'Catálogo nuevo publicado', hecha_cuando: 'Está en la tienda, con fotos y precios de todas las líneas.', duenio_id: ana.id, empresa: true, vence, hitos: [{ titulo: 'Elegir las líneas', vence: sumarDias(hoy, 5) }, { titulo: 'Sacar las fotos', vence: sumarDias(hoy, 25) }, { titulo: 'Publicarlo', vence }] }, ana);
  await llamar('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'Llegar al 97 % de entregas a tiempo', duenio_id: caro.id, empresa: true, vence, numero_id: entregas, num_desde: 90, num_meta: 97 }, ana);
  await llamar('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'Tablero de compras andando', duenio_id: beto.id, vence, hitos: [{ titulo: 'Definir los datos', vence: sumarDias(hoy, -3) }, { titulo: 'Probarlo un mes', vence }] }, ana);
  for (const [u, titulo] of [[caro, 'Los bocetos tardan en aprobarse'], [beto, 'Falta stock de botellas térmicas'], [ana, 'Quién atiende los pedidos chicos']]) await llamar('POST', `/eos/equipos/${eq}/asuntos`, { titulo }, u);
  const { asuntos } = await llamar('GET', `/eos/equipos/${eq}`, undefined, ana);
  for (const u of [ana, beto]) await llamar('PUT', `/eos/asuntos/${asuntos.find((a) => a.titulo.startsWith('Los bocetos')).id}/voto`, { voto: true }, u);
  await llamar('PUT', `/eos/asuntos/${asuntos.find((a) => a.titulo.startsWith('Falta stock')).id}/voto`, { voto: true }, caro);
  for (const [u, titulo] of [[beto, 'Pedir precio a dos proveedores nuevos'], [caro, 'Pasar el listado de entregas demoradas'], [ana, 'Confirmar el lugar de la capacitación']]) await llamar('POST', `/eos/equipos/${eq}/todos`, { titulo, duenio_id: u.id }, ana);
  await llamar('POST', `/eos/equipos/${eq}/uno`, { titulo: 'Ordenar el pase de ventas a producción', a_id: beto.id, b_id: caro.id }, ana);
  enLaBase(`UPDATE eos_uno SET created_at = '${new Date(Date.now() - 16 * 864e5).toISOString()}' WHERE equipo_id = ${eq}`);
  await llamar('POST', `/eos/equipos/${eq}/titulares`, { tipo: 'titular', texto: 'Un cliente grande renovó por todo el año' }, beto);
  await llamar('POST', `/eos/equipos/${eq}/titulares`, { tipo: 'noticia', texto: 'Terminé el curso de fotografía' }, caro);
  await llamar('POST', `/eos/equipos/${eq}/titulares`, { tipo: 'reconocimiento', texto: 'resolvió una entrega complicada en el día', para_id: caro.id }, ana);
});

test('EOS está en el menú solo para quien participa, y se cambia de equipo arriba', opciones, async () => {
  const [ctx, p] = await abrir(otro);
  try {
    await p.goto(`${CRM}/`);
    await p.locator('.sidebar .nav-link').first().waitFor();
    assert.equal(await p.locator('.nav-eos').count(), 0, 'otro administrador no lo ve');
    await p.goto(`${CRM}/eos?e=${eq}`);
    await p.getByText('Todavía no participás').waitFor();
  } finally { await ctx.close(); }
  const [c2, q] = await abrir(ana);
  try {
    await q.goto(`${CRM}/`);
    await q.locator('.nav-eos').click();
    await q.locator('.eq-tablero').waitFor();
    assert.equal(await q.locator('.eq-tablero tbody tr').count(), 5);
    await foto(q, '01-tablero');
    // Cada pestaña lleva su ícono, y los números que se cargan solos se distinguen (docs/EOS.md, «Íconos»).
    assert.equal(await q.locator('.eq-tabs .tab > svg').count(), await q.locator('.eq-tabs .tab').count());
    assert.equal(await q.locator('.eq-tablero').getByRole('img', { name: 'Se carga solo' }).count(), 2);
    // El que falta cargar se carga ahí mismo.
    const falta = q.locator('.eq-tablero tr', { hasText: 'Reuniones con clientes' }).locator('.eq-ahora button');
    assert.equal(await falta.textContent(), 'Cargar');
    await falta.click();
    await q.locator('.eq-celda').fill('9');
    await q.keyboard.press('Enter');
    await q.locator('.eq-tablero tr', { hasText: 'Reuniones con clientes' }).locator('.eq-ahora button', { hasText: '9' }).waitFor();
    await q.getByRole('button', { name: 'Entregas a tiempo' }).first().click();
    await q.locator('.eq-barras').waitFor();
    await foto(q, '02-numero');
    for (const [t, texto] of [['Rocas', 'Catálogo nuevo publicado'], ['Asuntos', 'Los bocetos tardan'], ['To-dos', 'Pedir precio'], ['Titulares', 'Un cliente grande'], ['Reuniones', 'Todavía no hubo reuniones'], ['Configurar', 'Números del tablero']]) {
      await q.getByRole('tab', { name: t }).click();
      await q.getByText(texto).first().waitFor();
      await foto(q, `03-${t.toLowerCase()}`);
      await entra(q, t);
    }
    // Los roles de la próxima se ven arriba desde que se entra, y en «Reuniones» quien lidera los cambia: si ya tenía otro, se los cambian.
    await q.locator('.eq-rol', { hasText: 'Policía' }).click();
    for (const [rol, quien] of [['Housekeeping', /Caro Vega/], ['Policía', /Dani Paz/], ['Dirige', /Beto Sosa/]]) {
      await q.locator('.eq-roles-g').getByLabel(rol, { exact: true }).click();
      await q.getByRole('option', { name: quien }).click();
      await q.locator('.eq-rol', { hasText: rol }).locator('b', { hasText: String(quien).slice(1, 5) }).waitFor();
    }
    assert.equal(await q.locator('.eq-rol.mio').count(), 1);
    await q.locator('.eq-rol.mio', { hasText: 'Toma nota' }).getByText('Vos').waitFor();
    await foto(q, '03-roles');
    await entra(q, 'Los roles');
    await q.getByRole('tab', { name: 'Configurar' }).click();
    await q.getByRole('button', { name: 'Ventas online' }).click();
    await q.waitForURL((u) => u.searchParams.get('e') === String(shop));
    await q.getByText('Números del tablero').waitFor();
  } finally { await c2.close(); }
});

test('la reunión: empieza con atraso, avanza sola con su título grande, y se resuelve un asunto', opciones, async () => {
  const [ctx, p] = await abrir(ana, 1366, 650, { permissions: ['microphone'] });
  const [c2, q] = await abrir(caro);
  try {
    await p.goto(`${CRM}/eos?e=${eq}`);
    await p.getByRole('button', { name: 'Empezar la reunión' }).click();
    await p.getByText('Estamos todos acá').waitFor();
    await p.getByText('Se escucha').waitFor();   // el micrófono se prueba antes de empezar
    await foto(p, '04-antes-de-empezar');
    await entra(p, 'Antes de empezar');
    await p.getByRole('button', { name: 'Hay alguien a distancia' }).click();
    await p.getByRole('link', { name: 'Abrir el Meet' }).waitFor();
    await p.getByRole('button', { name: 'Sumar el sonido' }).waitFor();
    await entra(p, 'Antes de empezar, a distancia');
    await foto(p, '05-a-distancia');
    await p.getByRole('button', { name: /^Caro Vega.*Cambiar$/ }).click();   // llegó tarde
    for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^Dani Paz.*Cambiar$/ }).click();   // no vino
    await p.getByText('Se sortea al empezar').waitFor();   // el rol de quien no vino
    await foto(p, '05-roles-de-hoy');
    await p.getByRole('button', { name: 'Grabar y empezar' }).click();
    await p.locator('.eq-cartel b', { hasText: 'Buenas noticias' }).waitFor();
    await foto(p, '06-cartel');
    await p.locator('.eq-cartel').click();
    await p.getByText('Terminé el curso').waitFor();
    assert.equal(await p.locator('.eq-agenda > button:not(.eq-cancelar) > svg').count(), 7);
    await foto(p, '07-buenas-noticias');
    const r = (await llamar('GET', `/eos/equipos/${eq}`, undefined, ana)).reunion;
    assert.ok(r.atraso >= 7 || horaAr(Date.now()) < '00:10', 'queda registrado el atraso');
    assert.equal(r.asistencia[caro.id], 'tarde');
    // El rol de quien no vino lo tomó otro. Quien conduce lo cambia desde el costado, y lo ven todos.
    assert.ok(r.roles.policia !== dani.id && r.roles.dirige === beto.id);
    await p.getByRole('button', { name: /^Policía/ }).click();
    await p.locator('.eq-asistencia').getByLabel('Policía', { exact: true }).click();
    await p.getByRole('option', { name: /Beto Sosa/ }).click();
    await p.locator('.eq-rolsala', { hasText: 'Policía' }).locator('b', { hasText: 'Beto' }).waitFor();
    await foto(p, '07-roles-en-la-reunion');

    // Otra persona la sigue desde su compu, sin los botones para manejarla.
    await q.goto(`${CRM}/eos?e=${eq}`);
    await q.getByRole('button', { name: 'Entrar a la reunión' }).click();
    await q.locator('.eq-tiempo').waitFor();
    assert.equal(await q.getByRole('button', { name: 'Siguiente' }).count(), 0);
    // Que se graba lo ven todos, y si quien graba se va a otra sección sigue grabando y se ve abajo.
    for (const x of [p, q]) await x.locator('.eq-graba', { hasText: 'Grabando' }).waitFor();
    await p.locator('.sidebar a[href="/tasks"]').first().click();
    await p.getByText('Grabando la reunión de EOS').waitFor();
    await foto(p, '07b-en-otra-seccion');
    await p.locator('.llamada-chica').getByRole('link', { name: 'Volver' }).click();
    await p.locator('.eq-graba', { hasText: 'Grabando' }).waitFor();

    // Se termina el tiempo de la parte: pasa sola a la que sigue, en las dos pantallas.
    enLaBase(`UPDATE eos_reuniones SET paso_fin = '${new Date(Date.now() + 5000).toISOString()}' WHERE id = ${r.id}`);
    enLaBase(`UPDATE eos_equipos SET version = version + 1 WHERE id = ${eq}`);
    await p.locator('.eq-cartel b', { hasText: 'Tablero' }).waitFor({ timeout: 20000 });
    await q.locator('.eq-reloj h1', { hasText: 'Tablero' }).waitFor({ timeout: 20000 });
    await p.locator('.eq-tablero').waitFor();
    await foto(p, '08-reunion-tablero');
    await p.locator('.eq-tablero tr', { hasText: 'Entregas a tiempo' }).getByRole('button', { name: 'A asuntos' }).click();
    await p.locator('.eq-tablero tr', { hasText: 'Entregas a tiempo' }).getByText('En Asuntos').waitFor();

    // En pausa el reloj no corre.
    await p.getByRole('button', { name: 'Pausa', exact: true }).click();
    await p.locator('.eq-reloj').getByRole('button', { name: 'Seguir', exact: true }).waitFor();
    const quieto = await p.locator('.eq-tiempo').textContent();
    await p.waitForTimeout(1500);
    assert.equal(await p.locator('.eq-tiempo').textContent(), quieto);
    await p.locator('.eq-reloj').getByRole('button', { name: 'Seguir', exact: true }).click();

    await p.getByRole('button', { name: 'Siguiente' }).click();
    await p.locator('.eq-cartel').click();
    await p.getByText('Catálogo nuevo publicado').first().waitFor();
    await foto(p, '09-reunion-rocas');
    await p.locator('.eq-agenda button', { hasText: 'To-dos' }).click();
    await p.locator('.eq-cartel').click();
    await p.getByText('2 semanas sin resolverse').waitFor();
    await p.getByRole('button', { name: /^Pedir precio.*marcar hecho$/ }).click();
    await p.getByRole('button', { name: /^Pedir precio.*: hecho$/ }).waitFor();
    await foto(p, '10-reunion-todos');

    // Asuntos: entra el más votado, se anota la solución y quién hace qué, y al resolverlo pasa al que sigue.
    await p.locator('.eq-agenda button', { hasText: 'Asuntos' }).click();
    await p.locator('.eq-cartel').click();
    await p.locator('.panel-head h2', { hasText: 'Los bocetos tardan' }).waitFor();
    await p.getByLabel('Solución').fill('Un solo aviso por día, a las 10, con todos los pendientes.');
    await p.getByPlaceholder('Quién hace qué').fill('Armar el aviso de las 10');
    await p.keyboard.press('Enter');
    await p.locator('.eq-it', { hasText: 'Armar el aviso de las 10' }).waitFor();
    await foto(p, '11-reunion-asuntos');
    await entra(p, 'Asuntos');
    await p.getByRole('button', { name: 'Resuelto, el que sigue' }).click();
    await p.locator('.panel-head h2', { hasText: 'Falta stock' }).waitFor();

    // La grabación la pausa cualquiera, y sigue desde la compu que graba.
    await q.locator('.eq-graba').getByRole('button', { name: 'Pausar' }).click();
    await p.locator('.eq-graba', { hasText: 'Grabación en pausa' }).waitFor();
    await foto(p, '11b-grabacion-en-pausa');
    await p.locator('.eq-graba').getByRole('button', { name: 'Seguir' }).click();
    await q.locator('.eq-graba', { hasText: 'Grabando' }).waitFor();
    await p.waitForTimeout(1200);
    await p.locator('.eq-graba').getByRole('button', { name: 'Pausar' }).click();
    await q.locator('.eq-graba', { hasText: 'Grabación en pausa' }).waitFor();

    // En una pantalla más baja (1280 × 600) entra igual: el reloj queda fijo y lo de abajo se corre adentro.
    await p.setViewportSize({ width: 1280, height: 600 });
    await entra(p, 'Asuntos en 1280 × 600');
    assert.ok(await p.locator('.eq-reloj').isVisible());
    await foto(p, '12-reunion-1280x600');
  } finally { await ctx.close(); await c2.close(); }
});

test('la nota: cada uno desde el celular, con motivo si no es un 10, y nadie ve nada hasta que están todas', opciones, async () => {
  const cel = { isMobile: true, hasTouch: true };
  const [ctx, p] = await abrir(ana, 1366, 768);
  const [c2, q] = await abrir(beto, 390, 844, cel);
  try {
    await p.goto(`${CRM}/eos?e=${eq}&t=reunion`);
    await p.locator('.eq-agenda button', { hasText: 'Cierre' }).click();
    await p.locator('.eq-cartel').click();
    // Primero, el repaso de Claude: propone, y lo decide quien estuvo.
    await p.getByText('Se habló y no quedó definido').waitFor({ timeout: 40000 });
    const sabados = p.locator('.eq-bl', { has: p.locator('input[value="Abrir los sábados en temporada"]') }), clientes = p.locator('.eq-bl', { has: p.locator('input[value^="Llamar a los clientes"]') });
    await sabados.getByRole('button', { name: 'Qué se dijo' }).click();
    await sabados.getByText('lo dejamos para la próxima').waitFor();
    await foto(p, '12b-repaso');
    await entra(p, 'El repaso');
    assert.ok(await clientes.getByRole('button', { name: 'Agregar' }).isDisabled(), 'un to-do pide de quién es');
    await clientes.getByLabel('Responsable').click();
    await p.getByRole('option', { name: /Caro Vega/ }).click();
    await clientes.getByRole('button', { name: 'Agregar' }).click();
    await p.getByText('Agregado como to-do').waitFor();
    await sabados.getByRole('button', { name: 'Agregar' }).click();
    await p.getByText('Agregado como asunto').waitFor();
    await p.getByRole('button', { name: 'Cambiar a 5' }).click();
    await p.getByText('Corregido').waitFor();
    await foto(p, '12c-repaso-decidido');
    const v = await llamar('GET', `/eos/equipos/${eq}`, undefined, ana);
    assert.equal(v.todos.find((x) => x.titulo.startsWith('Llamar a los clientes')).duenio_id, caro.id);
    assert.equal(v.numeros.find((x) => x.nombre === 'Reclamos abiertos').valores[0], 5);
    await p.getByRole('button', { name: 'To-dos y cascada' }).click();
    await p.locator('.eq-it', { hasText: 'Armar el aviso de las 10' }).waitFor();
    await p.getByLabel('Para contarle al resto').fill('Desde el lunes hay un solo aviso por día con los bocetos pendientes.');
    await p.getByRole('button', { name: 'Ventas online' }).click();
    await foto(p, '13-cierre');
    await p.getByRole('button', { name: 'Poner la nota' }).click();
    const link = (await p.locator('.eq-link').textContent()).trim();
    assert.match(link, /\/nota\/[a-z0-9]{12,}$/);
    const clave = link.split('/nota/')[1];
    await llamar('POST', `/eos/nota/${clave}`, { nota: 10 }, ana);

    await q.goto(`${CRM}/nota/${clave}`);
    await q.getByRole('button', { name: '9', exact: true }).tap();
    assert.ok(await q.getByRole('button', { name: 'Mandar mi nota' }).isDisabled(), 'menos de 10 pide el motivo');
    await q.getByLabel('¿Por qué no un 10?').fill('Nos fuimos de tema en asuntos');
    await foto(q, '14-celular-motivo');
    await entra(q, 'La nota en el celular');
    await q.getByRole('button', { name: 'Mandar mi nota' }).tap();
    await q.getByText('Cargaron 2 de 3').waitFor();
    assert.equal(await q.locator('.eq-escena').count(), 0, 'todavía no se ve ninguna');
    await foto(q, '15-celular-espera');
    await p.getByText('cargaron 2 de 3').waitFor();
    assert.ok(!(await p.locator('.eq-cuerpo').textContent()).includes('Nos fuimos de tema'), 'en la pantalla tampoco');
    await foto(p, '16-nota-esperando');

    await llamar('POST', `/eos/nota/${clave}`, { nota: 9, motivo: 'Empezamos tarde' }, caro);
    await p.locator('.eq-escena').waitFor();
    await q.locator('.eq-escena').waitFor();
    if (CAPTURAS) { await p.waitForTimeout(3200); await foto(p, '17-cohete-subiendo'); }
    await p.getByText('Nos fuimos de tema').waitFor({ state: 'visible' });
    await p.locator('h2.grow').waitFor({ state: 'visible' });
    await foto(p, '18-nota-resultado');
    await foto(q, '19-celular-resultado');

    await p.getByRole('button', { name: 'To-dos y cascada' }).click();
    await p.getByRole('button', { name: 'Terminar la reunión' }).click();
    await p.getByText('Todas las reuniones').waitFor();
    await p.getByText('Desde el lunes hay un solo aviso').waitFor();
    await p.getByText('Un solo aviso por día, a las 10').waitFor();   // el asunto resuelto, con lo que se decidió
    await p.getByText('sin decidir').waitFor();
    await foto(p, '20-despues');
    await p.getByRole('button', { name: 'Ver lo que se habló' }).click();
    await p.locator('.eq-texto').getByText('Voz 1C').first().waitFor();   // una voz que no se reconoció no lleva nombre
    await foto(p, '22-lo-que-se-hablo');
    await entra(p, 'Lo que se habló');
    const otro = await llamar('GET', `/eos/equipos/${shop}`, undefined, caro);
    assert.ok(otro.titulares.some((x) => x.tipo === 'cascada'), 'lo de contarle al resto llegó a los titulares del otro equipo');
  } finally { await ctx.close(); await c2.close(); }
});

test('Configuración → EOS: quien dirige la empresa crea un equipo; otro administrador no tiene la pestaña', opciones, async () => {
  const [ctx, p] = await abrir(otro);
  try {
    await p.goto(`${CRM}/settings?tab=eos`);
    await p.getByRole('button', { name: 'Usuarios' }).waitFor();
    assert.equal(await p.locator('.tab', { hasText: /^EOS$/ }).count(), 0);
  } finally { await ctx.close(); }
  const c2 = await navegador.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR' }), q = await c2.newPage();   // sin nombrar a nadie: el administrador principal
  q.setDefaultTimeout(12000);
  try {
    await q.goto(`${CRM}/settings?tab=eos`);
    await q.getByRole('button', { name: 'Crear equipo' }).click();
    await q.getByLabel('Nombre', { exact: true }).fill(`Operaciones ${RUN}`);
    await q.getByLabel('Líder').click();
    await q.getByRole('option', { name: new RegExp(`Beto Sosa ${RUN}`) }).click();
    await foto(q, '21-configuracion');
    await entra(q, 'Configuración');
    await q.locator('form').getByRole('button', { name: 'Crear equipo' }).click();
    await q.locator('table td', { hasText: `Operaciones ${RUN}` }).waitFor();
  } finally { await c2.close(); }
});
