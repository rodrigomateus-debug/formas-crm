// Tipo de cliente de cada pedido (src/worker/tipoCliente.ts, docs/TIPO-DE-CLIENTE.md): nuevo, recuperado o ya activo según lo que compró antes la
// empresa y todo su grupo, la corrección a mano, los permisos y el conector. Empresas inventadas.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { comprasParaTipos, periodos } from '../scripts/clientes.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const HOY = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const hace = (dias) => new Date(Date.parse(`${HOY}T12:00:00Z`) - dias * 864e5).toISOString().slice(0, 10);
const cuit = (n) => `30${String(Number.parseInt(RUN.slice(-5), 36) % 1e8).padStart(8, '0')}${n}`;   // 11 dígitos, distintos por corrida
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${/^\/(hooks|mcp)/.test(path) ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const como = (u) => ({ 'x-dev-user': u.email });
const persona = async (slug, extra) => { const email = `${slug}-${RUN}@formas.ar`; return { id: (await ok('POST', '/users', { email, name: `${slug} ${RUN}`, role: 'member', ...extra })).id, email }; };
const empresa = async (n, props = {}) => (await ok('POST', '/records/company', { props: { name: `${n} ${RUN}`, ...props } })).id;
const poner = (id, props) => enLaBase(`UPDATE records SET props = json_patch(props, '${JSON.stringify(props)}') WHERE id = ${id}`);
let nro = 900000 + (Date.now() % 90000);
// Un pedido como los que entran de Finnegans, con su fecha, y después su empresa: atarla es lo que calcula la marca.
async function pedido(emp, fecha, extra = {}, owner) {
  const n = ++nro, id = (await ok('POST', '/records/order', { props: { hs_order_name: `PDV ${n} ${RUN}`, ...(owner ? { owner_id: owner.id } : {}) } })).id;
  poner(id, { fecha_pedido: fecha, pedido_finnegans: `PEDVTASTP - ${n}`, ...extra });
  if (emp) await ok('POST', '/associations', { from_id: id, to_id: emp });
  return id;
}
const ver = (id, u) => ok('GET', `/records/order/${id}/tipo-cliente`, undefined, u ? como(u) : {});
const props = async (id) => (await ok('GET', `/records/order/${id}`)).record.props;
const H = {};
const cargar = (compras, desde = '2017-01-01', hasta = HOY, fin = true) => ok('PUT', '/hooks/clientes/compras', { desde, hasta, compras, fin }, H);
async function hasta(f, que) { for (let i = 0; i < 50; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(que); }

after(() => enLaBase(`DELETE FROM settings WHERE key = 'compras_cliente'; DELETE FROM compras_cliente WHERE clave LIKE '%${RUN}'`));

test('qué compras se mandan y en qué períodos', () => {
  const l = comprasParaTipos([{ doc: 'EMPRE01:PEDVTASTP - 0123', fecha: '2026-03-01', cliente: 'ACME S.A.', cuit: '30712345671', vendedor: 'Eli', unidad: 'Formas Shop' }],
    [{ fecha: '2021-05-01', cliente: 'ACME SA', tipo: 'Factura', neto: 100 }, { fecha: '2021-06-01', cliente: 'ACME SA', tipo: 'Nota de crédito', neto: -100 },
      { fecha: '2021-06-01', cliente: 'SOUTEX S.A.', tipo: 'Factura', neto: 100 }, { fecha: '2024-06-01', cliente: 'ACME SA', tipo: 'Factura', neto: 100 }]);
  assert.deepEqual(l.map((x) => [x.clave, x.fecha, x.cuit]), [['H 2021-05-01 30712345671', '2021-05-01', '30712345671'], ['PEDVTASTP - 123', '2026-03-01', '30712345671']]);
  assert.ok(!/importe|neto|100/.test(JSON.stringify(l)), 'sin importes');
  const p = periodos('2026-05-10');
  assert.deepEqual([p[0], p.at(-1)], [['2017-01-01', '2017-12-31'], ['2026-04-01', '2026-06-30']]);
  for (let i = 1; i < p.length; i++) assert.equal(Date.parse(p[i][0]) - Date.parse(p[i - 1][1]), 864e5, 'sin huecos ni días repetidos');
});

test('sin compras cargadas no se marca nada; después, cada caso', async () => {
  H.authorization = `Bearer ${(await ok('POST', '/tokens', { name: `Tipos ${RUN}`, source: 'api' })).token}`;
  assert.equal((await call('PUT', '/hooks/clientes/compras', { desde: '2020-01-01', hasta: '2020-12-31', compras: [] })).status, 401);
  assert.equal((await call('POST', '/hooks/clientes/tipos', {})).status, 401);
  enLaBase("DELETE FROM settings WHERE key = 'compras_cliente'");
  const nueva = await empresa('Nueva'), activa = await empresa('Activa', { cuit: cuit(1) }), vuelve = await empresa('Vuelve', { cuit: cuit(2) }), justo = await empresa('Justo', { cuit: cuit(3) });
  const antes = await pedido(nueva, HOY);
  assert.equal((await props(antes)).tipo_de_cliente, undefined, 'sin compras, todos parecerían nuevos');
  assert.deepEqual(await ver(antes), { tipo: null, puede: false });

  const k = (n) => `H ${n} ${RUN}`;
  await cargar([{ clave: k(1), fecha: hace(100), cuit: cuit(1), cliente: 'ACTIVA', vendedor: 'Carla', unidad: 'Corporate' }, { clave: k(2), fecha: hace(800), cuit: cuit(2), cliente: 'VUELVE' },
    { clave: k(3), fecha: hace(365), cuit: cuit(3), cliente: 'JUSTO' }, { clave: k(4), fecha: hace(50), cliente: `Sin Cuit ${RUN} S.R.L.` }]);
  assert.equal((await ok('POST', '/hooks/clientes/tipos', { despues: antes - 1 }, H)).revisados >= 1, true);
  assert.equal((await props(antes)).tipo_de_cliente, 'Nuevo', 'el recálculo de la mañana marca los que ya estaban');

  const a = await pedido(activa, HOY);
  let p = await props(a);
  assert.deepEqual([p.tipo_de_cliente, p.compra_anterior, p.lo_atendia, p.vino_de_darwin, p.compra_anterior_de], ['Ya activo', hace(100), 'Carla · Corporate', 'false', undefined]);
  assert.equal((await props(await pedido(vuelve, HOY))).tipo_de_cliente, 'Recuperado');
  assert.equal((await props(await pedido(justo, HOY))).tipo_de_cliente, 'Ya activo', '365 días justos');
  assert.equal((await props(await pedido(await empresa('Sin Cuit'), HOY))).tipo_de_cliente, 'Ya activo', 'por nombre, si la compra no tiene CUIT');

  // Otro pedido del mismo cliente: ya compró. Del mismo día, no cuenta. Y el recálculo no toca lo que no cambió.
  assert.equal((await props(await pedido(nueva, HOY))).tipo_de_cliente, 'Nuevo', 'el mismo día es la misma compra');
  const viejo = await empresa('Dos veces');
  await pedido(viejo, hace(30));
  const segundo = await pedido(viejo, HOY);
  assert.equal((await props(segundo)).tipo_de_cliente, 'Ya activo');
  const antesDe = enLaBase(`SELECT updated_at, props FROM records WHERE id = ${segundo}`);
  assert.equal((await ok('POST', '/hooks/clientes/tipos', { despues: segundo - 1 }, H)).cambiados, 0);
  assert.equal(JSON.parse(enLaBase(`SELECT updated_at, props FROM records WHERE id = ${segundo}`))[0].results[0].props, JSON.parse(antesDe)[0].results[0].props);

  // Anulado o de Beneficios: sin marca, y no cuenta como compra anterior.
  const nadie = await empresa('Se anuló');
  const anulado = await pedido(nadie, hace(20));
  assert.equal((await props(anulado)).tipo_de_cliente, 'Nuevo');
  poner(anulado, { hs_pipeline_stage: '3c85a297-e9ce-400b-b42e-9f16853d69d6' });
  assert.equal((await props(await pedido(nadie, HOY))).tipo_de_cliente, 'Nuevo', 'lo anulado no es una compra');
  await ok('POST', '/hooks/clientes/tipos', { despues: anulado - 1 }, H);
  assert.equal((await props(anulado)).tipo_de_cliente, undefined);
  assert.equal((await props(await pedido(null, HOY))).tipo_de_cliente, undefined, 'suelto: se marca a la mañana');
});

// 31/12/2026: al publicarlo, 666 pedidos sin empresa ni CUIT en el Hub salieron «Nuevo», también los de clientes de todos los meses.
test('un pedido sin empresa ni CUIT toma el CUIT de su compra en Finnegans, o el del nombre si es uno solo', async () => {
  const suelto = async (fecha, cliente) => { const id = await pedido(null, fecha, { cliente_clickup: `${cliente} ${RUN}` }); return { id, clave: (await props(id)).pedido_finnegans }; };
  const a = await suelto(hace(5), 'Habitual como lo escribió ClickUp'), b = await suelto(hace(5), 'Unico'), c = await suelto(hace(5), 'Repetido');
  const compra = (clave, fecha, n, cliente) => ({ clave, fecha, cuit: cuit(n), cliente: `${cliente} ${RUN}` });
  await cargar([compra(a.clave, hace(5), 7, 'HABITUAL'), compra(`H s1 ${RUN}`, hace(90), 7, 'HABITUAL'), compra(`H s2 ${RUN}`, hace(90), 8, 'UNICO'), compra(`H s3 ${RUN}`, hace(90), 9, 'REPETIDO'), compra(`H s4 ${RUN}`, hace(80), 0, 'REPETIDO')], hace(100));
  const sinCuit = await pedido(await empresa('Unico'), HOY);
  await ok('POST', '/hooks/clientes/tipos', { despues: a.id - 1 }, H);
  assert.deepEqual([(await props(a.id)).tipo_de_cliente, (await props(a.id)).compra_anterior], ['Ya activo', hace(90)], 'el CUIT de su propia compra');
  assert.equal((await props(b.id)).tipo_de_cliente, 'Ya activo', 'el nombre es de un solo CUIT');
  assert.equal((await props(c.id)).tipo_de_cliente, 'Nuevo', 'dos clientes distintos con el mismo nombre: no se adivina');
  assert.equal((await props(sinCuit)).tipo_de_cliente, 'Ya activo', 'la empresa sin CUIT, igual');
});

test('la subempresa de un grupo que ya atendíamos: al armar el grupo pasa a «Ya activo», y vuelve si se separa', async () => {
  const madre = await empresa('Laboratorio Madre', { cuit: cuit(5) }), hija = await empresa('Distribuidora Hija', { cuit: cuit(6) });
  await cargar([{ clave: `H g ${RUN}`, fecha: '2016-01-02', cliente: 'x' }], '2016-01-01', '2016-12-31');
  const compra = await pedido(madre, hace(60));
  const id = await pedido(hija, HOY);
  assert.equal((await ver(id)).tipo, 'Nuevo', 'sin el grupo, el Hub no puede saberlo');
  await ok('PUT', `/grupos/empresa/${madre}`, { con: hija, modo: 'junto' });
  await hasta(async () => (await props(id)).tipo_de_cliente === 'Ya activo', 'no se recalculó al armar el grupo');
  const v = await ver(id);
  assert.deepEqual([v.anterior.otra, v.anterior.empresa, v.anterior.pedido_id, v.anterior.dias], [true, `Laboratorio Madre ${RUN}`, compra, 60]);
  assert.equal((await props(id)).compra_anterior_de, `Laboratorio Madre ${RUN}`);
  const h = JSON.parse(enLaBase(`SELECT old_value, new_value FROM changes WHERE record_id = ${id} AND prop = 'tipo_de_cliente'`))[0].results;
  assert.deepEqual(h, [{ old_value: 'Nuevo', new_value: 'Ya activo' }], 'queda en el historial, sin la primera marca');
  await ok('PUT', `/grupos/empresa/${madre}`, { con: hija, modo: 'aparte' });
  await hasta(async () => (await props(id)).tipo_de_cliente === 'Nuevo', 'no se recalculó al separarlas');
});

// 31/12/2026: el grupo estaba armado, pero sus pedidos sin empresa asociada salían «Nuevo».
test('un pedido sin empresa asociada llega por su CUIT a la empresa y a su grupo', async () => {
  const n = (x) => `27${cuit(x).slice(2)}`;
  const madre = await empresa('Inmobiliaria Madre', { cuit: n(1) }), hija = await empresa('Shopping Hija', { cuit: n(2) });
  await ok('PUT', `/grupos/empresa/${madre}`, { con: hija, modo: 'junto' });
  const id = await pedido(null, hace(5), { cliente_clickup: `Shopping ${RUN}` }), propio = await pedido(null, hace(3), { cliente_clickup: `Shopping ${RUN}` });
  const clave = async (x) => (await props(x)).pedido_finnegans, compra = (c, fecha, x, cliente) => ({ clave: c, fecha, cuit: n(x), cliente: `${cliente} ${RUN}` });
  await cargar([compra(await clave(id), hace(5), 2, 'SHOPPING HIJA'), compra(await clave(propio), hace(3), 2, 'SHOPPING HIJA'), compra(`H m1 ${RUN}`, hace(40), 1, 'INMOBILIARIA MADRE')], hace(50));
  await ok('POST', '/hooks/clientes/tipos', { despues: id - 1 }, H);
  const p = await props(id), q = await props(propio);
  assert.deepEqual([p.tipo_de_cliente, p.compra_anterior, p.compra_anterior_de], ['Ya activo', hace(40), `Inmobiliaria Madre ${RUN}`]);
  assert.deepEqual([q.tipo_de_cliente, q.compra_anterior, q.compra_anterior_de ?? null], ['Ya activo', hace(5), null], 'la compra anterior es de la misma empresa');
});

test('si vino de Darwin se mira el día de la consulta', async () => {
  const emp = await empresa('Consulta');
  const deal = (await ok('POST', '/records/deal', { props: { dealname: `Consulta ${RUN}`, link_a_darwin: 'https://ejemplo.test/chat/1-5491100000000' } })).id;
  enLaBase(`UPDATE records SET created_at = '${hace(40)}T15:00:00.000Z' WHERE id = ${deal}`);
  const uno = await pedido(emp, hace(20)), dos = await pedido(emp, HOY);
  assert.equal((await props(dos)).tipo_de_cliente, 'Ya activo');
  await ok('POST', '/associations', { from_id: uno, to_id: deal });
  await ok('POST', '/associations', { from_id: dos, to_id: deal });
  for (const id of [uno, dos]) { const p = await props(id); assert.deepEqual([p.tipo_de_cliente, p.vino_de_darwin], ['Nuevo', 'true']); }
  assert.equal((await ver(dos)).desde, hace(40));
  await ok('DELETE', '/associations', { from_id: dos, to_id: deal });
  assert.deepEqual([(await props(dos)).tipo_de_cliente, (await props(dos)).vino_de_darwin], ['Ya activo', 'false']);
});

test('una respuesta incompleta de Finnegans no borra las compras', async () => {
  const l = Array.from({ length: 60 }, (_, i) => ({ clave: `H b${i} ${RUN}`, fecha: `2015-03-${String(1 + (i % 28)).padStart(2, '0')}`, cliente: `Cliente ${i}` }));
  assert.equal((await cargar(l, '2015-01-01', '2015-12-31')).cambiadas, 60);
  assert.equal((await cargar(l, '2015-01-01', '2015-12-31')).cambiadas, 0, 'sin cambios no escribe');
  const r = await cargar(l.slice(0, 20), '2015-01-01', '2015-12-31');
  assert.deepEqual([r.sacadas, r.sin_sacar], [0, 40]);
  assert.equal((await cargar(l.slice(0, 55), '2015-01-01', '2015-12-31')).sacadas, 5);
  assert.equal((await call('PUT', '/hooks/clientes/compras', { desde: 'x', compras: [] }, H)).status, 400);
});

test('corregirlo: con motivo, por perfil, desde el conector y volver al automático', async () => {
  const ana = await persona('ana-tc', { profile: 'comercial' }), beto = await persona('beto-tc', { profile: 'comercial' }), prod = await persona('prod-tc', { profile: 'produccion' });
  const eva = await persona('eva-tc', { perfiles: ['marketing'] });
  const cliente = await empresa('Corregida', { owner_id: ana.id }), otra = await empresa('Ya compraba', { owner_id: beto.id });
  const id = await pedido(cliente, HOY, {}, ana), url = `/records/order/${id}/tipo-cliente`, b = { tipo: 'Ya activo', motivo: 'Es del mismo grupo', empresa_id: otra };
  assert.deepEqual([(await ver(id, ana)).puede, (await ver(id, prod)).puede], [true, false]);
  assert.ok((await call('PUT', url, b, como(beto))).status >= 403, 'el pedido de otra comercial, no');
  assert.ok((await call('PUT', url, b, como(prod))).status >= 403);
  assert.ok((await call('PUT', url, b, como(eva))).status >= 403);
  assert.equal((await call('PUT', url, { tipo: 'Ya activo', motivo: ' ' }, como(ana))).status, 400);
  assert.equal((await call('PUT', url, { tipo: 'Otro', motivo: 'x' }, como(ana))).status, 400);
  assert.equal((await call('PUT', url, { ...b, tipo: 'Nuevo' }, como(ana))).status, 400);
  assert.equal((await call('PUT', url, { ...b, empresa_id: 999999999 }, como(ana))).status, 404);
  const v = await ok('PUT', url, b, como(ana));
  assert.deepEqual([v.tipo, v.automatico, v.a_mano.motivo, v.a_mano.empresa, v.a_mano.quien], ['Ya activo', 'Nuevo', 'Es del mismo grupo', `Ya compraba ${RUN}`, `ana-tc ${RUN}`]);
  assert.equal((await props(id)).tipo_de_cliente_a_mano, 'true');
  await ok('POST', '/hooks/clientes/tipos', { despues: id - 1 }, H);
  assert.equal((await props(id)).tipo_de_cliente, 'Ya activo', 'lo corregido a mano queda');
  // No se cambia por el camino común de editar propiedades.
  await call('PATCH', `/records/order/${id}`, { props: { tipo_de_cliente: 'Recuperado' } });
  assert.equal((await props(id)).tipo_de_cliente, 'Ya activo');

  const claude = async (u, name, args) => {
    const tok = (await ok('POST', '/tokens', { name: `mcp ${RUN}`, source: 'mcp', user_id: u.id })).token;
    return (await ok('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;
  };
  assert.match(JSON.stringify(await claude(ana, 'pedido_tipo_cliente', { id })), /Es del mismo grupo/);
  assert.ok((await claude(beto, 'pedido_tipo_cliente', { id, tipo: 'Nuevo', motivo: 'x' })).isError);
  const lista = await claude(ana, 'search_records', { object_type: 'order', filters: [{ prop: 'tipo_de_cliente', op: 'in', values: ['Ya activo', 'Recuperado'] }, { prop: 'tipo_de_cliente_a_mano', op: 'eq', value: 'true' }], properties: ['tipo_de_cliente'] });
  assert.ok(!lista.isError && JSON.stringify(lista).includes(String(id)), JSON.stringify(lista).slice(0, 400));
  assert.ok(!(await claude(ana, 'pedido_tipo_cliente', { id, automatico: true })).isError);
  assert.deepEqual([(await props(id)).tipo_de_cliente, (await props(id)).tipo_de_cliente_a_mano], ['Nuevo', undefined]);
});

test('las consultas van por índice', () => {
  const plan = (sql) => JSON.stringify(enLaBase(`EXPLAIN QUERY PLAN ${sql}`));
  for (const s of ["SELECT * FROM json_each('[1]') j CROSS JOIN compras_cliente c ON c.cuit = j.value", "SELECT * FROM json_each('[1]') j CROSS JOIN compras_cliente c ON c.nombre = j.value WHERE c.cuit IS NULL",
    "SELECT c.cuit FROM json_each('[1]') j CROSS JOIN compras_cliente c ON c.clave = j.value", "SELECT COUNT(*) FROM compras_cliente WHERE fecha BETWEEN '2020-01-01' AND '2020-12-31'"]) assert.ok(!/SCAN c\b|SCAN compras_cliente/.test(plan(s)), plan(s));
});
