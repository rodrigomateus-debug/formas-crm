// EOS (eosEquipos.ts, eosReunion.ts, eosNumeros.ts; docs/EOS.md): quién ve y quién cambia, el tablero con sus números automáticos,
// la reunión que avanza sola y la nota que nadie ve hasta que cargaron todos. Contra `wrangler dev`. Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, horaAr, lunesDe, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body, user, extra = {}) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { 'x-dev-user': user.email } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }).then((r) => ({ email: `${n}.${RUN}@formas.ar`, id: r.id ?? r.user?.id }));
const hoy = diaAr(Date.now()), semanas = semanasCerradas(hoy);
let ana, beto, caro, dani, admin, eq;
const ver = (u = ana, id = eq) => ok('GET', `/eos/equipos/${id}`, undefined, u);

before(async () => {
  [ana, beto, caro, dani] = [await usuario('ana'), await usuario('beto'), await usuario('caro'), await usuario('dani')];
  admin = await usuario('admin', { role: 'admin', profile: 'admin' });
  // Sin nombrar a nadie, las pruebas entran como el administrador principal, que es superadmin.
  eq = (await ok('POST', '/eos/equipos', { nombre: `Dirección ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id, caro.id], dia: 1, hora: '12:00' })).id;
});

after(() => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); });

test('solo quien dirige la empresa crea equipos, y el líder arma el suyo', async () => {
  for (const u of [ana, admin]) assert.equal((await api('POST', '/eos/equipos', { nombre: 'Otro', lider_id: u.id, miembros: [u.id] }, u)).status, 403);
  await ok('PATCH', `/eos/equipos/${eq}`, { hora: '10:30' }, ana);
  assert.equal((await api('PATCH', `/eos/equipos/${eq}`, { lider_id: beto.id }, ana)).status, 403);
  assert.equal((await api('PATCH', `/eos/equipos/${eq}`, { nombre: 'x' }, beto)).status, 403);
  assert.equal((await api('PATCH', `/eos/equipos/${eq}`, { minutos: [5, 5, 5] }, ana)).status, 400);
  assert.equal((await api('PATCH', `/eos/equipos/${eq}`, { padre_id: eq })).status, 400, 'no depende de sí mismo');
  const mira = await usuario('mira', { role: 'viewer' });
  assert.equal((await api('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, beto.id, caro.id, mira.id] }, ana)).status, 400, '«Solo mira» no participa');
});

test('quien no participa no ve nada: ni otro administrador, ni quien arma los equipos, ni con «Ver como»', async () => {
  const num = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'Reservado', duenio_id: beto.id, meta: 5 }, ana)).id;
  const asu = (await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'Algo del equipo' }, beto)).id;
  for (const u of [dani, admin, undefined]) {
    for (const [m, p, b] of [['GET', `/eos/equipos/${eq}`], ['GET', `/eos/equipos/${eq}/pulso`], ['GET', `/eos/equipos/${eq}/reuniones`], ['POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'x' }], ['PATCH', `/eos/asuntos/${asu}`, { titulo: 'x' }],
      ['PUT', `/eos/asuntos/${asu}/voto`, { voto: true }], ['PUT', `/eos/numeros/${num}/valor`, { valor: 1 }], ['DELETE', `/eos/numeros/${num}`], ['POST', `/eos/equipos/${eq}/reunion`, {}]]) {
      assert.equal((await api(m, p, b, u)).status, 404, `${m} ${p}`);
    }
    assert.ok(!(await ok('GET', '/eos', undefined, u)).equipos.some((e) => e.id === eq));
  }
  assert.equal((await api('GET', `/eos/equipos/${eq}`, undefined, undefined, { 'x-ver-como': String(ana.id) })).status, 404, '«Ver como» no abre lo que quien mira no ve');
  assert.equal((await ok('GET', '/meta', undefined, undefined, )).eos.configura, true);
  assert.equal((await ok('GET', '/meta', undefined, dani)).eos.participa, false);
  assert.equal((await ok('GET', '/meta', undefined, ana)).eos.participa, true);
  const conf = await ok('GET', '/eos/config');
  assert.ok(conf.equipos.some((e) => e.id === eq) && !JSON.stringify(conf).includes('Reservado'), 'el armado no trae lo de adentro');
  assert.equal((await api('GET', '/eos/config', undefined, admin)).status, 403);
  await ok('DELETE', `/eos/numeros/${num}`, undefined, ana);
  await ok('DELETE', `/eos/asuntos/${asu}`, undefined, beto);
});

test('el tablero: cada uno carga lo suyo, por semana cerrada, y el líder elige los números', async () => {
  assert.equal((await api('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'x' }, beto)).status, 403);
  const id = (await ok('POST', `/eos/equipos/${eq}/numeros`, { nombre: 'Cobranza vencida', duenio_id: beto.id, meta: 30, regla: 'max', unidad: 'pesos' }, ana)).id;
  assert.equal((await api('PUT', `/eos/numeros/${id}/valor`, { valor: 1 }, caro)).status, 403);
  await ok('PUT', `/eos/numeros/${id}/valor`, { valor: 27.5 }, beto);
  await ok('PUT', `/eos/numeros/${id}/valor`, { valor: 31, semana: sumarDias(semanas[1], 3) }, beto);
  assert.equal((await api('PUT', `/eos/numeros/${id}/valor`, { valor: 1, semana: lunesDe(hoy) }, beto)).status, 400, 'esta semana todavía no cerró');
  assert.deepEqual((await ver()).numeros.find((n) => n.id === id).valores.slice(0, 3), [27.5, 31, null]);
  await ok('PUT', `/eos/numeros/${id}/valor`, { valor: null }, beto);
  assert.equal((await ver()).numeros.find((n) => n.id === id).valores[0], null);
  assert.equal((await api('POST', `/eos/equipos/${eq}/numeros`, { fuente: 'ventas_semana' }, ana)).status, 403, 'los de la empresa los suma un administrador o Dirección');
});

test('los números automáticos salen de los pedidos, y lo que ya quedó fijo no cambia', async () => {
  await ok('PATCH', `/users/${ana.id}`, { direccion: 1 });
  const dia = sumarDias(semanas[2], 2), viejo = sumarDias(semanas[2], 1);
  const antes = JSON.parse(enLaBase(`SELECT COUNT(*) AS n FROM records WHERE object_type = 'order' AND archived = 0 AND json_extract(props, '$.fecha_pedido') BETWEEN '${semanas[2]}' AND '${sumarDias(semanas[2], 6)}' AND UPPER(json_extract(props, '$.unidad_de_negocio')) = 'CORPORATE' AND json_extract(props, '$.hs_pipeline_stage') != '3c85a297-e9ce-400b-b42e-9f16853d69d6'`))[0].results[0].n;
  const pedido = (nombre, etapa, extra = {}) => enLaBase(`INSERT INTO records (object_type, name, props, amount, created_at, updated_at, source) VALUES ('order', '${nombre}', '${JSON.stringify({ hs_order_name: nombre, fecha_pedido: dia, unidad_de_negocio: 'CORPORATE', hs_pipeline_stage: etapa, ...extra })}', 1000, '${dia}T15:00:00.000Z', '${dia}T15:00:00.000Z', 'crm')`);
  pedido(`EOS1 ${RUN}`, '1237498998', { entregado_el: dia, fecha_de_entrega: dia });
  pedido(`EOS2 ${RUN}`, '1237498998', { entregado_el: dia, fecha_de_entrega: viejo });
  pedido(`EOS3 ${RUN}`, '3c85a297-e9ce-400b-b42e-9f16853d69d6');
  const f = async (fuente, extra = {}) => (await ok('POST', `/eos/equipos/${eq}/numeros`, { fuente, fuente_unidad: 'corporate', ...extra }, ana)).id;
  const [n, plata, tiempo, nc] = [await f('pedidos_nuevos'), await f('ventas_semana'), await f('entregas_a_tiempo'), await f('nc_abiertas')];
  const de = async (id) => (await ver()).numeros.find((x) => x.id === id);
  assert.equal((await de(n)).valores[2], antes + 2, 'sin el anulado');
  assert.equal((await de(n)).nombre, 'Pedidos nuevos');
  assert.ok((await de(plata)).valores[2] >= 2000);
  assert.ok((await de(tiempo)).valores[2] <= 100 && (await de(tiempo)).unidad === 'pct');
  assert.equal((await de(nc)).valores[1], null, 'una foto de ahora no se reconstruye para atrás');
  pedido(`EOS4 ${RUN}`, '1237498998');
  assert.equal((await de(n)).valores[2], antes + 2, 'quedó fijo');
  assert.equal((await api('PUT', `/eos/numeros/${n}/valor`, { valor: 1 }, ana)).status, 400, 'no se pisa a mano');
  assert.equal((await api('POST', `/eos/equipos/${eq}/numeros`, { fuente: 'cualquiera' }, ana)).status, 400);
  for (const id of [plata, tiempo, nc]) await ok('DELETE', `/eos/numeros/${id}`, undefined, ana);
});

test('las rocas: el estado sale solo, y las de la empresa las ven solo los que están en Dirección', async () => {
  const otro = (await ok('POST', '/eos/equipos', { nombre: `Ventas ${RUN}`, lider_id: dani.id, miembros: [dani.id, beto.id], padre_id: eq })).id;
  const vence = sumarDias(hoy, 60);
  assert.equal((await api('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'De otra persona', vence, duenio_id: ana.id }, beto)).status, 403);
  assert.equal((await api('POST', `/eos/equipos/${eq}/rocas`, { titulo: 'De la empresa', vence, empresa: true }, beto)).status, 403);
  const suya = (await ok('POST', `/eos/equipos/${eq}/rocas`, { titulo: `Del equipo ${RUN}`, vence, hitos: [{ titulo: 'Primero', vence: sumarDias(hoy, -1) }, { titulo: 'Segundo', vence }] }, beto)).id;
  const emp = (await ok('POST', `/eos/equipos/${eq}/rocas`, { titulo: `De la empresa ${RUN}`, vence, empresa: true }, ana)).id;
  let r = (await ver()).rocas.find((x) => x.id === suya);
  assert.equal(r.va, 'fuera', 'tiene un hito vencido');
  assert.equal((await api('PATCH', `/eos/hitos/${r.hitos[0].id}`, { hecho: true }, caro)).status, 403);
  await ok('PATCH', `/eos/hitos/${r.hitos[0].id}`, { hecho: true }, beto);
  await ok('PATCH', `/eos/rocas/${suya}`, { riesgo: 'Falta un proveedor' }, beto);
  r = (await ver()).rocas.find((x) => x.id === suya);
  assert.equal(r.va, 'riesgo');
  await ok('PATCH', `/eos/rocas/${suya}`, { hitos: [{ id: r.hitos[0].id, titulo: 'Primero, corregido', vence }] }, beto);
  r = (await ver()).rocas.find((x) => x.id === suya);
  assert.deepEqual([r.hitos.length, r.hitos[0].titulo, !!r.hitos[0].hecho_at], [1, 'Primero, corregido', true], 'cambiar la lista no pierde lo hecho');
  // En el otro equipo no aparece ninguna de Dirección, tampoco para beto, que está en los dos; en Dirección sí la ve.
  for (const u of [dani, beto]) assert.ok(!JSON.stringify(await ver(u, otro)).includes(`De la empresa ${RUN}`) && !(await ver(u, otro)).rocas.length, 'nada de otro equipo');
  assert.equal((await ver(beto)).rocas.find((x) => x.id === emp).empresa, 1);
  assert.equal((await api('GET', `/eos/equipos/${eq}`, undefined, dani)).status, 404);
  const suelta = { titulo: `Del otro equipo ${RUN}`, vence };
  assert.equal((await api('POST', `/eos/equipos/${otro}/rocas`, { ...suelta, empresa: true }, dani)).status, 400, 'las de la empresa van en Dirección');
  const deVentas = (await ok('POST', `/eos/equipos/${otro}/rocas`, suelta, dani)).id;
  assert.equal((await api('PATCH', `/eos/rocas/${deVentas}`, { empresa: true }, dani)).status, 400);
  assert.ok(!(await ver()).rocas.some((x) => x.id === deVentas));
  assert.equal((await api('PATCH', `/eos/rocas/${emp}`, { titulo: 'x' }, dani)).status, 404);
  await ok('PATCH', `/eos/rocas/${suya}`, { estado: 'hecha' }, beto);
  assert.equal((await ver()).rocas.find((x) => x.id === suya).va, 'hecha');
});

test('asuntos con votos, to-dos, uno a uno y reconocimientos', async () => {
  const num = (await ver()).numeros[0].id;
  const a = await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'Bajó un número', origen: 'numero', origen_id: num }, beto);
  assert.equal((await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'Otra vez', origen: 'numero', origen_id: num }, caro)).id, a.id, 'el mismo número no se anota dos veces');
  await ok('PUT', `/eos/asuntos/${a.id}/voto`, { voto: true }, beto);
  await ok('PUT', `/eos/asuntos/${a.id}/voto`, { voto: true }, beto);
  await ok('PATCH', `/eos/asuntos/${a.id}`, { votos_sala: 2 }, ana);
  let v = (await ver(beto)).asuntos.find((x) => x.id === a.id);
  assert.deepEqual([v.votos, v.mi_voto], [3, true], 'un voto por persona más los de la sala');
  const td = await ok('POST', `/eos/equipos/${eq}/todos`, { titulo: 'Llamar', duenio_id: caro.id, asunto_id: a.id }, ana);
  assert.equal(td.vence, sumarDias(hoy, 7));
  assert.equal((await api('POST', `/eos/equipos/${eq}/todos`, { titulo: 'x', duenio_id: dani.id }, ana)).status, 400);
  await ok('PATCH', `/eos/todos/${td.id}`, { hecho: true }, caro);
  assert.equal((await api('POST', `/eos/equipos/${eq}/uno`, { titulo: 'Solo', b_id: ana.id }, ana)).status, 400);
  const u = await ok('POST', `/eos/equipos/${eq}/uno`, { titulo: 'Ver algo aparte', b_id: beto.id }, ana);
  await ok('PATCH', `/eos/uno/${u.id}`, { resuelto: true }, beto);
  assert.equal((await ver()).uno.length, 0);
  await ok('POST', `/eos/equipos/${eq}/titulares`, { tipo: 'reconocimiento', texto: 'Salvó una entrega', para_id: dani.id }, ana);
  const avisos = await ok('GET', '/notificaciones', undefined, dani);
  assert.ok(JSON.stringify(avisos).includes('Salvó una entrega'));
});

test('la reunión: avanza de a una, registra el atraso y la nota no se ve hasta que cargaron todos', async () => {
  // Que la de hoy tuviera que haber empezado hace 12 minutos (si justo cambia el día, sin atraso).
  const hace = Date.now() - 12 * 60_000, mismoDia = diaAr(hace) === hoy;
  await ok('PATCH', `/eos/equipos/${eq}`, { dia: ((new Date(`${hoy}T12:00:00Z`).getUTCDay() + 6) % 7) + 1, hora: horaAr(hace) }, ana);
  await ok('PUT', `/eos/equipos/${eq}/roles`, { rol: 'anota', user_id: beto.id }, ana);   // a quien le toca tomar nota también la empieza
  const { id, nota_clave: clave, atraso } = await ok('POST', `/eos/equipos/${eq}/reunion`, { asistencia: { [caro.id]: 'ausente' } }, beto);
  if (mismoDia) assert.ok(atraso >= 11 && atraso <= 13, `atraso ${atraso}`);
  assert.equal((await api('POST', `/eos/equipos/${eq}/reunion`, {}, ana)).status, 409);
  let r = (await ver(caro)).reunion;
  assert.deepEqual([r.id, r.paso, r.conduce, r.asistencia[caro.id], r.asistencia[ana.id]], [id, 0, false, 'ausente', 'presente']);
  assert.equal((await api('PATCH', `/eos/reuniones/${id}`, { pausa: true }, caro)).status, 403, 'la maneja quien la conduce');
  const version = (await ok('GET', `/eos/equipos/${eq}/pulso`, undefined, caro)).version;
  assert.equal((await ok('PATCH', `/eos/reuniones/${id}`, { paso: 1, de: 0, sola: true }, ana)).igual, true, 'sola no pasa antes de tiempo');
  await ok('PATCH', `/eos/reuniones/${id}`, { paso: 1, de: 0 }, ana);
  assert.equal((await ok('PATCH', `/eos/reuniones/${id}`, { paso: 1, de: 0 }, beto)).igual, true, 'dos pedidos juntos no se saltan una parte');
  assert.ok((await ok('GET', `/eos/equipos/${eq}/pulso`, undefined, caro)).version > version);
  enLaBase(`UPDATE eos_reuniones SET paso_fin = '${new Date(Date.now() - 5000).toISOString()}' WHERE id = ${id}`);
  await ok('PATCH', `/eos/reuniones/${id}`, { pausa: true }, ana);
  assert.equal((await ok('PATCH', `/eos/reuniones/${id}`, { paso: 2, de: 1, sola: true }, ana)).igual, true, 'en pausa no pasa sola');
  await ok('PATCH', `/eos/reuniones/${id}`, { pausa: false }, ana);
  await ok('PATCH', `/eos/reuniones/${id}`, { paso: 2, de: 1, sola: true }, ana);
  assert.equal((await ver()).reunion.paso, 2);

  // Asuntos arranca por el más votado; al resolverlo, dejarlo para el trimestre o borrarlo, sigue el próximo.
  const nuevo = async (titulo, votos) => { const { id: x } = await ok('POST', `/eos/equipos/${eq}/asuntos`, { titulo }, ana); await ok('PATCH', `/eos/asuntos/${x}`, { votos_sala: votos }, ana); return x; };
  const tres = await nuevo('Tercero', 7), uno = await nuevo('Primero', 9), dos = await nuevo('Segundo', 8), tocando = async () => (await ver()).reunion.asunto_id;
  await ok('PATCH', `/eos/reuniones/${id}`, { paso: 5 }, ana);
  assert.equal(await tocando(), uno);
  await ok('PATCH', `/eos/asuntos/${uno}`, { solucion: 'Avisar antes', resuelto: true }, beto);
  assert.equal(await tocando(), dos);
  await ok('PATCH', `/eos/asuntos/${dos}`, { plazo: 'trimestre' }, beto);
  assert.equal(await tocando(), tres);
  await ok('PATCH', `/eos/reuniones/${id}`, { asunto_id: dos }, ana);
  await ok('DELETE', `/eos/asuntos/${dos}`, undefined, ana);
  assert.equal(await tocando(), tres);

  // La nota: con motivo si no es un 10, solo quien estuvo, y nadie ve las de los demás.
  assert.equal((await api('POST', `/eos/nota/${clave}`, { nota: 9 }, ana)).status, 400);
  assert.equal((await api('POST', `/eos/nota/${clave}`, { nota: 8.5, motivo: 'casi' }, ana)).status, 400);
  assert.equal((await api('POST', `/eos/nota/${clave}`, { nota: 10 }, caro)).status, 403, 'no estuvo');
  assert.equal((await api('GET', `/eos/nota/${clave}`, undefined, dani)).status, 404, 'el link no alcanza: hay que participar');
  await ok('POST', `/eos/nota/${clave}`, { nota: 8, motivo: 'Nos fuimos de tema' }, ana);
  for (const u of [ana, beto, caro]) {
    const v = await ver(u);
    assert.deepEqual([v.reunion.notas.vistas, v.reunion.notas.promedio, v.reunion.notas.lista], [false, null, []]);
    assert.ok(!JSON.stringify(v).includes('Nos fuimos de tema'));
  }
  assert.ok(!JSON.stringify(await ok('GET', `/eos/nota/${clave}`, undefined, beto)).includes('Nos fuimos'));
  await ok('POST', `/eos/nota/${clave}`, { nota: 10 }, beto);
  assert.equal((await ver()).reunion.notas.vistas, false, 'antes del cierre no se muestran, aunque estén todas');
  await ok('PATCH', `/eos/reuniones/${id}`, { paso: 6 }, ana);
  r = (await ver(caro)).reunion;
  assert.deepEqual([r.notas.vistas, r.notas.promedio, r.notas.lista.length], [true, 9, 2]);
  assert.equal((await api('POST', `/eos/nota/${clave}`, { nota: 10 }, ana)).status, 409, 'ya se vieron: no se cambian');

  const abajo = (await ver()).cercanos[0];
  assert.equal((await api('POST', `/eos/reuniones/${id}/terminar`, { cascada: 'x', equipos: [999999] }, ana)).status, 400);
  await ok('POST', `/eos/reuniones/${id}/terminar`, { cascada: 'Cambia el horario de corte', equipos: [abajo.id] }, ana);
  const v = await ver();
  assert.equal(v.reunion, null);
  assert.equal(v.anterior.id, id);
  assert.equal(v.titulares.length, 0, 'lo que se contó queda con esa reunión');
  assert.ok(v.todos.every((t) => !t.hecho_at));
  assert.ok((await ver(dani, abajo.id)).titulares.some((t) => t.tipo === 'cascada' && t.de_equipo === `Dirección ${RUN}`));
  const h = (await ok('GET', `/eos/equipos/${eq}/reuniones`, undefined, caro)).reuniones[0];
  assert.deepEqual([h.id, h.notas.promedio, h.resumen.resueltos], [id, 9, 1]);
  assert.equal(h.resueltos[0].solucion, 'Avisar antes', 'queda qué se decidió');
  assert.ok(!(await ver()).asuntos.some((a) => a.id === uno), 'lo resuelto no vuelve a la próxima reunión');
});

test('los cuatro roles: se sortean solos, nadie repite, y lo de quien falta lo toma otro', async () => {
  const id = (await ok('POST', '/eos/equipos', { nombre: `Roles ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id, caro.id, dani.id] })).id, todos = [ana, beto, caro, dani];
  const quien = async (u = ana) => Object.fromEntries((await ver(u, id)).roles.map((r) => [r.rol, r.user_id])), poner = (d, u = ana) => api('PUT', `/eos/equipos/${id}/roles`, d, u);
  const distintos = (r) => new Set(Object.values(r)).size;
  // El primer sorteo queda guardado: todos ven lo mismo. Con cuatro, uno cada uno.
  const [a, b] = await Promise.all([quien(caro), quien(beto)]);
  assert.deepEqual([a, distintos(a)], [b, 4]);
  // Los de la próxima los cambia quien lidera. Si le toca a quien ya tenía otro, se cambian entre ellos.
  assert.equal((await poner({ rol: 'dirige', user_id: beto.id }, beto)).status, 403);
  assert.equal((await poner({ rol: 'dirige', user_id: admin.id })).status, 400);
  assert.equal((await poner({ rol: 'cebador', user_id: beto.id })).status, 400);
  assert.equal((await api('GET', `/eos/equipos/${id}/roles`, undefined, admin)).status, 404, 'quien no participa, nada');
  for (const [rol, u] of [['housekeeping', caro], ['policia', dani], ['dirige', beto]]) assert.equal((await poner({ rol, user_id: u.id })).status, 200);
  assert.deepEqual(await quien(), { dirige: beto.id, policia: dani.id, anota: ana.id, housekeeping: caro.id });
  assert.deepEqual(await Promise.all(todos.map(async (u) => (await ver(u, id)).conduce)), [true, true, false, true], 'housekeeping no maneja la reunión');

  const { id: r, roles } = await ok('POST', `/eos/equipos/${id}/reunion`, { asistencia: { [dani.id]: 'ausente' } }, beto);
  assert.notEqual(roles.policia, dani.id, 'faltó: se sorteó entre los que vinieron');
  assert.deepEqual([roles.dirige, roles.anota, roles.housekeeping], [beto.id, ana.id, caro.id], 'los demás no se movieron');
  assert.equal((await poner({ rol: 'policia', user_id: dani.id }, beto)).status, 400, 'no está');
  await ok('PUT', `/eos/equipos/${id}/roles`, { rol: 'policia', user_id: beto.id }, beto);
  assert.equal((await poner({ rol: 'policia', user_id: caro.id }, caro)).status, 403);
  // Se va quien tenía dos: los toman los otros dos, uno cada uno.
  const { pasan } = await ok('PUT', `/eos/reuniones/${r}/asistencia`, { user_id: beto.id, estado: 'se_fue' }, ana);
  assert.deepEqual([pasan.map((x) => x.rol), pasan.map((x) => x.user_id).sort()], [['dirige', 'policia'], [ana.id, caro.id].sort()]);
  const era = (await quien()).anota;
  assert.equal((await poner({ rol: 'anota', sortear: true })).status, 200);
  const fue = await quien();
  assert.notEqual(fue.anota, era);
  await ok('POST', `/eos/reuniones/${r}/terminar`, {}, ana);
  assert.deepEqual((await ok('GET', `/eos/equipos/${id}/reuniones`, undefined, caro)).reuniones[0].roles, fue, 'queda en el historial');

  // Al terminar ya están los de la próxima, y nadie repite.
  const van = await quien();
  assert.equal(distintos(van), 4);
  for (const rol of Object.keys(van)) assert.notEqual(van[rol], fue[rol], rol);
  const cuenta = await ok('GET', `/eos/equipos/${id}/roles`, undefined, caro);
  assert.deepEqual([cuenta.de, Object.values(cuenta.veces).flatMap((x) => Object.values(x)).reduce((s, x) => s + x), cuenta.ultimas.length], ['la próxima reunión', 4, 1]);
  // Una empezada por error los devuelve como estaban.
  const { id: otra } = await ok('POST', `/eos/equipos/${id}/reunion`, {}, ana);
  assert.deepEqual(await quien(), van);
  await ok('DELETE', `/eos/reuniones/${otra}`, undefined, ana);
  assert.deepEqual(await quien(), van);
});

test('quien se fue antes deja de trabar las notas', async () => {
  const { id, nota_clave: clave } = await ok('POST', `/eos/equipos/${eq}/reunion`, {}, ana);
  await ok('POST', `/eos/nota/${clave}`, { nota: 10 }, ana);
  await ok('POST', `/eos/nota/${clave}`, { nota: 7, motivo: 'Faltó un tema' }, beto);
  await ok('POST', `/eos/reuniones/${id}/terminar`, {}, ana);
  assert.equal((await ver()).anterior.notas.vistas, false);
  await ok('PUT', `/eos/reuniones/${id}/asistencia`, { user_id: caro.id, estado: 'se_fue' }, ana);
  assert.deepEqual([(await ver()).anterior.notas.vistas, (await ver()).anterior.notas.promedio], [true, 8.5]);
});

test('una empezada por error se cancela, y lo que se cargó queda', async () => {
  const { id } = await ok('POST', `/eos/equipos/${eq}/reunion`, { inicio: horaAr(Date.now()), fin: 'corre', modo: 'distancia', auto: false }, ana);
  const td = await ok('POST', `/eos/equipos/${eq}/todos`, { titulo: 'Queda' }, ana);
  assert.equal((await ok('PATCH', `/eos/reuniones/${id}`, { paso: 1, de: 0, sola: true }, ana)).igual, true, 'a mano no pasa sola');
  await ok('DELETE', `/eos/reuniones/${id}`, undefined, ana);
  const v = await ver();
  assert.equal(v.reunion, null);
  assert.ok(v.todos.some((t) => t.id === td.id));
});

test('quien sale del equipo deja de ver, y lo suyo queda sin responsable', async () => {
  const num = (await ver()).numeros.find((n) => n.duenio_id === beto.id).id;
  await ok('PATCH', `/eos/equipos/${eq}`, { miembros: [ana.id, caro.id] }, ana);
  assert.equal((await api('GET', `/eos/equipos/${eq}`, undefined, beto)).status, 404);
  const v = await ver();
  assert.equal(v.numeros.find((n) => n.id === num).duenio_id, null);
  assert.deepEqual([v.roles.length, v.roles.some((r) => r.user_id === beto.id)], [4, false], 'lo que le tocaba en la próxima, entre los que quedan');
});

test('desde Claude, con los mismos permisos', async () => {
  const token = async (u) => (await ok('POST', '/tokens', { name: `EOS ${RUN}`, source: 'mcp', user_id: u.id })).token;
  const mcp = async (t, name, args) => {
    const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const txt = await res.text(), j = JSON.parse(txt.startsWith('{') ? txt : txt.split('\n').find((l) => l.startsWith('data:')).slice(5));
    return { error: !!(j.error || j.result?.isError), texto: JSON.stringify(j) };
  };
  const [tAna, tAdmin] = [await token(ana), await token(admin)];
  assert.ok((await mcp(tAna, 'eos', { equipo: eq })).texto.includes('semanas'));
  assert.equal((await mcp(tAna, 'eos_asunto_guardar', { equipo: eq, titulo: `Desde Claude ${RUN}` })).error, false);
  assert.ok((await ver()).asuntos.some((a) => a.titulo === `Desde Claude ${RUN}`));
  assert.ok((await mcp(tAna, 'eos_roles', { equipo: eq })).texto.includes('housekeeping'));
  assert.equal((await mcp(tAna, 'eos_rol_cambiar', { equipo: eq, rol: 'policia', user_id: caro.id })).error, false);
  assert.equal((await ver()).roles.find((r) => r.rol === 'policia').user_id, caro.id);
  assert.equal((await mcp(tAdmin, 'eos_roles', { equipo: eq })).error, true);
  assert.equal((await mcp(tAdmin, 'eos', { equipo: eq })).error, true, 'un administrador que no participa, tampoco');
  assert.equal((await mcp(tAdmin, 'eos_equipos', {})).error, true);
});
