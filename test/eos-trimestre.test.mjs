// EOS, el trimestre (eosTrimestre.ts, src/eosReglas.ts; docs/EOS.md): el informe, el cierre de las rocas y las que siguen. Primero
// las cuentas solas y después contra `wrangler dev`. Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { claveTrimestre, diaAr, instanteAr, lunesDe, pasaA, sumarDias, trimestreACerrar, trimestreAnterior, trimestreDe, trimestreDeClave, trimestreSiguiente, verTrimestre } from '../src/eosReglas.ts';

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
const usuario = async (n, extra = {}) => { const email = `${n}.tri.${RUN}@formas.ar`, r = await ok('POST', '/users', { email, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id }; };
const filas = (sql) => JSON.parse(enLaBase(sql))[0].results;

// ---------- Las cuentas, sin servidor ----------

test('los trimestres, uno detrás del otro, también al cambiar de año', () => {
  const t = trimestreDe('2026-12-31');
  assert.equal(claveTrimestre(t), '2026-4');
  assert.equal(verTrimestre(t), 'T4 2026');
  assert.equal(claveTrimestre(trimestreSiguiente(t)), '2027-1');
  assert.equal(claveTrimestre(trimestreAnterior(trimestreDe('2027-01-01'))), '2026-4');
  for (const k of ['2026-1', '2026-2', '2026-3', '2027-4']) assert.equal(claveTrimestre(trimestreDeClave(k)), k);
  for (const k of ['2027-5', '2027-0', '27-1', '2027', '', null, undefined, '2027-1; DROP']) assert.equal(trimestreDeClave(k), null, String(k));
});
test('qué trimestre toca cerrar: el que pasó, mientras falte algo; si no, el de hoy', () => {
  const cual = (hoy, rs) => claveTrimestre(trimestreACerrar(hoy, rs.map(([vence, estado]) => ({ vence, estado }))));
  assert.equal(cual('2027-02-10', []), '2027-1', 'sin rocas, el de hoy');
  assert.equal(cual('2027-04-05', [['2027-03-31', 'abierta']]), '2027-1');
  assert.equal(cual('2027-06-20', [['2027-03-31', 'abierta'], ['2027-06-30', 'abierta']]), '2027-1', 'una sin cerrar no se olvida');
  assert.equal(cual('2027-04-05', [['2027-03-31', 'hecha'], ['2027-06-30', 'abierta']]), '2027-1', 'recién cerrado, se sigue viendo unas semanas');
  assert.equal(cual('2027-04-22', [['2027-03-31', 'hecha'], ['2027-06-30', 'abierta']]), '2027-2');
  assert.equal(cual('2027-04-05', [['2026-12-31', 'hecha'], ['2027-06-30', 'abierta']]), '2027-2', 'lo de hace dos trimestres no cuenta');
});
test('a qué trimestre pasa una roca: al que sigue del suyo, y nunca a uno que ya terminó', () => {
  const a = (vence, hoy) => claveTrimestre(pasaA(vence, hoy));
  assert.equal(a('2027-03-31', '2027-03-29'), '2027-2');
  assert.equal(a('2027-03-31', '2027-04-02'), '2027-2');
  assert.equal(a('2027-02-15', '2027-02-20'), '2027-2');
  assert.equal(a('2026-09-30', '2027-02-01'), '2027-1');
});

// ---------- Contra el servidor ----------

const hoy = diaAr(Date.now()), T = trimestreDe(hoy), SIG = trimestreSiguiente(T), ANT = trimestreAnterior(T);
let ana, beto, caro, jefa, dir, eq;
const tri = (e = dir, u = ana, de = claveTrimestre(T)) => ok('GET', `/eos/equipos/${e}/trimestre${de ? `?de=${de}` : ''}`, undefined, u);
const roca = async (titulo, duenio, extra = {}, e = dir, u = ana) => (await ok('POST', `/eos/equipos/${e}/rocas`, { titulo: `${titulo} ${RUN}`, duenio_id: duenio?.id ?? null, vence: T.hasta, ...extra }, u)).id;
const cerrar = (id, body, u = ana) => ok('PUT', `/eos/rocas/${id}/cierre`, body, u);
const una = (d, id) => d.cerrar.find((r) => r.id === id);

before(async () => {
  [ana, beto, caro, jefa] = await Promise.all([usuario('ana'), usuario('beto'), usuario('caro'), usuario('jefa', { profile: 'admin', role: 'admin' })]);
  dir = (await ok('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id], dia: 1, hora: '10:00' })).id;
  eq = (await ok('POST', '/eos/equipos', { nombre: `Ventas ${RUN}`, lider_id: beto.id, miembros: [beto.id, caro.id], dia: 2, hora: '10:00', padre_id: dir })).id;
});
after(() => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); });

test('el trimestre lo ve y lo cierra solo quien participa, ni siquiera otro administrador', async () => {
  const id = await roca('De la empresa', beto, { empresa: true });
  for (const u of [caro, jefa]) {
    await no(404, 'GET', `/eos/equipos/${dir}/trimestre`, undefined, u);
    await no(404, 'PUT', `/eos/rocas/${id}/cierre`, { hecha: true }, u);
  }
  assert.ok(una(await tri(), id));
  // Beto está en los dos: desde Ventas no se ve nada de Dirección.
  const v = await tri(eq, beto);
  assert.deepEqual([v.cerrar, v.nuevas, v.informe.rocas], [[], [], [0, 0]]);
  await no(400, 'GET', `/eos/equipos/${dir}/trimestre?de=2027-9`, undefined, ana);
  await ok('DELETE', `/eos/rocas/${id}`, undefined, ana).catch(() => cerrar(id, { hecha: false, sigue: 'baja' }));
});

test('la cierra su responsable o quien lidera; cómo sigue una de la empresa, solo quien lidera', async () => {
  const deAna = await roca('De Ana', ana), deBeto = await roca('De Beto', beto), empresa = await roca('Empresa de Beto', beto, { empresa: true });
  await no(403, 'PUT', `/eos/rocas/${deAna}/cierre`, { hecha: true }, beto);
  const d = await tri(dir, beto);
  assert.deepEqual([deAna, deBeto, empresa].map((id) => [una(d, id).edita, una(d, id).decide]), [[false, false], [true, true], [true, false]]);
  assert.deepEqual([deAna, deBeto, empresa].map((id) => una(d, id).empresa), [0, 0, 1]);
  await cerrar(deBeto, { hecha: false, sigue: 'pasa' }, beto);
  await cerrar(empresa, { hecha: false }, beto);
  await no(403, 'PUT', `/eos/rocas/${empresa}/cierre`, { hecha: false, sigue: 'pasa' }, beto);
  assert.equal(una(await tri(), empresa).sigue, null);
  await cerrar(empresa, { hecha: false, sigue: 'pasa' });
  const n = (await tri()).nuevas.find((r) => r.titulo.startsWith('Empresa de Beto'));
  assert.equal(n.empresa, 1, 'la que sigue también es de la empresa');
  // Ya decidido, quien la tiene a cargo no la da vuelta: ni desde acá ni desde la pestaña Rocas.
  assert.equal(una(await tri(dir, beto), empresa).edita, false);
  for (const hecha of [true, null, false]) await no(403, 'PUT', `/eos/rocas/${empresa}/cierre`, { hecha }, beto);
  await no(403, 'PATCH', `/eos/rocas/${empresa}`, { estado: 'hecha' }, beto);
  for (const b of [{ hecha: 'sí' }, {}, { hecha: false, sigue: 'otra' }, { hecha: false, sigue: 'achica' }, { hecha: false, sigue: 'achica', titulo: '  ' }]) await no(400, 'PUT', `/eos/rocas/${deAna}/cierre`, b, ana);
  assert.equal(una(await tri(), deAna).estado, 'abierta', 'nada de eso la tocó');
});

test('la que pasa es otra roca: con su responsable, lo que faltaba y el vínculo; la de antes queda como terminó', async () => {
  const id = await roca('Abrir el depósito', beto, { hecha_cuando: 'Sale el primer pedido', hitos: [{ titulo: 'Firmar', vence: hoy }, { titulo: 'Mudarse', vence: T.hasta }], vinculos: [{ url: 'https://example.com/plano', nombre: 'Plano' }] });
  const h = filas(`SELECT id FROM eos_hitos WHERE roca_id = ${id} ORDER BY vence, id`);
  await ok('PATCH', `/eos/hitos/${h[0].id}`, { hecho: true }, beto);
  const r = await cerrar(id, { hecha: false, sigue: 'pasa' });
  assert.equal(r.pasa_a.clave, claveTrimestre(SIG));
  let d = await tri();
  assert.deepEqual([una(d, id).estado, una(d, id).sigue, una(d, id).hitos], ['no_hecha', 'pasa', [1, 2]]);
  const n = d.nuevas.find((x) => x.id === r.pasa_a.id);
  assert.deepEqual([n.duenio_id, n.hitos, n.vence, n.viene], [beto.id, [0, 1], SIG.hasta, { de: verTrimestre(T), como: 'pasa', titulo: `Abrir el depósito ${RUN}` }]);
  const [f] = filas(`SELECT hecha_cuando, desde, (SELECT vence FROM eos_hitos WHERE roca_id = r.id) AS hito, (SELECT COUNT(*) FROM eos_vinculos WHERE cosa = 'roca' AND cosa_id = r.id) AS links FROM eos_rocas r WHERE id = ${n.id}`);
  assert.deepEqual(f, { hecha_cuando: 'Sale el primer pedido', desde: SIG.desde, hito: SIG.hasta, links: 1 });
  // Tocarlo dos veces no deja dos.
  assert.equal((await cerrar(id, { hecha: false, sigue: 'pasa' })).pasa_a.id, n.id);
  assert.equal(filas(`SELECT COUNT(*) AS n FROM eos_rocas WHERE viene_de = ${id}`)[0].n, 1);

  // Cambiar de idea: se achica (otro título), se baja (ya no está), vuelve a pasar (como estaba) y al final sí se hizo.
  await cerrar(id, { hecha: false, sigue: 'achica', titulo: `Solo la mesa ${RUN}` });
  d = await tri();
  assert.deepEqual([d.nuevas.find((x) => x.id === n.id).titulo, d.nuevas.find((x) => x.id === n.id).viene.como], [`Solo la mesa ${RUN}`, 'achica']);
  const ventana = async () => (await ok('GET', `/eos/equipos/${dir}`, undefined, ana)).rocas.map((x) => x.id);
  assert.ok((await ventana()).includes(n.id));
  await cerrar(id, { hecha: false, sigue: 'baja' });
  d = await tri();
  assert.equal(una(d, id).sigue, 'baja');
  assert.ok(!d.nuevas.some((x) => x.id === n.id) && !(await ventana()).includes(n.id), 'la que se retiró no queda en ningún lado');
  assert.equal((await cerrar(id, { hecha: false, sigue: 'pasa' })).pasa_a.id, n.id);
  assert.equal((await tri()).nuevas.find((x) => x.id === n.id).titulo, `Abrir el depósito ${RUN}`);
  assert.deepEqual((await tri()).nuevas.find((x) => x.id === n.id).hitos, [0, 1], 'los hitos no se repiten');
  await cerrar(id, { hecha: true });
  d = await tri();
  assert.deepEqual([una(d, id).estado, una(d, id).sigue, d.nuevas.some((x) => x.id === n.id)], ['hecha', null, false]);
  // Lo mismo si se cambia desde la pestaña Rocas.
  await cerrar(id, { hecha: false, sigue: 'pasa' });
  await ok('PATCH', `/eos/rocas/${id}`, { estado: 'abierta' }, ana);
  d = await tri();
  assert.deepEqual([una(d, id).estado, una(d, id).sigue, d.nuevas.some((x) => x.id === n.id)], ['abierta', null, false]);
  // Si la que siguió ya terminó, la de antes no se toca.
  await cerrar(id, { hecha: false, sigue: 'pasa' });
  await ok('PATCH', `/eos/rocas/${n.id}`, { estado: 'hecha' }, ana);
  for (const b of [{ hecha: true }, { hecha: null }, { hecha: false, sigue: 'baja' }, { hecha: false, sigue: 'achica', titulo: 'Otra' }]) await no(409, 'PUT', `/eos/rocas/${id}/cierre`, b, ana);
  await no(409, 'PATCH', `/eos/rocas/${id}`, { estado: 'hecha' }, ana);
  assert.equal(una(await tri(), id).estado, 'no_hecha');
});

test('con un número, pasa con el número y arranca del último valor; si el responsable ya no está, queda sin nadie', async () => {
  const num = (await ok('POST', `/eos/equipos/${dir}/numeros`, { nombre: `Tiendas ${RUN}`, duenio_id: beto.id, meta: 10 }, ana)).id, lunes = lunesDe(hoy);
  enLaBase(`INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${num}, '${sumarDias(lunes, -14)}', 4, 'x'), (${num}, '${sumarDias(lunes, -7)}', 7, 'x');`);
  const id = await roca('Abrir tiendas', caro.id ? beto : null, { numero_id: num, num_desde: 2, num_meta: 12 });
  enLaBase(`UPDATE eos_rocas SET duenio_id = ${caro.id} WHERE id = ${id}`);
  const { pasa_a } = await cerrar(id, { hecha: false, sigue: 'pasa' });
  assert.deepEqual(filas(`SELECT duenio_id, numero_id, num_desde, num_meta FROM eos_rocas WHERE id = ${pasa_a.id}`)[0], { duenio_id: null, numero_id: num, num_desde: 7, num_meta: 12 });
  assert.equal((await tri()).nuevas.find((r) => r.id === pasa_a.id).con_numero, true);
  // Una que empezó achicada no tenía hitos: si al final pasa tal cual, los trae.
  const otra = await roca('Empezó chica', beto, { hitos: [{ titulo: 'Falta', vence: T.hasta }] }), chica = (await cerrar(otra, { hecha: false, sigue: 'achica', titulo: 'Chica' })).pasa_a.id;
  assert.deepEqual((await tri()).nuevas.find((r) => r.id === chica).hitos, [0, 0]);
  await cerrar(otra, { hecha: false, sigue: 'pasa' });
  assert.deepEqual((await tri()).nuevas.find((r) => r.id === chica).hitos, [0, 1]);
  enLaBase(`UPDATE eos_numeros SET archivado_at = 'x' WHERE id = ${num}`);
});

test('el informe sale de lo cargado: sin lo que se bajó, sin la nota de una reunión a la que le falta alguien', async () => {
  const e = (await ok('POST', '/eos/equipos', { nombre: `Informe ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id], dia: 3, hora: '10:00', padre_id: dir })).id, at = (dia, hora = '12:00') => new Date(instanteAr(dia, hora)).toISOString();
  let d = await tri(e);
  assert.deepEqual([d.informe.reuniones, d.informe.rocas, d.informe.asuntos, d.informe.todos, d.informe.nota, d.informe.numeros], [0, [0, 0], [0, 0], [0, 0], null, [0, 0]], 'vacío, sin errores');
  for (const [n, estado] of [['Una', 'hecha'], ['Dos', 'no_hecha'], ['Tres', 'baja'], ['Cuatro', 'abierta']]) { const id = await roca(n, ana, {}, e); enLaBase(`UPDATE eos_rocas SET vence = '${ANT.hasta}', desde = '${ANT.desde}', estado = '${estado}' WHERE id = ${id}`); }
  const reunion = (dia, resumen, revelada) => filas(`INSERT INTO eos_reuniones (equipo_id, fecha, inicio, fin, minutos, paso_desde, paso_fin, terminada_at, nota_clave, notas_at, resumen, created_at) VALUES (${e}, '${dia}', '${at(dia)}', '${at(dia)}', '{}', '${at(dia)}', '${at(dia)}', '${at(dia)}', 'tri${RUN}${dia}', ${revelada ? `'${at(dia)}'` : 'NULL'}, '${JSON.stringify(resumen)}', '${at(dia)}') RETURNING id`)[0].id;
  const r1 = reunion(ANT.desde, { numeros: [1, 2], todos: [3, 4], resueltos: 1 }, true), r2 = reunion(ANT.hasta, { numeros: [1, 2], todos: [2, 2], resueltos: 1 }, false);
  reunion(sumarDias(ANT.desde, -1), { numeros: [0, 0], todos: [0, 9], resueltos: 0 }, true);
  const nota = (r, u, n, estado = 'presente') => `INSERT INTO eos_asistencia (reunion_id, user_id, estado) VALUES (${r}, ${u.id}, '${estado}'); INSERT INTO eos_notas (reunion_id, user_id, nota, at) VALUES (${r}, ${u.id}, ${n}, 'x');`;
  enLaBase(nota(r1, ana, 10) + nota(r1, beto, 7) + nota(r2, ana, 1));
  // Asuntos: resuelto el último día (cuenta), resuelto después (estaba pendiente al terminar), pendiente, borrado y uno de este trimestre.
  const asunto = (creado, resuelto, archivado) => `INSERT INTO eos_asuntos (equipo_id, titulo, plazo, resuelto_at, archivado_at, created_at) VALUES (${e}, 'Uno', 'semana', ${resuelto ? `'${resuelto}'` : 'NULL'}, ${archivado ? `'${archivado}'` : 'NULL'}, '${creado}');`;
  enLaBase(asunto(at(ANT.desde), at(ANT.hasta, '23:30')) + asunto(at(ANT.desde), at(T.desde, '00:10')) + asunto(at(ANT.desde)) + asunto(at(ANT.desde), null, at(ANT.hasta)) + asunto(at(T.desde)));
  // Un número: la semana es del trimestre en el que termina.
  const num = (await ok('POST', `/eos/equipos/${e}/numeros`, { nombre: 'Visitas', duenio_id: beto.id, meta: 5 }, ana)).id, sinDato = (await ok('POST', `/eos/equipos/${e}/numeros`, { nombre: 'Sin dato', meta: 5 }, ana)).id, l = lunesDe(ANT.desde);
  const semanas = [l, sumarDias(l, 7), sumarDias(l, 14)], corre = sumarDias(l, 6) >= ANT.desde;
  enLaBase(semanas.map((s, i) => `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${num}, '${s}', ${[6, 5, 2][i]}, 'x');`).join('') + `INSERT INTO eos_valores (numero_id, semana, valor, at) VALUES (${num}, '${sumarDias(l, -7)}', 0, 'x'), (${num}, '${lunesDe(T.desde) === T.desde ? T.desde : sumarDias(lunesDe(T.desde), 7)}', 0, 'x');`);
  d = await tri(e, beto, claveTrimestre(ANT));
  assert.ok(corre);
  assert.equal(d.informe.reuniones, 2);
  assert.deepEqual(d.informe.rocas, [1, 3], 'la que se bajó no cuenta');
  assert.deepEqual(d.informe.asuntos, [1, 3]);
  assert.deepEqual(d.informe.todos, [5, 6]);
  assert.deepEqual([d.informe.nota, d.informe.notas], [8.5, 1]);
  assert.deepEqual(d.informe.numeros, [1, 1]);
  const de = (id) => d.informe.detalle.find((x) => x.id === id);
  assert.deepEqual([de(num).semanas, de(num).bien, de(num).ultimo, de(num).en_meta, de(sinDato).semanas, de(sinDato).en_meta], [3, 2, 2, true, 0, null]);
  assert.ok(!JSON.stringify(d).includes('"notas":['), 'de las notas, solo el promedio');
  // Sin decir cuál, abre el que pasó: le queda una sin cerrar.
  assert.equal((await tri(e, ana, null)).trimestre.clave, claveTrimestre(ANT));
  assert.deepEqual((await tri(e, ana, null)).otros.map((x) => x.clave).slice(0, 2), [claveTrimestre(T), claveTrimestre(ANT)]);
  // La que venció en otro trimestre y sigue abierta aparece para cerrarla, pero no cuenta en este informe.
  const vieja = await roca('Vieja', ana, {}, e);
  enLaBase(`UPDATE eos_rocas SET vence = '${trimestreAnterior(ANT).hasta}' WHERE id = ${vieja}`);
  const x = await tri(e, ana, null);
  assert.ok(una(x, vieja));
  assert.deepEqual(x.informe.rocas, [1, 3]);
});

test('desde Claude: el informe, cerrar una roca y las mismas reglas', async () => {
  const t = (await ok('POST', '/tokens', { name: `EOS tri ${RUN}`, source: 'mcp', user_id: beto.id })).token;
  const pedir = async (name, args) => { const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); return (await res.json()).result; };
  const mcp = async (name, args) => { const r = await pedir(name, args); assert.ok(!r.isError, `${name}: ${r.content[0].text}`); return JSON.parse(r.content[0].text); };
  const id = await roca('Desde Claude', beto), deAna = await roca('Ajena', ana);
  const r = await mcp('eos_roca_cerrar', { id, hecha: false, sigue: 'achica', titulo: 'Lo que se puede' });
  const d = await mcp('eos_trimestre', { equipo: dir, trimestre: claveTrimestre(T) });
  assert.equal(una(d, id).sigue, 'achica');
  assert.equal(d.nuevas.find((x) => x.id === r.pasa_a.id).titulo, 'Lo que se puede');
  await mcp('eos_roca_cerrar', { id, hecha: null });
  assert.equal(una(await mcp('eos_trimestre', { equipo: dir, trimestre: claveTrimestre(T) }), id).estado, 'abierta');
  assert.ok((await pedir('eos_roca_cerrar', { id: deAna, hecha: true })).isError);
  assert.ok((await pedir('eos_trimestre', { equipo: 99999999 })).isError);
});
