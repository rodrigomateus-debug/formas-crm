// EOS, los vínculos (eosVinculos.ts, eosVinculosApi.ts, eosDetras.ts; docs/EOS.md «Vínculos»): qué se vincula y cómo viaja, qué ve
// cada uno según su perfil, los archivos, lo que se ve desde una ficha y qué hay detrás de un número. Contra `wrangler dev`. Todo inventado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { diaAr, semanasCerradas, sumarDias } from '../src/eosReglas.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const quien = (u) => (u ? { 'x-dev-user': u.email } : {});
async function api(method, path, body, user) {
  const form = body instanceof FormData;
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...quien(user) }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = async (n, extra = {}) => { const email = `${n}.vin.${RUN}@formas.ar`, r = await ok('POST', '/users', { email, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra }); return { email, id: r.id ?? r.user?.id }; };
const base = (sql) => JSON.parse(enLaBase(sql))[0]?.results ?? [];
let ana, beto, prod, jefa, fuera, eq, numero, empresa, negocio, ajeno, pedido;
const ver = async (u = ana) => ok('GET', `/eos/equipos/${eq}`, undefined, u);
const de = async (lista, id, u) => (await ver(u))[lista].find((x) => x.id === id).vinculos;
const crear = async (ruta, body, u = ana) => (await ok('POST', `/eos/equipos/${eq}/${ruta}`, body, u)).id;

before(async () => {
  [ana, beto, prod, jefa, fuera] = await Promise.all([usuario('ana'), usuario('beto'), usuario('prod', { profile: 'produccion' }), usuario('jefa', { profile: 'admin', role: 'admin' }), usuario('fuera', { profile: 'admin', role: 'admin' })]);
  eq = (await ok('POST', '/eos/equipos', { nombre: `Vínculos ${RUN}`, lider_id: ana.id, miembros: [ana.id, beto.id, prod.id], dia: 1, hora: '10:00' })).id;
  empresa = (await ok('POST', '/records/company', { props: { name: `Bodega Inventada ${RUN}`, domain: `bodega-${RUN}.com`, hubspot_owner_id: ana.id } })).id;
  negocio = (await ok('POST', '/records/deal', { props: { dealname: `Vasos ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', amount: 1250000, hubspot_owner_id: ana.id }, associations: [empresa] })).id;
  ajeno = (await ok('POST', '/records/deal', { props: { dealname: `Gorras ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', hubspot_owner_id: beto.id } })).id;
  pedido = (await ok('POST', '/records/order', { props: { hs_order_name: `Pedido Bodega ${RUN}`, pdv_finnegans: `9${Date.now() % 100000}`, hs_total_price: 800000, hubspot_owner_id: ana.id }, associations: [empresa] })).id;
});
after(() => { enLaBase(`UPDATE eos_equipos SET activo = 0 WHERE nombre LIKE '%${RUN}%'`); });

test('al anotar se vinculan registros y links, con sus datos de hoy; cada uno ve lo de su perfil', async () => {
  const id = await crear('titulares', { texto: 'Nos eligieron', vinculos: [{ registro: negocio }, { url: 'https://docs.google.com/spreadsheets/d/abc' }, { url: `${BASE}/orders/${pedido}` }, { registro: negocio }] });
  const mios = await de('titulares', id);
  assert.deepEqual(mios.map((v) => v.tipo), ['registro', 'link', 'registro'], 'lo repetido va una vez, y el link de una ficha es esa ficha');
  assert.equal(mios[0].url, `/deals/${negocio}`);
  assert.match(mios[0].detalle, /\$ 1\.250\.000/);
  assert.equal(mios[1].nombre, 'Planilla de Google');
  assert.match(mios[2].detalle, /^PDV 9/);
  const suyos = await de('titulares', id, beto);
  assert.equal(suyos[0].nombre, `Vasos ${RUN}`);
  assert.equal(suyos[0].url, null, 'el negocio es de otra persona: solo el nombre');
  assert.equal(suyos[0].detalle, undefined);
  assert.equal(suyos[1].url, 'https://docs.google.com/spreadsheets/d/abc');
  const fab = await de('titulares', id, prod);
  assert.equal(fab[0].url, null, 'Producción no ve negocios');
  assert.equal(fab[2].url, `/orders/${pedido}`, 'pero sí pedidos');
});

test('no se vincula lo que no está en el perfil, lo que no existe ni un link inseguro', async () => {
  const no = async (vinculos, u = ana) => assert.equal((await api('POST', `/eos/equipos/${eq}/asuntos`, { titulo: 'No va', vinculos }, u)).status, 400, JSON.stringify(vinculos));
  await no([{ registro: ajeno }]);
  await no([{ registro: 999999999 }]);
  await no([{ documento: 999999999 }]);
  await no([{ url: 'http://ejemplo.com' }]);
  await no([{ url: 'javascript:alert(1)' }]);
  await no('algo');
  await no(Array.from({ length: 11 }, (_, i) => ({ url: `https://ejemplo.com/${i}` })));
  await no([{ registro: negocio }], prod);
  assert.ok(!(await ver()).asuntos.some((a) => a.titulo === 'No va'), 'si un vínculo no vale, no se anota nada');
  const a = await crear('asuntos', { titulo: 'Con lugar para uno', vinculos: Array.from({ length: 9 }, (_, i) => ({ url: `https://ejemplo.com/${i}` })) });
  assert.equal((await api('POST', '/eos/vinculos', { cosa: 'asunto', id: a, vinculos: [{ registro: negocio }, { registro: empresa }] }, ana)).status, 400);
  assert.equal((await ok('POST', '/eos/vinculos', { cosa: 'asunto', id: a, vinculos: [{ registro: negocio }] }, ana)).vinculos.length, 10);
});

test('el vínculo viaja: del titular al asunto, del asunto al to-do y del to-do a la tarea, sin aparecer en la ficha', async () => {
  const t = await crear('titulares', { texto: 'Se atrasa la entrega', vinculos: [{ registro: pedido }, { url: 'https://claude.ai/artifact/abc', nombre: 'Plan de entrega' }] });
  const a = await crear('asuntos', { titulo: 'Se atrasa la entrega', origen: 'titular', origen_id: t, vinculos: [{ registro: empresa }, { registro: pedido }] }, beto).catch(() => null);
  assert.equal(a, null, 'beto no ve esa empresa: no la puede vincular');
  const as = await crear('asuntos', { titulo: 'Se atrasa la entrega', origen: 'titular', origen_id: t, vinculos: [{ registro: empresa }] });
  assert.deepEqual((await de('asuntos', as)).map((v) => v.nombre).sort(), [`Bodega Inventada ${RUN}`, `Pedido Bodega ${RUN}`, 'Plan de entrega'].sort());
  const todo = await crear('todos', { titulo: 'Avisarle a la bodega', asunto_id: as, duenio_id: ana.id });
  assert.equal((await de('todos', todo)).length, 3);
  const { tarea_id } = await ok('POST', `/eos/todos/${todo}/recordar`, {}, ana);
  const tarea = await ok('GET', `/activities/${tarea_id}`, undefined, ana);
  assert.match(tarea.body, new RegExp(`Pedido Bodega ${RUN}: http\\S+/orders/${pedido}`));
  assert.match(tarea.body, /Plan de entrega: https:\/\/claude\.ai/);
  assert.equal(tarea.links.length, 0, 'si fuera un vínculo de la tarea, el to-do se vería en la ficha del pedido');
  assert.equal(base(`SELECT COUNT(*) AS n FROM activity_links WHERE activity_id = ${tarea_id}`)[0].n, 0);
  // Si se saca del to-do, la tarea también lo deja de decir. En el asunto sigue.
  const v = (await de('todos', todo)).find((x) => x.tipo === 'link');
  await ok('PATCH', `/eos/vinculos/${v.id}`, { nombre: 'Plan nuevo' }, beto);
  assert.match((await ok('GET', `/activities/${tarea_id}`, undefined, ana)).body, /Plan nuevo/);
  await ok('DELETE', `/eos/vinculos/${v.id}`, undefined, beto);
  assert.doesNotMatch((await ok('GET', `/activities/${tarea_id}`, undefined, ana)).body, /Plan/);
  assert.equal((await de('asuntos', as)).length, 3);
  // Un uno a uno y una roca también.
  const u = await crear('uno', { titulo: 'Cómo seguimos', b_id: beto.id, vinculos: [{ registro: negocio }] });
  const r = await crear('rocas', { titulo: 'Crecer en bodegas', vence: sumarDias(diaAr(Date.now()), 60), vinculos: [{ registro: empresa }] });
  assert.equal((await de('asuntos', await crear('asuntos', { titulo: 'Del uno', origen: 'uno', origen_id: u })))[0].registro, negocio);
  assert.equal((await de('asuntos', await crear('asuntos', { titulo: 'De la roca', origen: 'roca', origen_id: r })))[0].registro, empresa);
  assert.equal((await api('POST', '/eos/vinculos', { cosa: 'roca', id: r, vinculos: [{ url: 'https://ejemplo.com' }] }, beto)).status, 403, 'los de una roca los cambia quien cambia la roca');
  assert.equal((await api('PATCH', `/eos/vinculos/${(await de('asuntos', as))[0].id}`, { nombre: 'X' }, ana)).status, 400, 'una ficha se llama como se llama');
});

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
test('los archivos los ve solo quien participa, y se borran cuando no quedan en ningún lado', async () => {
  const t = await crear('titulares', { texto: 'Mirá cómo quedó' }), form = new FormData();
  form.append('archivo', new File([PNG], 'muestra.png', { type: 'image/png' })); form.append('cosa', 'titular'); form.append('id', String(t));
  const { vinculos: [v] } = await ok('POST', '/eos/vinculos/archivo', form, beto);
  assert.deepEqual([v.nombre, v.mime, v.imagen], ['muestra.png', 'image/png', true]);
  const pedir = (id, u) => fetch(`${BASE}/api/eos/vinculos/${id}/archivo`, { headers: quien(u) });
  const r = await pedir(v.id, ana);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /^inline/);
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  assert.equal((await pedir(v.id, fuera)).status, 404, 'ni un administrador que no participa');
  const a = await crear('asuntos', { titulo: 'Mirá cómo quedó', origen: 'titular', origen_id: t }), [copia] = await de('asuntos', a);
  await ok('DELETE', `/eos/vinculos/${v.id}`, undefined, ana);
  assert.equal((await pedir(copia.id, ana)).status, 200, 'el asunto usa el mismo archivo');
  const malo = new FormData();
  malo.append('archivo', new File(['hola'], 'programa.exe')); malo.append('cosa', 'asunto'); malo.append('id', String(a));
  assert.equal((await api('POST', '/eos/vinculos/archivo', malo, ana)).status, 415);
  assert.equal((await api('DELETE', `/eos/vinculos/${copia.id}`, undefined, fuera)).status, 404);
  await ok('DELETE', `/eos/vinculos/${copia.id}`, undefined, ana);
  assert.equal((await pedir(copia.id, ana)).status, 404);
});

test('desde una ficha, qué hay en EOS lo ve solo quien participa y puede ver esa ficha', async () => {
  const a = await crear('asuntos', { titulo: `Llevar ${RUN}`, vinculos: [{ registro: pedido }] });
  const f = await ok('GET', `/eos/ficha/${pedido}`, undefined, ana);
  assert.deepEqual(f.equipos.map((e) => e.id), [eq]);
  assert.ok(f.hay.some((x) => x.cosa === 'asunto' && x.id === a && x.titulo === `Llevar ${RUN}`));
  assert.deepEqual(await ok('GET', `/eos/ficha/${pedido}`, undefined, fuera), { equipos: [], hay: [] });
  assert.deepEqual(await ok('GET', `/eos/ficha/${negocio}`, undefined, beto), { equipos: [], hay: [] });
  await ok('PATCH', `/eos/asuntos/${a}`, { resuelto: true }, ana);
  assert.ok(!(await ok('GET', `/eos/ficha/${pedido}`, undefined, ana)).hay.some((x) => x.id === a && x.cosa === 'asunto'), 'lo resuelto ya no aparece');
});

test('buscar trae lo que puede ver cada uno, sin las fichas de otros', async () => {
  const b = async (u) => (await ok('GET', `/eos/buscar?q=${encodeURIComponent(RUN)}`, undefined, u)).encontrados.map((x) => x.registro);
  const [deAna, deBeto] = [await b(ana), await b(beto)];
  for (const id of [negocio, pedido, empresa]) assert.ok(deAna.includes(id));
  assert.ok(!deAna.includes(ajeno) && deBeto.includes(ajeno) && !deBeto.includes(negocio) && !deBeto.includes(empresa));
  assert.equal((await api('GET', '/eos/buscar?q=algo', undefined, fuera)).status, 404);
});

test('detrás de un número están sus pedidos, primero los que llegaron tarde; lo que no es del perfil se cuenta sin decir qué es', async () => {
  const s = semanasCerradas(diaAr(Date.now()))[0];
  const entregado = (nombre, entrego, pactada, owner) => ok('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, hs_pipeline_stage: '1237498998', fecha_de_entrega: pactada, entregado_el: entrego, hubspot_owner_id: owner } }).then((r) => r.id);
  const [bien, tarde, deOtro] = [await entregado('A tiempo', sumarDias(s, 3), sumarDias(s, 3), ana.id), await entregado('Tarde', sumarDias(s, 2), sumarDias(s, 1), ana.id), await entregado('De Beto', sumarDias(s, 2), sumarDias(s, 2), beto.id)];
  enLaBase(`UPDATE records SET props = json_set(props, '$.entregado_el', CASE id WHEN ${bien} THEN '${sumarDias(s, 3)}' ELSE '${sumarDias(s, 2)}' END) WHERE id IN (${bien}, ${tarde}, ${deOtro})`);
  // Los números que carga el Hub los elige un administrador que lidera el equipo.
  const eqN = (await ok('POST', '/eos/equipos', { nombre: `Números ${RUN}`, lider_id: jefa.id, miembros: [jefa.id, ana.id, prod.id], dia: 2, hora: '10:00' })).id;
  const n = numero = (await ok('POST', `/eos/equipos/${eqN}/numeros`, { fuente: 'entregas_a_tiempo', nombre: 'A tiempo', meta: 90 }, jefa)).id;
  const d = await ok('GET', `/eos/numeros/${n}/detalle`, undefined, ana), ids = d.filas.map((f) => f.id);
  assert.equal(d.semana, s);
  assert.ok(ids.includes(bien) && ids.includes(tarde) && !ids.includes(deOtro));
  assert.ok(d.ocultos >= 1 && d.total >= 3);
  assert.equal(d.filas[0].tarde, true);
  assert.ok(ids.indexOf(tarde) < ids.indexOf(bien));
  assert.equal((await api('GET', `/eos/numeros/${n}/detalle?semana=2020-01-06`, undefined, ana)).status, 400);
  assert.equal((await api('GET', `/eos/numeros/${n}/detalle`, undefined, fuera)).status, 404);
  const mano = await crear('numeros', { nombre: 'A mano' });
  assert.match((await ok('GET', `/eos/numeros/${mano}/detalle`, undefined, ana)).motivo, /a mano/);
  for (const fuente of ['pedidos_nuevos', 'ventas_mes', 'negocios_nuevos', 'nc_abiertas', 'venta_probable']) {
    const x = (await ok('POST', `/eos/equipos/${eqN}/numeros`, { fuente }, jefa)).id, r = await ok('GET', `/eos/numeros/${x}/detalle`, undefined, prod);
    assert.ok(Array.isArray(r.filas) && r.total >= r.filas.length, fuente);
    if (fuente === 'negocios_nuevos') assert.equal(r.filas.length, 0, 'Producción no ve negocios');
  }
});

test('al combinar dos fichas, lo de EOS queda en la que sigue', async () => {
  const [x, y] = [await ok('POST', '/records/company', { props: { name: `Repetida ${RUN}`, hubspot_owner_id: ana.id } }), await ok('POST', '/records/company', { props: { name: `Repetida SA ${RUN}`, hubspot_owner_id: ana.id } })].map((r) => r.id);
  const a = await crear('asuntos', { titulo: 'Dos fichas', vinculos: [{ registro: x }, { registro: y }] }), b = await crear('asuntos', { titulo: 'Una', vinculos: [{ registro: y }] });
  await ok('POST', `/records/company/${x}/merge`, { other_id: y, otherId: y, from: y });
  assert.deepEqual((await de('asuntos', a)).map((v) => v.registro), [x]);
  assert.deepEqual((await de('asuntos', b)).map((v) => v.registro), [x]);
});

test('desde Claude: vincular, sacar, ver qué hay de una ficha y detrás de un número', async () => {
  const t = (await ok('POST', '/tokens', { name: `EOS ${RUN}`, source: 'mcp', user_id: ana.id })).token;
  const mcp = async (name, args) => {
    const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const txt = await res.text(), j = JSON.parse(txt.startsWith('{') ? txt : txt.split('\n').find((l) => l.startsWith('data:')).slice(5));
    assert.ok(!j.error && !j.result?.isError, `${name}: ${txt.slice(0, 300)}`);
    return j.result.structuredContent ?? JSON.parse(j.result.content[0].text);
  };
  const { id } = await mcp('eos_asunto_guardar', { equipo: eq, titulo: `Desde Claude ${RUN}`, vinculos: [{ registro: negocio }] });
  const con = await mcp('eos_vincular', { cosa: 'asunto', id, vinculos: [{ url: 'https://ejemplo.com/plan', nombre: 'Plan' }], archivo: { nombre: 'foto.png', base64: btoa(String.fromCharCode(...PNG)) } });
  assert.deepEqual(con.vinculos.map((v) => v.tipo).sort(), ['archivo', 'link', 'registro']);
  const sin = await mcp('eos_vinculo_cambiar', { id: con.vinculos.find((v) => v.tipo === 'link').id, borrar: true });
  assert.equal(sin.vinculos.length, 2);
  assert.ok((await mcp('eos_de_una_ficha', { registro: negocio })).hay.some((x) => x.id === id));
  assert.ok((await mcp('eos_numero_detalle', { id: numero })).filas.length >= 2);
});
