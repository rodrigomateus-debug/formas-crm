// Prueba de PANTALLA del trimestre en EOS (docs/EOS.md): el informe, cerrar las rocas (hecha, pasa, se achica, se baja), las que
// siguen y los asuntos largos. Usa la pantalla como quien lidera y como quien solo participa, y mira qué quedó guardado.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { claveTrimestre, diaAr, diaSemana, instanteAr, lunesDe, sumarDias, trimestreAnterior, trimestreDe } from '../src/eosReglas.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', { CAPTURAS } = process.env;
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
if (chromium) try { navegador = await chromium.launch({ env: { ...process.env, LANGUAGE: 'es_AR', LC_ALL: 'es_AR.UTF-8' } }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

// El que se cierra es el que pasó; las rocas nuevas son del de hoy.
const RUN = Date.now().toString(36), hoy = diaAr(Date.now()), T = trimestreDe(hoy), ANT = trimestreAnterior(T), de = `T${ANT.n}`, a = `T${T.n}`;
async function llamar(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sinSufijo = (run) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, ''); };
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.evaluate(sinSufijo, RUN); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const persona = async (nombre, extra = {}) => { const email = `${nombre.toLowerCase().replace(' ', '.')}.tri${RUN}@formas.ar`, r = await llamar('POST', '/users', { email, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id }; };
const abrir = async (u, ancho = 1440, alto = 800, extra = {}) => {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  return [ctx, p];
};
// Nada se sale de la pantalla a lo ancho.
const entra = async (p, donde) => { const [x, y] = await p.evaluate(() => { const c = document.querySelector('.content') ?? document.documentElement; return [Math.max(c.scrollWidth - c.clientWidth, 0), Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, 0)]; }); assert.ok(x <= 1 && y <= 1, `${donde}: se sale ${x}/${y} px`); };

let dire, beto, caro, dir;
const rocas = {};
const tri = (u = dire, clave = claveTrimestre(ANT)) => llamar('GET', `/eos/equipos/${dir}/trimestre?de=${clave}`, undefined, u);
const panel = (p, titulo) => p.locator('.eq-panel').filter({ has: p.locator('h2', { hasText: titulo }) });
const fila = (p, titulo) => p.locator('.eq-unaroca').filter({ hasText: titulo });
// El que pasó, aunque ya esté todo cerrado y abra el de hoy.
const elQuePaso = (p) => p.getByRole('group', { name: 'Trimestre' }).getByRole('button', { name: `${de} ${ANT.anio}` }).click();
async function hasta(cumple, dice) { let d; for (let i = 0; i < 40; i++) { d = await tri(); if (cumple(d)) return d; await new Promise((r) => setTimeout(r, 150)); } assert.fail(`${dice}: ${JSON.stringify({ cerrar: d.cerrar, nuevas: d.nuevas })}`); }
const como = (d, k) => { const r = d.cerrar.find((x) => x.id === rocas[k]); return [r.estado, r.sigue]; };
test.after(async () => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}'`); await navegador?.close(); });

test('preparar un trimestre que ya pasó', opciones, async () => {
  [dire, beto, caro] = [await persona('Ana Ruiz', { role: 'admin', profile: 'admin' }), await persona('Beto Sosa'), await persona('Caro Vega', { profile: 'produccion' })];
  dir = (await llamar('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: dire.id, miembros: [dire.id, beto.id, caro.id], dia: diaSemana(hoy), hora: '18:00' })).id;
  const roca = async (k, titulo, duenio, hitos, hechos, extra = {}) => {
    const id = rocas[k] = (await llamar('POST', `/eos/equipos/${dir}/rocas`, { titulo, duenio_id: duenio.id, vence: T.hasta, hitos: hitos.map((h) => ({ titulo: h, vence: T.hasta })), ...extra }, dire)).id;
    enLaBase(`UPDATE eos_rocas SET desde = '${ANT.desde}', vence = '${ANT.hasta}' WHERE id = ${id}; UPDATE eos_hitos SET vence = '${ANT.hasta}' WHERE roca_id = ${id}; UPDATE eos_hitos SET hecho_at = 'x' WHERE id IN (SELECT id FROM eos_hitos WHERE roca_id = ${id} ORDER BY id LIMIT ${hechos});`);
  };
  await roca('deposito', 'Abrir el depósito nuevo', caro, ['Firmar el alquiler', 'Mudar la mesa de control', 'Primer pedido desde ahí'], 3, { empresa: true });
  await roca('precios', 'Tienda con precios al día', beto, ['Lista cargada', 'Aviso a los clientes'], 1, { empresa: true });
  await roca('catalogo', 'Catálogo nuevo con 80 productos', dire, ['Elegir los productos', 'Sacar las fotos', 'Imprimir'], 1, { empresa: true });
  await roca('feria', 'Ir a la feria del interior', beto, ['Reservar el lugar'], 0);
  const num = async (nombre, duenio, meta, valores, extra = {}) => {
    const { id } = await llamar('POST', `/eos/equipos/${dir}/numeros`, { nombre, duenio_id: duenio.id, meta, ...extra }, dire), l = sumarDias(lunesDe(ANT.desde), 7);
    enLaBase(valores.map((v, i) => `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${id}, '${sumarDias(l, i * 7)}', ${v}, 'x');`).join(''));
  };
  await num('Ventas de la semana', beto, 18000000, [16200000, 19400000, 21000000, 18500000, 18800000], { unidad: 'pesos' });
  await num('Entregas a tiempo', caro, 95, [91, 94, 96, 93, 95], { unidad: 'pct' });
  await num('Reuniones con clientes', beto, 8, [9, 9, 7, 8, 10]);
  for (let i = 0; i < 6; i++) {
    const dia = sumarDias(ANT.desde, 5 + i * 14), at = new Date(instanteAr(dia, '11:00')).toISOString();
    const [{ results: [{ id }] }] = JSON.parse(enLaBase(`INSERT INTO eos_reuniones (equipo_id, fecha, inicio, fin, minutos, paso_desde, paso_fin, terminada_at, nota_clave, notas_at, resumen, created_at) VALUES (${dir}, '${dia}', '${at}', '${at}', '{}', '${at}', '${at}', '${at}', 'pt${RUN}${i}', '${at}', '${JSON.stringify({ numeros: [2, 3], todos: [4, 5], resueltos: 2 })}', '${at}') RETURNING id`));
    enLaBase([dire, beto, caro].map((u, k) => `INSERT INTO eos_asistencia (reunion_id, user_id, estado) VALUES (${id}, ${u.id}, 'presente'); INSERT INTO eos_notas (reunion_id, user_id, nota, at) VALUES (${id}, ${u.id}, ${10 - ((i + k) % 3)}, 'x');`).join(''));
    enLaBase(`INSERT INTO eos_asuntos (equipo_id, titulo, plazo, resuelto_at, created_at) VALUES (${dir}, 'Resuelto ${i}', 'semana', '${at}', '${at}');`);
  }
  for (const titulo of ['Abrir una sucursal en el interior', 'Cambiar el sistema de etiquetas']) await llamar('POST', `/eos/equipos/${dir}/asuntos`, { titulo, plazo: 'trimestre' }, caro);
});

test('el informe sale solo, y se abre número por número', opciones, async () => {
  const [ctx, p] = await abrir(dire);
  await p.goto(`${CRM}/eos?e=${dir}&t=rocas`);
  await p.getByRole('link', { name: 'Cerrar el trimestre' }).click();
  const inf = panel(p, `Informe del T${ANT.n} ${ANT.anio}`);
  await inf.waitFor();
  const cifra = (n) => inf.locator('.eq-cifras > div').filter({ hasText: n }).locator('dd').innerText();
  assert.deepEqual([await cifra('Rocas hechas'), await cifra('Asuntos resueltos'), await cifra('To-dos a tiempo'), await cifra('Nota promedio'), await cifra('Números en meta')].map((x) => x.replace(/\s+/g, ' ')), ['0 de 4', '6 de 6', '80 %', '9', '2 de 3']);
  await entra(p, 'el trimestre');
  await foto(p, '01-trimestre');
  await inf.getByRole('button', { name: 'Número por número' }).click();
  await inf.locator('tbody tr').first().waitFor();
  assert.match(await inf.locator('tbody tr').filter({ hasText: 'Entregas a tiempo' }).innerText(), /2 de 5/);
  await inf.getByRole('button', { name: /^Número/ }).last().click();
  await entra(p, 'los números');
  await foto(p, '02-numero-por-numero');
  await ctx.close();
});

test('quien lidera cierra las cuatro: una hecha, una pasa, una se achica y una se baja', opciones, async () => {
  const [ctx, p] = await abrir(dire);
  await p.goto(`${CRM}/eos?e=${dir}&t=trimestre`);
  const paso = p.getByRole('navigation', { name: 'La reunión trimestral, en orden' });
  await paso.getByText('0 de 4').waitFor();
  await fila(p, 'Abrir el depósito').getByRole('button', { name: /^Hecha/ }).click();
  await paso.getByText('1 de 4').waitFor();
  // No hecha, y qué pasa con ella. La que pasa aparece del otro lado.
  await fila(p, 'Tienda con precios').getByRole('button', { name: /^No hecha/ }).click();
  await fila(p, 'Tienda con precios').getByRole('button', { name: `Pasa al ${a}` }).click();
  const nuevas = panel(p, `Rocas del ${a}`);
  await nuevas.getByText('Tienda con precios al día').waitFor();
  await nuevas.getByText(`Viene del ${de}`).waitFor();
  await fila(p, 'Catálogo nuevo').getByRole('button', { name: /^No hecha/ }).click();
  await fila(p, 'Catálogo nuevo').getByRole('button', { name: 'Se achica' }).click();
  const titulo = fila(p, 'Catálogo nuevo').getByRole('textbox', { name: 'Qué parte sí se puede hacer' });
  await titulo.fill('Catálogo con los 20 más vendidos');
  await foto(p, '03-se-achica');
  await titulo.press('Enter');
  await nuevas.getByText('Catálogo con los 20 más vendidos').waitFor();
  await nuevas.getByText('Más chica').waitFor();
  await fila(p, 'feria del interior').getByRole('button', { name: /^No hecha/ }).click();
  await fila(p, 'feria del interior').getByRole('button', { name: 'Se baja' }).click();
  await paso.getByText('4 de 4').waitFor();
  const d = await hasta((x) => como(x, 'feria')[1] === 'baja', 'se baja');
  assert.deepEqual(['deposito', 'precios', 'catalogo', 'feria'].map((k) => como(d, k)), [['hecha', null], ['no_hecha', 'pasa'], ['no_hecha', 'achica'], ['no_hecha', 'baja']]);
  // Con la última cerrada sigue en el mismo trimestre.
  await p.getByRole('heading', { name: new RegExp(`Cerrar las rocas del ${de}`) }).waitFor();
  // Otra vez el mismo botón la vuelve a abrir, y se puede cambiar de idea.
  await fila(p, 'feria del interior').getByRole('button', { name: /^No hecha/ }).click();
  await paso.getByText('3 de 4').waitFor();
  assert.deepEqual(como(await tri(), 'feria'), ['abierta', null]);
  await fila(p, 'feria del interior').getByRole('button', { name: /^No hecha/ }).click();
  await fila(p, 'feria del interior').getByRole('button', { name: 'Se baja' }).click();
  await hasta((x) => como(x, 'feria')[1] === 'baja', 'se baja de nuevo');
  // Una roca nueva, de la empresa y a nombre de otro.
  const campo = nuevas.getByPlaceholder(/^Qué tiene que estar hecho al/);
  await campo.fill('Envíos al interior en 48 horas');
  await campo.press('Enter');
  await nuevas.getByText('Envíos al interior en 48 horas').waitFor();
  const n = (await tri()).nuevas.find((x) => x.titulo.startsWith('Envíos'));
  assert.deepEqual([n.empresa, n.vence, n.duenio_id], [1, T.hasta, dire.id]);
  await entra(p, 'con todo cerrado');
  await foto(p, '04-cerradas');
  // En Rocas, la que se cerró dice qué pasó con ella y no qué le faltaba.
  await p.goto(`${CRM}/eos?e=${dir}&t=rocas`);
  const cerrada = p.locator('.eq-roca').filter({ hasText: 'Tienda con precios al día' }).filter({ hasText: 'No hecha' });
  await cerrada.getByText('Pasó de trimestre').waitFor();
  assert.equal(await cerrada.getByText('Vencido').count(), 0);
  await ctx.close();
});

test('un asunto largo se trata ahí mismo', opciones, async () => {
  const [ctx, p] = await abrir(dire);
  await p.goto(`${CRM}/eos?e=${dir}&t=trimestre`);
  const largos = panel(p, 'Asuntos largos');
  await largos.getByRole('button', { name: 'Abrir una sucursal en el interior' }).click();
  await p.getByRole('button', { name: 'Resuelto', exact: true }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Dejar para el trimestre' }).count(), 0, 'ya es del trimestre');
  await p.getByRole('button', { name: 'Resuelto', exact: true }).scrollIntoViewIfNeeded();
  await foto(p, '05-asunto-largo');
  await p.getByRole('button', { name: 'Tratar esta semana' }).click();
  await largos.getByRole('button', { name: 'Abrir una sucursal en el interior' }).waitFor({ state: 'detached' });
  const e = await llamar('GET', `/eos/equipos/${dir}`, undefined, dire);
  assert.equal(e.asuntos.find((x) => x.titulo.startsWith('Abrir una sucursal')).plazo, 'semana');
  await ctx.close();
});

test('quien participa cierra lo suyo y ve el resto; en el celular entra todo', opciones, async () => {
  const [ctx, p] = await abrir(beto, 390, 844, { isMobile: true, hasTouch: true });
  await p.goto(`${CRM}/eos?e=${dir}&t=trimestre`);
  await p.getByRole('button', { name: 'Abrir la versión completa' }).click();   // un comercial, en el celular, arranca en la app de la calle
  await elQuePaso(p);
  await fila(p, 'Abrir el depósito').waitFor();
  assert.equal(await fila(p, 'Abrir el depósito').getByRole('button').count(), 0, 'la de otro, sin botones');
  assert.equal(await fila(p, 'feria del interior').getByRole('button', { name: 'Se baja' }).count(), 1, 'la suya');
  assert.equal(await fila(p, 'Tienda con precios').getByRole('button', { name: `Pasa al ${a}` }).count(), 0, 'la de la empresa la decide quien lidera');
  assert.equal(await fila(p, 'Tienda con precios').getByRole('button').count(), 0, 'y ya decidida, no la da vuelta');
  await entra(p, 'el celular');
  await foto(p, '06-celular');
  await fila(p, 'Tienda con precios').scrollIntoViewIfNeeded();
  await foto(p, '07-celular-rocas');
  await ctx.close();
});
