// Prueba de PANTALLA de lo que cambia poco en EOS (docs/EOS.md): Responsables (el diagrama que se arma arrastrando), Personas, la
// Visión, The Formas Way y los números del Inicio según la función. Arrastra de verdad, con el mouse, y mira qué quedó guardado.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso. Los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, diaSemana, semanasCerradas, sumarDias, trimestreDe } from '../src/eosReglas.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787', { CAPTURAS } = process.env;
let chromium = null, motivo = '', navegador = null;
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
if (chromium) try { navegador = await chromium.launch({ env: { ...process.env, LANGUAGE: 'es_AR', LC_ALL: 'es_AR.UTF-8' } }); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36), hoy = diaAr(Date.now()), fin = trimestreDe(hoy).hasta;
async function llamar(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sinSufijo = (run) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.includes(run)) w.currentNode.data = w.currentNode.data.replaceAll(` ${run}`, ''); };
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.evaluate(sinSufijo, RUN); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const persona = async (nombre, extra = {}) => { const email = `${nombre.toLowerCase().replace(' ', '.')}.fij${RUN}@formas.ar`, r = await llamar('POST', '/users', { email, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id, nombre: `${nombre} ${RUN}` }; };
const abrir = async (u, ancho = 1440, alto = 800, extra = {}) => {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: CAPTURAS ? 2 : 1, locale: 'es-AR', extraHTTPHeaders: { 'x-dev-user': u.email }, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  return [ctx, p];
};
// Nada se sale de la pantalla a lo ancho.
const entra = async (p, donde) => { const [a, b] = await p.evaluate(() => { const c = document.querySelector('.content') ?? document.documentElement; return [Math.max(c.scrollWidth - c.clientWidth, 0), Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, 0)]; }); assert.ok(a <= 1 && b <= 1, `${donde}: se sale ${a} y ${b} px`); };

let dire, beto, caro, eva, dir, ventas;
const fijo = async (e = dir, u = dire) => (await llamar('GET', `/eos/equipos/${e}`, undefined, u)).fijo;
const de = (f, nombre) => f.funciones.find((x) => x.nombre === nombre);
// Espera a que lo guardado quede como dice `cumple`.
async function hasta(cumple, dice) { let f; for (let i = 0; i < 40; i++) { f = await fijo(); if (cumple(f)) return f; await new Promise((r) => setTimeout(r, 150)); } assert.fail(`${dice}: ${JSON.stringify(f.funciones.map((x) => [x.nombre, x.padre_id, x.user_id, x.x, x.y]))} ${JSON.stringify(f.flechas)}`); }
const nodo = (p, nombre) => p.locator('.eq-nodo').filter({ has: p.locator('b', { hasText: new RegExp(`^${nombre}$`) }) });
const centro = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
// Arrastra con el mouse, en varios pasos como una persona. `antes`: qué mirar con el botón todavía apretado.
async function arrastrar(p, [x, y], [a, b], antes) { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move((x + a) / 2, (y + b) / 2, { steps: 4 }); await p.mouse.move(a, b, { steps: 6 }); await antes?.(); await p.mouse.up(); }
test.after(async () => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}'`); await navegador?.close(); });

test('preparar dos equipos con datos', opciones, async () => {
  [dire, beto, caro, eva] = [await persona('Ana Ruiz', { role: 'admin', profile: 'admin', direccion: true }), await persona('Beto Sosa'), await persona('Caro Vega', { profile: 'produccion' }), await persona('Eva Luna')];
  enLaBase(`UPDATE users SET superadmin = 1 WHERE id = ${dire.id}`);
  dir = (await llamar('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: dire.id, miembros: [dire.id, beto.id, caro.id], dia: diaSemana(hoy), hora: '18:00' })).id;
  ventas = (await llamar('POST', '/eos/equipos', { nombre: `Ventas online ${RUN}`, lider_id: beto.id, miembros: [beto.id, dire.id], dia: diaSemana(hoy), hora: '19:30', padre_id: dir })).id;
  const semanas = semanasCerradas(hoy);
  const num = async (nombre, duenio, meta, valores, extra = {}) => {
    const { id } = await llamar('POST', `/eos/equipos/${dir}/numeros`, { nombre, duenio_id: duenio.id, meta, ...extra }, dire);
    enLaBase(valores.map((v, i) => `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${id}, '${semanas[i]}', ${v}, '${new Date().toISOString()}');`).join(''));
  };
  await num('Ventas de la semana', beto, 18000000, [16200000, 19400000, 21000000, 17500000, 18800000], { unidad: 'pesos' });
  await num('Reuniones con clientes', beto, 8, [9, 9, 7, 8, 10]);
  await num('Entregas a tiempo', caro, 95, [91, 94, 96, 97, 95], { unidad: 'pct' });
  const roca = (titulo, duenio, hitos, extra = {}) => llamar('POST', `/eos/equipos/${dir}/rocas`, { titulo, duenio_id: duenio.id, vence: fin, hitos: hitos.map((h, i) => ({ titulo: h, vence: sumarDias(hoy, 20 + i * 15) })), ...extra }, dire);
  await roca('Abrir el depósito nuevo', caro, ['Firmar el alquiler', 'Mudar la mesa de control'], { empresa: true });
  await roca('Tienda con precios al día', beto, ['Lista cargada']);
  const asunto = (titulo, extra = {}) => llamar('POST', `/eos/equipos/${dir}/asuntos`, { titulo, ...extra }, caro);
  await asunto('Salió un pedido con el logo viejo'); await asunto('Dos entregas llegaron al día siguiente'); await asunto('Abrir una sucursal en el interior', { plazo: 'trimestre' });
});

test('lo que está vacío no ocupa una pestaña: se empieza con el «+», y la primera función abre el diagrama', opciones, async () => {
  const [ctx, p] = await abrir(beto);
  await p.goto(`${CRM}/eos?e=${dir}`);
  await p.getByRole('tab', { name: 'Tablero' }).waitFor();
  assert.deepEqual(await p.getByRole('tab').allInnerTexts(), ['Tablero', 'Rocas', 'Asuntos', 'To-dos', 'Titulares', 'Trimestre', 'Reuniones']);
  await p.getByRole('button', { name: 'Sumar una parte' }).click();
  assert.deepEqual((await p.getByRole('menuitem').allInnerTexts()).map((x) => x.trim()), ['Responsables', 'Visión', 'The Formas Way']);
  await p.getByRole('menuitem', { name: 'Responsables' }).click();
  await foto(p, '01-empezar');
  await p.getByLabel('Nombre de la función').fill('Dirección general');
  await p.getByRole('button', { name: 'Agregar' }).click();
  await nodo(p, 'Dirección general').waitFor();
  await p.getByRole('tab', { name: 'Personas' }).waitFor();
  const campo = p.getByLabel('Función', { exact: true });
  await campo.fill('Visión y rumbo'); await campo.press('Enter');
  await hasta((f) => de(f, 'Visión y rumbo'), 'cambia el nombre');
  await p.getByRole('button', { name: 'Función debajo' }).click();
  await hasta((f) => de(f, 'Función nueva')?.padre_id === de(f, 'Visión y rumbo').id, 'la de abajo');
  await p.waitForFunction(() => document.activeElement?.value === 'Función nueva');
  await p.keyboard.type('Operaciones'); await p.keyboard.press('Enter');
  await hasta((f) => de(f, 'Operaciones'), 'se escribe encima, sin borrar');
  await ctx.close();
});

test('se arma arrastrando: mover, depender de otra, conectar con flechas y poner personas; y se deshace', opciones, async () => {
  const f0 = await fijo(), raiz = de(f0, 'Visión y rumbo').id, ope = de(f0, 'Operaciones').id, poner = (body) => llamar('PUT', `/eos/equipos/${dir}/responsables`, body, dire);
  const { ids: [com, adm] } = await poner({ funciones: [{ id: raiz, user_id: dire.id, hace: ['Rumbo de la empresa', 'Alianzas'], area: 'direccion' }, { nombre: 'Ventas y marketing', padre_id: raiz, user_id: beto.id, area: 'ventas', hace: ['Que entren pedidos', 'Precios'] }, { nombre: 'Administración', padre_id: raiz, persona: 'Estudio Paz' }] });
  const { ids: [cor, dep] } = await poner({ funciones: [{ nombre: 'Corporate', padre_id: com, user_id: beto.id }, { nombre: 'Depósito', padre_id: ope }, { nombre: 'Producción', padre_id: ope }, { nombre: 'Tienda', padre_id: com }] });
  const [ctx, p] = await abrir(dire);
  const errores = []; p.on('pageerror', (e) => errores.push(e.message));
  await p.goto(`${CRM}/eos?e=${dir}&t=responsables`);
  await nodo(p, 'Depósito').waitFor();
  assert.equal(await p.locator('.eq-nodo').count(), 8);
  assert.equal(await p.locator('.eq-nodo > i').count(), 0, 'sin tocar «Editar» no se arrastra nada');
  await entra(p, 'Responsables');
  await foto(p, '02-responsables');
  await p.getByRole('button', { name: 'Editar', exact: true }).click();
  // Una persona a su función.
  await arrastrar(p, await centro(p.locator('.eq-banda .eq-ficha', { hasText: 'Caro' })), await centro(nodo(p, 'Operaciones')), () => p.getByText('Soltá y Operaciones queda a cargo de Caro').waitFor());
  await hasta((f) => de(f, 'Operaciones').user_id === caro.id, 'Caro en Operaciones');
  // Una flecha, desde el puntito, con lo que le pasa.
  await nodo(p, 'Corporate').hover();
  await arrastrar(p, await centro(nodo(p, 'Corporate').locator('i.der')), await centro(nodo(p, 'Depósito')), () => p.getByText('Soltá para conectar Corporate con Depósito').waitFor());
  const pasa = p.getByLabel('Qué le pasa o le pide');
  await pasa.fill('le avisa qué hay que entregar'); await pasa.press('Enter');
  await hasta((f) => f.flechas[0]?.de_id === cor && f.flechas[0]?.a_id === dep && f.flechas[0]?.texto === 'le avisa qué hay que entregar', 'la flecha');
  await foto(p, '03-flecha');
  // Soltar una sobre otra: pasa a depender de ella.
  await arrastrar(p, await centro(nodo(p, 'Administración')), await centro(nodo(p, 'Operaciones')), async () => { await p.getByText('Soltá y Administración pasa a depender de Operaciones').waitFor(); await foto(p, '04-arrastrando'); });
  await hasta((f) => de(f, 'Administración').padre_id === ope, 'depende de Operaciones');
  await p.getByRole('button', { name: 'Deshacer' }).click();
  await hasta((f) => de(f, 'Administración').padre_id === raiz, 'vuelve a donde estaba');
  // Ni ella ni las que están debajo se ofrecen para que dependa de una de ellas.
  await nodo(p, 'Operaciones').click();
  await p.getByLabel('Depende de', { exact: true }).last().click();
  assert.deepEqual((await p.getByRole('option').allInnerTexts()).filter((x) => /Operaciones|Depósito|Producción|Corporate/.test(x)), ['Corporate']);
  await p.keyboard.press('Escape');
  // Moverla a un lugar vacío lleva a las de abajo; Ctrl+Z la devuelve.
  const [x, y] = await centro(nodo(p, 'Operaciones')), [dx, dy] = await centro(nodo(p, 'Depósito'));
  await arrastrar(p, [x, y], [x + 40, y + 60]);
  const movida = await hasta((f) => de(f, 'Operaciones').x != null, 'queda donde la dejaron');
  assert.ok(de(movida, 'Depósito').x != null && de(movida, 'Producción').x != null, 'con las de abajo');
  const [nx, ny] = await centro(nodo(p, 'Depósito'));
  assert.ok(Math.abs(nx - dx - 40) < 12 && Math.abs(ny - dy - 60) < 12, `se corrió ${nx - dx}, ${ny - dy}`);
  await p.locator('.eq-controles').click({ position: { x: 400, y: 6 } });
  await p.keyboard.press('Control+z');
  await hasta((f) => de(f, 'Operaciones').x == null && de(f, 'Depósito').x == null, 'Ctrl+Z');
  // Quitar pasa lo de abajo a la de arriba, y también se deshace.
  await nodo(p, 'Operaciones').click();
  await p.getByRole('button', { name: 'Quitar' }).click();
  await hasta((f) => !de(f, 'Operaciones') && de(f, 'Depósito').padre_id === raiz, 'las de abajo suben');
  await p.getByRole('button', { name: 'Deshacer' }).click();
  const vuelta = await hasta((f) => de(f, 'Operaciones') && de(f, 'Depósito').padre_id === ope && de(f, 'Producción').padre_id === ope, 'vuelve con las de abajo');
  assert.equal(vuelta.flechas.length, 1, 'la flecha sigue');
  // La flecha se saca con Suprimir.
  await nodo(p, 'Corporate').click();
  await p.getByRole('button', { name: /le avisa qué hay que entregar/ }).click();
  await p.getByRole('button', { name: 'Dar vuelta' }).click();
  await hasta((f) => f.flechas[0]?.de_id === dep && f.flechas[0]?.a_id === cor, 'dada vuelta');
  await p.locator('.eq-controles').click({ position: { x: 400, y: 6 } });
  await p.keyboard.press('Delete');
  await hasta((f) => !f.flechas.length, 'sin flecha');
  await p.getByRole('button', { name: 'Deshacer' }).click();
  await hasta((f) => f.flechas.length === 1, 'vuelve la flecha');
  // Lo mismo sin arrastrar, desde el panel: alguien sin cuenta en el Hub.
  await nodo(p, 'Producción').click();
  await p.getByLabel('Persona', { exact: true }).click();
  await p.keyboard.type('Taller Norte');
  await p.getByText('Sin cuenta en el Hub: «Taller Norte»').click();
  await hasta((f) => de(f, 'Producción').persona === 'Taller Norte', 'con su nombre');
  await foto(p, '05-editar');
  assert.deepEqual(errores, []);
  assert.equal(adm > 0, true);
  await ctx.close();
});

test('en 14 pulgadas entra, y en el celular es una lista que también se edita', opciones, async () => {
  const [ctx, p] = await abrir(dire, 1280, 640);
  await p.goto(`${CRM}/eos?e=${dir}&t=responsables`);
  await nodo(p, 'Depósito').waitFor();
  await entra(p, 'Responsables en 1280');
  for (const n of ['Depósito', 'Visión y rumbo']) { const b = await nodo(p, n).boundingBox(), l = await p.locator('.eq-lienzo').boundingBox(); assert.ok(b.y >= l.y && b.y + b.height <= l.y + l.height && b.x >= l.x && b.x + b.width <= l.x + l.width, `${n} entra en el diagrama`); }
  await foto(p, '06-14-pulgadas');
  await ctx.close();
  const [c2, m] = await abrir(dire, 390, 844, { isMobile: true, hasTouch: true });
  await m.goto(`${CRM}/eos?e=${dir}&t=responsables`);
  await m.getByRole('button', { name: /Depósito/ }).click();
  assert.equal(await m.locator('.eq-lienzo').isVisible(), false);
  await entra(m, 'Responsables en el celular');
  await foto(m, '07-celular');
  await m.getByRole('button', { name: 'Editar', exact: true }).click();
  await m.getByLabel('Persona', { exact: true }).click();
  await m.getByRole('option', { name: eva.nombre }).click();
  await hasta((f) => de(f, 'Depósito').user_id === eva.id, 'Eva en Depósito');
  await c2.close();
});

test('Personas: quién hace qué, qué falta cubrir y quién no está en ningún equipo; desde ahí se la suma', opciones, async () => {
  const [ctx, p] = await abrir(dire);
  await p.goto(`${CRM}/eos?e=${dir}&t=personas`);
  const fila = (n) => p.locator('table.eq-gente tbody tr').filter({ has: p.locator('td:first-child', { hasText: CAPTURAS || n === 'Taller Norte' ? n : `${n} ${RUN}` }) });
  await fila('Eva Luna').waitFor();
  assert.match(await fila('Caro Vega').innerText(), /Operaciones[\s\S]*Dirección[\s\S]*Ana Ruiz/);
  assert.match(await fila('Beto Sosa').innerText(), /Ventas y marketing y Corporate/);
  assert.match(await fila('Taller Norte').innerText(), /Producción[\s\S]*Ninguno[\s\S]*Caro Vega/);
  await p.getByRole('link', { name: 'Sin cubrir: Tienda' }).waitFor();
  await p.getByText('Eva Luna', { exact: false }).filter({ hasText: 'no está en ningún equipo: no ve EOS' }).waitFor();
  await entra(p, 'Personas');
  await foto(p, '08-personas');
  await p.getByRole('button', { name: 'Números' }).click();
  await p.getByLabel('Buscar personas').fill('deposito');
  assert.equal(await p.locator('table.eq-gente tbody tr').count(), 1, 'busca también por función y sin tildes');
  await p.getByLabel('Buscar personas').fill('');
  await fila('Eva Luna').click();
  // El del panel: arriba hay otro con el mismo nombre, que cambia de reunión.
  await p.getByTitle('Sumar al equipo').filter({ hasText: `Ventas online ${RUN}` }).click();
  await p.getByText(/ahora participa de/).waitFor();
  await p.getByText('no está en ningún equipo').waitFor({ state: 'detached' });
  assert.ok((await llamar('GET', `/eos/equipos/${ventas}`, undefined, beto)).miembros.includes(eva.id));
  await p.getByLabel('Darle una función sin cubrir').click();
  await p.getByRole('option', { name: 'Tienda' }).click();
  await hasta((f) => de(f, 'Tienda').user_id === eva.id, 'Eva en Tienda');
  await ctx.close();
  // Quien no lidera ve la lista, sin sumar ni sacar de un equipo ajeno.
  const [c2, b] = await abrir(caro);
  await b.goto(`${CRM}/eos?e=${dir}&t=personas`);
  await b.locator('table.eq-gente tbody tr', { hasText: 'Beto Sosa' }).click();
  await b.getByRole('heading', { name: /Beto Sosa/ }).waitFor();
  assert.equal(await b.getByRole('button', { name: /^Dirección/ }).count(), 0);
  assert.equal(await b.getByText('no está en ningún equipo').count(), 0, 'sin ver todos los equipos, no lo puede afirmar');
  await c2.close();
});

test('la Visión en una página, con las rocas que responden a cada meta del año', opciones, async () => {
  const [ctx, p] = await abrir(beto);
  await p.goto(`${CRM}/eos?e=${dir}&t=vision`);
  for (const [k, v] of [['Valores', 'Cumplimos lo que prometemos\nDecimos los problemas a tiempo\nCuidamos cada detalle'], ['Foco', 'Que las empresas regalen cosas que la gente quiere usar.'], ['Meta a 10 años', 'Ser la primera opción de regalos de empresa en la región.'], ['Estrategia de marketing', 'Empresas de más de 100 personas que compran dos veces por año.'], ['Foto a 3 años', 'El doble de clientes activos\nLa mitad de los pedidos entra por la tienda']]) await p.getByLabel(k).fill(v);
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.getByText('Decimos los problemas a tiempo').waitFor();
  for (const m of ['Entregar todo a tiempo', 'Duplicar la venta online']) { await p.getByLabel('Meta nueva').fill(m); await p.getByLabel('Meta nueva').press('Enter'); await p.locator('.eq-bl', { hasText: m }).waitFor(); }
  // La roca dice a cuál responde.
  await p.goto(`${CRM}/eos?e=${dir}&t=rocas`);
  await p.getByRole('button', { name: 'Tienda con precios al día' }).click();
  await p.getByRole('button', { name: 'Editar la roca' }).click();
  await p.getByLabel('A qué meta del año responde').click();
  await p.getByRole('option', { name: 'Duplicar la venta online' }).click();
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.getByRole('link', { name: 'Duplicar la venta online' }).click();
  await p.locator('.eq-bl', { hasText: 'Duplicar la venta online' }).getByRole('link', { name: 'Tienda con precios al día' }).waitFor();
  await p.getByText('Abrir una sucursal en el interior').waitFor();
  await entra(p, 'Visión');
  await foto(p, '09-vision');
  // Un reconocimiento, por uno de los valores.
  await p.getByRole('tab', { name: 'Titulares' }).click();
  await p.getByPlaceholder('Por qué').fill('Se quedó hasta cerrar el pedido');
  await p.getByLabel('Persona', { exact: true }).click(); await p.getByRole('option', { name: caro.nombre }).click();
  await p.getByLabel('Por qué valor').click(); await p.getByRole('option', { name: 'Cumplimos lo que prometemos' }).click();
  await p.locator('form', { has: p.getByLabel('Por qué valor') }).getByRole('button', { name: 'Agregar' }).click();
  await p.locator('.eq-it', { hasText: 'Se quedó hasta cerrar el pedido' }).getByText('Cumplimos lo que prometemos').waitFor();
  await foto(p, '10-reconocimiento');
  await ctx.close();
});

test('The Formas Way: los pasos con su pantalla, un número que dice si se sigue y cuántas veces falló', opciones, async () => {
  const [ctx, p] = await abrir(dire);
  await p.goto(`${CRM}/eos?e=${dir}&t=procesos`);
  await p.getByLabel('Proceso', { exact: true }).fill('Entregar');
  await p.getByLabel('Responsable', { exact: true }).click(); await p.getByRole('option', { name: caro.nombre }).click();
  await p.getByLabel('Número del tablero').click(); await p.getByRole('option', { name: 'Entregas a tiempo' }).click();
  await p.getByLabel('Paso 1', { exact: true }).fill('Controlar contra el pedido antes de embalar');
  await p.getByLabel('Pantalla del Hub del paso 1').click(); await p.getByRole('option', { name: 'Producción', exact: true }).click();
  await p.getByRole('button', { name: 'Agregar paso' }).click();
  await p.getByLabel('Paso 2', { exact: true }).fill('Avisar al cliente el día y la franja');
  await foto(p, '11-proceso-nuevo');
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.getByRole('link', { name: 'Producción' }).last().waitFor();
  await llamar('POST', `/eos/equipos/${dir}/procesos`, { nombre: 'Cotizar', duenio_id: beto.id, pasos: ['Responder en el día', 'Mandar boceto con el precio'], borrador: false }, dire);
  await llamar('POST', `/eos/equipos/${dir}/procesos`, { nombre: 'Cobrar', duenio_id: null, pasos: [] }, dire);
  await p.getByLabel(/Marcar un asunto/).click(); await p.getByRole('option', { name: 'Dos entregas llegaron al día siguiente' }).click();
  await p.locator('.eq-hito', { hasText: 'Dos entregas llegaron al día siguiente' }).waitFor();
  await p.reload();
  await p.getByText('falló 1 vez').waitFor();
  await p.getByText('Falta escribir').waitFor();
  await entra(p, 'The Formas Way');
  await foto(p, '12-procesos');
  await p.getByRole('tab', { name: 'Asuntos' }).click();
  await p.locator('.eq-it', { hasText: 'Dos entregas llegaron al día siguiente' }).getByText('Entregar').waitFor();
  await ctx.close();
  // Con las doce pestañas, en 14 pulgadas entran todas sin correr la barra.
  const [c2, q] = await abrir(dire, 1280, 640);
  await q.goto(`${CRM}/eos?e=${dir}`);
  await q.getByRole('tab', { name: 'Configurar' }).waitFor();
  assert.equal(await q.getByRole('tab').count(), 12);
  await entra(q, 'las doce pestañas');
  for (const ancho of [1280, 1366, 1440]) {
    await q.setViewportSize({ width: ancho, height: 700 });
    await q.waitForTimeout(150);
    const [a, b] = await q.getByRole('tablist').first().evaluate((x) => [x.scrollWidth, x.clientWidth]);
    assert.ok(a <= b, `las pestañas no entran en ${ancho}: ${a} de ${b}`);
  }
  await foto(q, '13-pestanas-14-pulgadas');
  await c2.close();
});

test('el Inicio muestra la función de cada uno, y deja elegir hasta cinco números', opciones, async () => {
  const [ctx, p] = await abrir(caro);
  await p.goto(`${CRM}/?eos=1`);
  const panel = p.locator('.eq-panel', { has: p.getByRole('heading', { name: /Tus números/ }) });
  await panel.getByText('Operaciones').waitFor();
  assert.equal(await panel.locator('.eq-it').count(), 1);
  await foto(p, '14-inicio-produccion');
  await panel.getByRole('button', { name: /Qué números ver/ }).click();
  await p.getByRole('listbox').getByText('Reuniones con clientes').click();
  await panel.getByRole('link', { name: 'Reuniones con clientes' }).waitFor();
  await p.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Los de siempre' }).click();
  await panel.getByRole('link', { name: 'Reuniones con clientes' }).waitFor({ state: 'detached' });
  await ctx.close();
  // Con más de un equipo, cómo viene cada uno.
  const [c2, d] = await abrir(dire);
  await d.goto(`${CRM}/?eos=1`);
  const tabla = d.locator('.eq-panel', { has: d.getByRole('heading', { name: /Cómo viene cada equipo/ }) });
  await tabla.getByRole('link', { name: `Dirección ${RUN}` }).waitFor();
  assert.equal(await tabla.locator('tbody tr').count(), 2);
  await entra(d, 'Inicio de Dirección');
  await foto(d, '15-inicio-direccion');
  await c2.close();
});
