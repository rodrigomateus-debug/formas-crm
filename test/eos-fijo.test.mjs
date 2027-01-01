// EOS, lo que cambia poco (eosFijo.ts, src/eosDiagrama.ts; docs/EOS.md): Responsables, la Visión, The Formas Way y qué números ve
// cada uno en su Inicio. Primero las cuentas solas y después contra `wrangler dev`. Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { ALTO, ANCHO, acomodar, debajo, anchoTexto, lineaDepende, lineaFlecha, lugarTexto, medida, puedeDepender } from '../src/eosDiagrama.ts';
import { numerosDeInicio, trimestreDe } from '../src/eosReglas.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const quien = (u) => (u ? { 'x-dev-user': u.email } : {});
async function api(method, path, body, user) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...quien(user) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const no = async (estado, ...a) => { const r = await api(...a); assert.equal(r.status, estado, `${a[0]} ${a[1]} ${JSON.stringify(a[2])}: ${JSON.stringify(r.data)}`); return r.data; };
const usuario = async (n, extra = {}) => { const email = `${n}.fij.${RUN}@formas.ar`, r = await ok('POST', '/users', { email, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id }; };
let ana, beto, caro, jefa, eq, otro;
const fijo = async (u = ana, e = eq) => (await ok('GET', `/eos/equipos/${e}`, undefined, u)).fijo;
const diagrama = (body, u = ana) => ok('PUT', `/eos/equipos/${eq}/responsables`, body, u);
const nueva = async (f) => (await diagrama({ funciones: [f] })).ids[0];

// ---------- Las cuentas, sin servidor ----------

const EQUIPO = [{ id: 1, padre_id: null }, { id: 2, padre_id: 1 }, { id: 3, padre_id: 1 }, { id: 4, padre_id: 2 }, { id: 5, padre_id: 4 }, { id: 6, padre_id: 99 }];
test('el diagrama se acomoda sin que dos funciones se pisen, y la que alguien movió queda donde la dejó', () => {
  const p = acomodar(EQUIPO), v = [...p.entries()];
  assert.equal(p.size, EQUIPO.length, 'están todas, también la que dependía de una que ya no está');
  for (const [i, a] of v) for (const [j, b] of v) if (i < j) assert.ok(Math.abs(a[0] - b[0]) >= ANCHO || Math.abs(a[1] - b[1]) >= ALTO, `${i} y ${j} se pisan: ${a} ${b}`);
  for (const n of EQUIPO) if (p.has(n.padre_id)) assert.ok(p.get(n.id)[1] > p.get(n.padre_id)[1], 'la que depende va más abajo');
  assert.deepEqual(acomodar([...EQUIPO.slice(0, 4), { id: 5, padre_id: 4, x: 900, y: 10 }]).get(5), [900, 10]);
  const m = medida(p);
  assert.ok(m.w >= ANCHO * 2 && m.h >= ALTO * 3);
  assert.deepEqual(medida(new Map()), { x: 0, y: 0, w: ANCHO, h: ALTO });
});
test('nadie depende de sí mismo ni de alguien que tiene debajo, y una vuelta guardada por error no cuelga la pantalla', () => {
  assert.deepEqual(debajo(EQUIPO, 1), [2, 4, 5, 3]);
  assert.equal(puedeDepender(EQUIPO, 1, 5), false);
  assert.equal(puedeDepender(EQUIPO, 2, 2), false);
  assert.equal(puedeDepender(EQUIPO, 5, 3), true);
  assert.equal(puedeDepender(EQUIPO, 5, null), true);
  const vuelta = [{ id: 1, padre_id: 2 }, { id: 2, padre_id: 1 }];
  assert.deepEqual(debajo(vuelta, 1), [2]);
  assert.equal(acomodar(vuelta).size, 0);
});
test('las líneas salen de una función y llegan a la otra, esté donde esté', () => {
  const p = new Map([[1, [0, 0]], [2, [250, 102]], [3, [700, 0]], [4, [10, 200]], [5, [20, 72]]]);
  for (const [a, b] of [[1, 2], [1, 3], [1, 4], [1, 5], [3, 1]]) assert.match(lineaDepende(p.get(a), p.get(b)), /^M[-\d.]+ [-\d.]+[VC]/);
  for (const [a, b] of [[1, 2], [1, 3], [1, 4], [3, 1]]) { const f = lineaFlecha(p, a, b); assert.ok(f.d.startsWith('M') && Number.isFinite(f.x) && Number.isFinite(f.y) && !f.d.includes('NaN')); }
  assert.equal(lineaFlecha(p, 1, 9), null);
  assert.equal(lineaDepende(p.get(1), undefined), '');
});
test('lo que dice una flecha nunca tapa una función: si no entra cerca, no se escribe en el diagrama', () => {
  const juntas = new Map([[1, [0, 0]], [2, [ANCHO + 36, 0]]]), tapa = (p, [x, y], t) => [...p.values()].some(([a, b]) => x + anchoTexto(t) / 2 > a && x - anchoTexto(t) / 2 < a + ANCHO && y + 12 > b && y - 12 < b + ALTO);
  const t = 'le avisa qué hay que entregar', l = lugarTexto(juntas, lineaFlecha(juntas, 1, 2), t);
  assert.ok(l && !tapa(juntas, l, t), 'corre el texto para arriba o para abajo');
  const llenas = new Map([1, 2, 3].flatMap((n) => [[n, [0, (n - 2) * (ALTO + 14)]], [n + 3, [ANCHO + 60, (n - 2) * (ALTO + 14)]]]));
  assert.equal(lugarTexto(llenas, lineaFlecha(llenas, 2, 5), t), null);
  assert.ok(lugarTexto(llenas, lineaFlecha(llenas, 2, 5), 'ok'), 'un texto corto entra entre las dos');
  assert.equal(lugarTexto(llenas, null, t), null);
});
test('el trimestre de cada día', () => {
  assert.deepEqual(trimestreDe('2027-01-01'), { anio: 2027, n: 1, desde: '2027-01-01', hasta: '2027-03-31' });
  assert.deepEqual(trimestreDe('2027-06-30'), { anio: 2027, n: 2, desde: '2027-04-01', hasta: '2027-06-30' });
  assert.deepEqual(trimestreDe('2027-12-31'), { anio: 2027, n: 4, desde: '2027-10-01', hasta: '2027-12-31' });
});
test('en el Inicio van los que tiene a cargo y, hasta cinco, los de su función; o los que eligió', () => {
  const ns = [[1, 9, null], [2, 8, 'nc_abiertas'], [3, 8, 'ventas_semana'], [4, 9, 'entregas_a_tiempo'], [5, 8, 'ventas_mes'], [6, 8, null]].map(([id, duenio_id, fuente]) => ({ id, duenio_id, fuente }));
  const ids = (...a) => numerosDeInicio(ns, ...a).map((n) => n.id);
  assert.deepEqual(ids(9, ['ventas'], null), [1, 4, 5, 3], 'lo suyo y después lo de Ventas, en su orden; lo cargado a mano por otro, no');
  assert.deepEqual(ids(7, ['produccion'], null), [4, 2]);
  assert.deepEqual(ids(7, ['marketing', 'produccion'], null), [4, 2], 'con dos funciones, lo de las dos');
  assert.deepEqual(ids(9, ['ventas'], [6]), [6]);
  assert.deepEqual(ids(9, ['ventas'], []), []);
  const muchos = Array.from({ length: 7 }, (_, i) => ({ id: i, duenio_id: 9, fuente: null }));
  assert.equal(numerosDeInicio([...muchos, ns[4]], 9, ['ventas'], null).length, 7, 'los que tiene a cargo no se cortan');
});

// ---------- Contra el servidor ----------

before(async () => {
  [ana, beto, caro, jefa] = await Promise.all([usuario('ana'), usuario('beto', { profile: 'produccion' }), usuario('caro'), usuario('jefa', { profile: 'admin', role: 'admin' })]);
  eq = (await ok('POST', '/eos/equipos', { nombre: `Fijo ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id], dia: 1, hora: '10:00' })).id;
  otro = (await ok('POST', '/eos/equipos', { nombre: `Otro ${RUN}`, lider_id: caro.id, miembros: [caro.id, beto.id], dia: 2, hora: '10:00', padre_id: eq })).id;
});
after(() => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); });

test('Responsables, la Visión y The Formas Way los ve y los cambia solo quien participa, ni siquiera otro administrador', async () => {
  const meta = (await ok('POST', `/eos/equipos/${eq}/metas`, { titulo: 'Crecer', anio: 2027 }, beto)).id, pro = (await ok('POST', `/eos/equipos/${eq}/procesos`, { nombre: 'Entregar' }, beto)).id;
  for (const u of [caro, jefa]) {
    await no(404, 'GET', `/eos/equipos/${eq}/fijo`, undefined, u);
    await no(404, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ nombre: 'No va' }] }, u);
    await no(404, 'PUT', `/eos/equipos/${eq}/vision`, { foco: 'No va' }, u);
    await no(404, 'POST', `/eos/equipos/${eq}/metas`, { titulo: 'No va' }, u);
    await no(404, 'PATCH', `/eos/metas/${meta}`, { titulo: 'No va' }, u);
    await no(404, 'DELETE', `/eos/metas/${meta}`, undefined, u);
    await no(404, 'POST', `/eos/equipos/${eq}/procesos`, { nombre: 'No va' }, u);
    await no(404, 'PATCH', `/eos/procesos/${pro}`, { nombre: 'No va' }, u);
    await no(404, 'DELETE', `/eos/procesos/${pro}`, undefined, u);
    await no(404, 'PUT', `/eos/equipos/${eq}/inicio`, { numeros: [] }, u);
  }
  // Beto está en los dos equipos: en el otro no aparece nada de este.
  const suyo = await fijo(beto, otro);
  assert.deepEqual([suyo.funciones, suyo.metas, suyo.procesos, suyo.vision], [[], [], [], null]);
  assert.equal((await fijo(beto)).metas[0].titulo, 'Crecer');
});

test('en Personas, cada uno ve solo los equipos en los que está; quien los arma, todos', async () => {
  const nuestros = (f) => f.equipos.lista.filter((q) => [eq, otro].includes(q.id)).map((q) => [q.id, q.manda, [...q.miembros].sort((a, b) => a - b)]);
  const de = await fijo(ana), dos = await fijo(beto), ids = (...us) => us.map((u) => u.id).sort((a, b) => a - b);   // se crean a la vez: el orden de los ids cambia
  assert.equal(de.equipos.todos, false);
  assert.deepEqual(nuestros(de), [[eq, true, ids(ana, beto)]]);
  assert.deepEqual(de.equipos.lista.map((q) => q.id), [eq], 'de los demás equipos no sale ni el nombre');
  assert.deepEqual(nuestros(dos), [[eq, false, ids(ana, beto)], [otro, false, ids(beto, caro)]]);
  // Un superadmin que participa de uno los ve todos, para poder sumar gente; el contenido del otro sigue sin verlo.
  enLaBase(`UPDATE users SET superadmin = 1 WHERE id = ${jefa.id}`);
  await ok('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, beto.id, jefa.id] }, ana);
  const todos = await fijo(jefa);
  assert.equal(todos.equipos.todos, true);
  assert.deepEqual(nuestros(todos).map((q) => [q[0], q[1]]), [[eq, true], [otro, true]]);
  await no(404, 'GET', `/eos/equipos/${otro}/fijo`, undefined, jefa);
  await ok('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, beto.id] }, ana);
  enLaBase(`UPDATE users SET superadmin = 0 WHERE id = ${jefa.id}`);
});

test('una función es de una sola persona: del Hub, aunque no participe, o con su nombre; y puede quedar sin cubrir', async () => {
  const dir = await nueva({ nombre: 'Dirección', user_id: ana.id, hace: ['Rumbo', ' ', 'Equipo'] });
  const ven = await nueva({ nombre: 'Ventas', user_id: caro.id, padre_id: dir });
  const ext = await nueva({ nombre: 'Flete', persona: 'Transporte Inventado', padre_id: dir });
  const sin = await nueva({ nombre: 'Compras', padre_id: dir });
  const fs = (await fijo()).funciones, de = (id) => fs.find((f) => f.id === id);
  assert.deepEqual(de(dir).hace, ['Rumbo', 'Equipo']);
  assert.equal(de(ven).user_id, caro.id);
  assert.deepEqual([de(ext).user_id, de(ext).persona], [null, 'Transporte Inventado']);
  assert.deepEqual([de(sin).user_id, de(sin).persona, de(sin).se_fue], [null, null, false]);
  await diagrama({ funciones: [{ id: ext, user_id: beto.id }] });
  assert.deepEqual([(await fijo()).funciones.find((f) => f.id === ext)].map((f) => [f.user_id, f.persona])[0], [beto.id, null], 'al pasársela a alguien del Hub, el nombre escrito se va');
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ id: ext, user_id: 99999999 }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ nombre: '' }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ id: ext, area: 'inventada' }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, {}, ana);
});

test('si quien cubre una función deja de usar el Hub, queda marcada para pasársela a otro', async () => {
  const d = await usuario('dani'), id = await nueva({ nombre: 'Muestras', user_id: d.id });
  assert.equal((await fijo()).funciones.find((f) => f.id === id).se_fue, false);
  await ok('PATCH', `/users/${d.id}`, { active: false });
  assert.equal((await fijo()).funciones.find((f) => f.id === id).se_fue, true);
});

test('mover, colgar de otra y deshacer entran enteros o no entran; nunca queda una vuelta', async () => {
  const a = await nueva({ nombre: 'A' }), b = await nueva({ nombre: 'B', padre_id: a }), c = await nueva({ nombre: 'C', padre_id: b }), z = await nueva({ nombre: 'Z' });
  const de = async (id) => (await fijo()).funciones.find((f) => f.id === id);
  await diagrama({ funciones: [{ id: b, x: 340.4, y: 120 }, { id: c, x: 360, y: 200 }] });
  assert.deepEqual([(await de(b)).x, (await de(b)).y], [340, 120]);
  assert.match((await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ id: z, nombre: 'Z cambiada' }, { id: a, padre_id: c }] }, ana)).error, /está debajo/);
  assert.equal((await de(z)).nombre, 'Z', 'lo otro del mismo pedido tampoco entró');
  await diagrama({ funciones: [{ id: b, padre_id: z }] });
  assert.deepEqual([(await de(b)).padre_id, (await de(b)).x, (await de(c)).x], [z, null, null], 'al cambiar de quién depende, ella y las de abajo se acomodan solas');
  await diagrama({ funciones: [{ id: b, padre_id: a, x: 340, y: 120 }, { id: c, x: 360, y: 200 }] });
  assert.deepEqual([(await de(b)).padre_id, (await de(b)).x, (await de(c)).x], [a, 340, 360], 'deshacer la deja donde estaba');
  // Dos cambios que juntos no hacen una vuelta valen, aunque uno solo la haría.
  await diagrama({ funciones: [{ id: a, padre_id: c }, { id: b, padre_id: null }] });
  assert.deepEqual([(await de(a)).padre_id, (await de(b)).padre_id], [c, null]);
  await diagrama({ funciones: [{ id: a, padre_id: null }, { id: b, padre_id: a }] });
  const ajena = (await ok('PUT', `/eos/equipos/${otro}/responsables`, { funciones: [{ nombre: 'Ajena' }] }, caro)).ids[0];
  await no(404, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ id: ajena, nombre: 'Mía' }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ id: b, padre_id: ajena }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ nombre: 'Nueva', padre_id: ajena }] }, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { flechas: [{ de_id: b, a_id: ajena }] }, ana);
});

test('las flechas: con qué le pasa, una sola entre dos, y se van con su función; al volver, vuelven', async () => {
  const a = await nueva({ nombre: 'Vende' }), b = await nueva({ nombre: 'Produce', padre_id: a }), c = await nueva({ nombre: 'Imprime', padre_id: b });
  const entre = async () => (await fijo()).flechas.filter((f) => [a, b, c].includes(f.de_id));
  await diagrama({ flechas: [{ de_id: a, a_id: b, texto: 'El pedido aprobado' }, { de_id: a, a_id: c }] });
  await diagrama({ flechas: [{ de_id: a, a_id: b, texto: 'El pedido y el boceto' }] }, beto);
  assert.deepEqual((await entre()).map((f) => [f.de_id, f.a_id, f.texto]), [[a, b, 'El pedido y el boceto'], [a, c, null]]);
  await no(400, 'PUT', `/eos/equipos/${eq}/responsables`, { flechas: [{ de_id: a, a_id: a }] }, ana);
  await diagrama({ funciones: [{ id: b, archivada: true }] });
  let f = await fijo();
  assert.ok(!f.funciones.some((x) => x.id === b));
  assert.equal(f.funciones.find((x) => x.id === c).padre_id, a, 'lo que tenía debajo pasa a la de arriba');
  assert.equal((await entre()).length, 1);
  // Deshacer: la misma ruta, con lo de antes.
  await diagrama({ funciones: [{ id: b, archivada: false }, { id: c, padre_id: b }] });
  f = await fijo();
  assert.equal(f.funciones.find((x) => x.id === c).padre_id, b);
  assert.equal((await entre()).length, 2);
  await diagrama({ sacar_flechas: [(await entre())[0].id] });
  assert.equal((await entre()).length, 1);
});

test('la Visión se escribe de a partes; una roca dice a qué meta responde, y al borrar la meta la roca queda', async () => {
  await ok('PUT', `/eos/equipos/${eq}/vision`, { valores: ['Cumplimos', 'Lo simple primero'], foco: 'Regalos que se usan' }, beto);
  await ok('PUT', `/eos/equipos/${eq}/vision`, { foto_3: 'Dos depósitos\nVeinte personas', foco: '' }, ana);
  const v = (await fijo()).vision;
  assert.deepEqual([v.valores, v.foco, v.foto_3, v.meta_10], [['Cumplimos', 'Lo simple primero'], null, ['Dos depósitos', 'Veinte personas'], null]);
  await no(400, 'PUT', `/eos/equipos/${eq}/vision`, {}, ana);
  await no(400, 'PUT', `/eos/equipos/${eq}/vision`, { valores: Array.from({ length: 9 }, (_, i) => `Valor ${i}`) }, ana);
  const m = (await ok('POST', `/eos/equipos/${eq}/metas`, { titulo: 'Abrir el segundo depósito', anio: 2027 }, ana)).id, ajena = (await ok('POST', `/eos/equipos/${otro}/metas`, { titulo: 'De otro' }, caro)).id;
  const r = (await ok('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'Elegir el lugar', vence: '2027-03-31', meta_id: m }, ana)).id;
  const roca = async () => (await ok('GET', `/eos/equipos/${eq}`, undefined, ana)).rocas.find((x) => x.id === r);
  assert.equal((await roca()).meta_id, m);
  await no(400, 'PATCH', `/eos/rocas/${r}`, { meta_id: ajena }, ana);
  await ok('PATCH', `/eos/metas/${m}`, { titulo: 'Tener dos depósitos' }, beto);
  assert.equal((await fijo()).metas.find((x) => x.id === m).titulo, 'Tener dos depósitos');
  await ok('DELETE', `/eos/metas/${m}`, undefined, beto);
  assert.equal((await roca()).meta_id, null);
  await no(400, 'POST', `/eos/equipos/${eq}/metas`, { titulo: 'Sin año', anio: 1 }, ana);
});

test('un reconocimiento puede ir por uno de los valores de la Visión, y queda como estaba escrito', async () => {
  await ok('PUT', `/eos/equipos/${eq}/vision`, { valores: ['Cumplimos'] }, ana);
  await no(400, 'POST', `/eos/equipos/${eq}/titulares`, { tipo: 'reconocimiento', texto: 'Bien ahí', para_id: beto.id, valor: 'Otro' }, ana);
  const { id } = await ok('POST', `/eos/equipos/${eq}/titulares`, { tipo: 'reconocimiento', texto: 'Llegó a tiempo', para_id: beto.id, valor: 'Cumplimos' }, ana);
  await ok('PUT', `/eos/equipos/${eq}/vision`, { valores: ['Siempre cumplimos'] }, ana);
  assert.equal((await ok('GET', `/eos/equipos/${eq}`, undefined, beto)).titulares.find((t) => t.id === id).valor, 'Cumplimos');
});

test('un proceso lo cambia su responsable o quien lidera; los pasos llevan a pantallas del Hub y se cuenta cuántas veces falló', async () => {
  const num = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'Entregas', duenio_id: beto.id, meta: 95, unidad: 'pct' }, ana)).id;
  const { id } = await ok('POST', `/eos/equipos/${eq}/procesos`, { nombre: 'Cobrar', numero_id: num, pasos: ['Mandar la factura', { texto: 'Ver quién debe', ruta: '/facturacion' }, { texto: ' ' }], borrador: true }, ana);
  const ver = async (u) => (await fijo(u)).procesos.find((p) => p.id === id);
  let p = await ver(ana);
  assert.deepEqual(p.pasos.map((x) => [x.texto, x.ruta]), [['Mandar la factura', null], ['Ver quién debe', '/facturacion']]);
  assert.ok(p.pasos[1].pantalla && typeof p.pasos[1].abre === 'boolean');
  assert.equal(p.borrador, true);
  assert.equal((await ver(beto)).edita, true, 'sin responsable, lo cambia cualquiera');
  await ok('PATCH', `/eos/procesos/${id}`, { duenio_id: ana.id, borrador: false, detalle_url: 'https://ejemplo.com/cobrar' }, beto);
  assert.equal((await ver(beto)).edita, false);
  await no(403, 'PATCH', `/eos/procesos/${id}`, { nombre: 'No va' }, beto);
  await no(403, 'DELETE', `/eos/procesos/${id}`, undefined, beto);
  for (const mal of [{ pasos: [{ texto: 'x', ruta: '/no-existe' }] }, { detalle_url: 'javascript:alert(1)' }, { duenio_id: caro.id }, { numero_id: 99999999 }, { pasos: Array.from({ length: 13 }, () => 'paso') }]) await no(400, 'PATCH', `/eos/procesos/${id}`, mal, ana);
  // El asunto dice qué proceso falló.
  const as = (await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'Factura sin mandar', proceso_id: id }, beto)).id, as2 = (await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'Otra vez' }, beto)).id;
  await ok('PATCH', `/eos/asuntos/${as2}`, { proceso_id: id }, beto);
  enLaBase(`INSERT INTO eos_asuntos (equipo_id, titulo, proceso_id, created_at) VALUES (${eq}, 'De hace un año', ${id}, '2020-01-10T12:00:00.000Z')`);
  p = await ver(ana);
  assert.deepEqual(p.fallas.map((f) => f.id).sort(), [as, as2].sort(), 'solo los de este trimestre');
  const ajeno = (await ok('POST', `/eos/equipos/${otro}/procesos`, { nombre: 'Ajeno' }, caro)).id;
  await no(400, 'PATCH', `/eos/asuntos/${as}`, { proceso_id: ajeno }, beto);
  await ok('DELETE', `/eos/procesos/${id}`, undefined, ana);
  assert.equal(await ver(ana), undefined);
});

test('al salir alguien del equipo, sus procesos quedan sin responsable y su función sigue a su nombre', async () => {
  const d = await usuario('eli');
  await ok('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, beto.id, d.id] }, ana);
  const p = (await ok('POST', `/eos/equipos/${eq}/procesos`, { nombre: 'Comprar', duenio_id: d.id }, ana)).id, f = await nueva({ nombre: 'Compradora', user_id: d.id });
  await ok('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, beto.id] }, ana);
  const x = await fijo();
  assert.equal(x.procesos.find((y) => y.id === p).duenio_id, null);
  assert.equal(x.funciones.find((y) => y.id === f).user_id, d.id);
});

test('el Inicio muestra lo de su función, y cada uno puede elegir sin cambiárselo a los demás', async () => {
  // Lo lidera alguien de administración: los números que carga solo el Hub los suma quien ve toda la empresa.
  const eq = (await ok('POST', '/eos/equipos', { nombre: `Inicio ${RUN}`, lider_id: jefa.id, miembros: [jefa.id, beto.id], dia: 4, hora: '10:00' })).id;
  const nc = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'No conformidades', duenio_id: jefa.id, meta: 2, regla: 'max', fuente: 'nc_abiertas' }, jefa)).id;
  const vm = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'Ventas del mes', duenio_id: jefa.id, meta: 1, fuente: 'ventas_mes', unidad: 'pesos' }, jefa)).id;
  const mio = async (u) => (await ok('GET', '/eos/mio', undefined, u)).equipos.find((e) => e.id === eq);
  let m = await mio(beto);
  assert.ok(m.ve.includes(nc) && !m.ve.includes(vm), 'por su perfil, Producción');
  assert.deepEqual(m.numeros.map((n) => n.id).sort(), [...m.ve].sort());
  await ok('PUT', `/eos/equipos/${eq}/responsables`, { funciones: [{ nombre: 'Atiende clientes', user_id: beto.id, area: 'ventas' }] }, beto);
  m = await mio(beto);
  assert.ok(m.ve.includes(vm) && !m.ve.includes(nc), 'la función manda sobre el perfil');
  assert.ok(m.funciones.includes('Atiende clientes'));
  await ok('PUT', `/eos/equipos/${eq}/inicio`, { numeros: [nc] }, beto);
  m = await mio(beto);
  assert.deepEqual([m.ve, m.eligio], [[nc], true]);
  assert.equal((await mio(jefa)).eligio, false);
  await ok('PUT', `/eos/equipos/${eq}/inicio`, { numeros: null }, beto);
  assert.equal((await mio(beto)).eligio, false);
  await no(400, 'PUT', `/eos/equipos/${eq}/inicio`, { numeros: [99999999] }, beto);
});

test('todo se maneja también desde Claude, con los mismos permisos', async () => {
  const t = (await ok('POST', '/tokens', { name: `EOS ${RUN}`, source: 'mcp', user_id: beto.id })).token;
  const pedir = async (name, args) => { const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); return (await res.json()).result; };
  const mcp = async (name, args) => { const r = await pedir(name, args); assert.ok(!r.isError, `${name}: ${r.content[0].text}`); return JSON.parse(r.content[0].text); };
  const { ids: [f] } = await mcp('eos_responsables_guardar', { equipo: eq, funciones: [{ nombre: `Desde Claude ${RUN}`, hace: ['Una cosa'] }] });
  await mcp('eos_vision_guardar', { equipo: eq, meta_10: 'Ser los primeros' });
  const meta = (await mcp('eos_meta_guardar', { equipo: eq, titulo: 'Crecer desde Claude', anio: 2027 })).id, pro = (await mcp('eos_proceso_guardar', { equipo: eq, nombre: 'Vender', pasos: [{ texto: 'Llamar' }], borrador: true })).id;
  const r = (await mcp('eos_roca_guardar', { equipo: eq, titulo: 'Roca de Claude', vence: '2027-03-31', meta_id: meta })).id;
  const a = (await mcp('eos_asunto_guardar', { equipo: eq, titulo: 'Falló vender', proceso_id: pro })).id;
  const x = await mcp('eos_fijo', { equipo: eq });
  assert.ok(x.funciones.some((y) => y.id === f) && x.vision.meta_10 === 'Ser los primeros' && x.metas.some((y) => y.id === meta));
  assert.deepEqual(x.procesos.find((y) => y.id === pro).fallas.map((y) => y.id), [a]);
  assert.ok(x.pantallas.length && x.areas.length);
  const todo = await mcp('eos', { equipo: eq });
  assert.equal(todo.fijo, undefined, 'lo que cambia poco va aparte, para no alargar la respuesta');
  assert.equal(todo.rocas.find((y) => y.id === r).meta_id, meta);
  await mcp('eos_meta_guardar', { id: meta, borrar: true });
  await mcp('eos_inicio_numeros', { equipo: eq });
  assert.ok((await pedir('eos_fijo', { equipo: 99999999 })).isError);
});
