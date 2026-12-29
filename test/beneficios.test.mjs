// Beneficios al personal (Ro, 29/12/2026; docs/BENEFICIOS.md): los pedidos de quienes trabajan en la empresa se reconocen al entrar por
// el documento, quedan sin comercial y fuera de las ventas, y siguen el proceso «Va sin logo». Lo dudoso lo confirma una persona, y
// sacar uno lo deja como estaba. Personas inventadas.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { claveNombre, dniDe, reconocer } from '../web/src/beneficiosRegla.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), TIPO = 'BENEFICIOS AL PERSONAL';
let n = 1970000 + Math.floor(Math.random() * 900) * 10;   // rango propio de esta prueba
const dni = () => String(90000000 + Math.floor(Math.random() * 9000000));
const cuil = (d) => `20-${d}-3`;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') || path.startsWith('/mcp') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (nombre, u) => (await call('POST', '/tokens', { name: `${nombre} ${RUN}`, source: 'api', ...(u ? { user_id: u.id } : {}) })).data.token;
const como = (t) => ({ authorization: `Bearer ${t}` });
const mcpDe = (tok) => async (name, args = {}) => {
  const r = (await call('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).data;
  const texto = r.result?.content?.[0]?.text ?? JSON.stringify(r.error);
  return { error: !!r.error || !!r.result?.isError, texto, get datos() { return JSON.parse(texto); } };
};
let admin;
const tok = async () => (admin ??= await tokenDe('Beneficios'));
// Un pedido que entra de Finnegans.
async function entra(p, unidad = 'STP') {
  const num = ++n, clave = `PEDVTA${unidad} - ${num}`;
  const r = await call('POST', '/hooks/pedidos/totales', { totales: { [clave]: 1000 }, pedidos: { [clave]: { fecha: '2026-12-20', ...p } } }, como(await tok()));
  assert.equal(r.data?.nuevos?.creados, 1, JSON.stringify(r.data));
  const id = JSON.parse(enLaBase(`SELECT id FROM records WHERE object_type = 'order' AND json_extract(props, '$.pedido_finnegans') = '${clave}'`)).at(-1).results[0].id;
  return { id, clave, num };
}
const ver = async (id) => (await call('GET', `/records/order/${id}`)).data.record;
const marca = async (id, h) => (await call('GET', `/records/order/${id}/beneficio`, undefined, h)).data;
const A = { nombre: `Zulema Prueba${RUN}`, doc: cuil(dni()) }, B = { nombre: `Horacio Inventado${RUN}` };
// Al final no queda nada: estos pedidos se restan de la venta por día de Finnegans, que otras pruebas miran.
const N0 = n;
after(() => enLaBase(`UPDATE personal SET borrada_at = '2026-12-29' WHERE nombre LIKE '%${RUN}';
  UPDATE records SET archived = 1 WHERE object_type = 'order' AND json_extract(props, '$.pedido_finnegans') IN (${Array.from({ length: n - N0 }, (_, i) => `'PEDVTASTP - ${N0 + i + 1}'`).join(',')})`));

test('la regla: el documento da seguridad; el nombre y lo raro, dudas', () => {
  assert.equal(dniDe('20-05123456-3'), '5123456'); assert.equal(dniDe('5.123.456'), '5123456');
  assert.equal(dniDe('30-71111111-9'), null, 'el CUIT de una empresa no es de una persona');
  assert.equal(claveNombre('PÉREZ, Ana María'), claveNombre('Ana Maria Perez')); assert.equal(claveNombre('Ana'), '');
  const gente = [{ id: 1, nombre: 'Ana Pérez', doc: '30111222', desde: '2024-03-01', hasta: '2026-06-30' }, { id: 2, nombre: 'Luis Gómez', doc: null, desde: null, hasta: null }];
  const r = (c) => { const x = reconocer(gente, c); return x && [x.persona.id, x.seguro]; };
  assert.deepEqual(r({ doc: '27301112224', fecha: '2026-05-02', unidad: 'FORMAS SHOP' }), [1, true]);
  assert.deepEqual(r({ doc: '30111222', fecha: '2026-07-01' }), [1, false], 'compró después de irse');
  assert.deepEqual(r({ doc: '30111222', fecha: '2024-01-01' }), [1, false], 'compró antes de entrar');
  assert.deepEqual(r({ doc: '30111222', fecha: '2026-05-02', comercial: true }), [1, false]);
  assert.deepEqual(r({ doc: '30111222', fecha: '2026-05-02', unidad: 'CORPORATE' }), [1, false]);
  assert.deepEqual(r({ doc: '28999888', nombre: 'Gomez Luis' }), [2, false], 'en la lista le falta el documento');
  assert.equal(r({ doc: '28999888', nombre: 'Ana Pérez' }), null, 'mismo nombre, otro documento: otra persona');
  assert.equal(r({ doc: '30711111119', nombre: 'Luis Gómez' }), null, 'una empresa');
});

test('la lista de personas: validaciones, quién la maneja y que no se filtre', async () => {
  const mal = async (p) => (await call('POST', '/beneficios/personas', { personas: [p] })).status;
  assert.equal(await mal({ nombre: '' }), 400); assert.equal(await mal({ nombre: 'X Y', doc: '123' }), 400);
  assert.equal(await mal({ nombre: 'X Y', desde: '1/2/26' }), 400); assert.equal(await mal({ nombre: 'X Y', desde: '2026-02-01', hasta: '2026-01-01' }), 400);
  assert.equal((await call('POST', '/beneficios/personas', { personas: [A, B] })).data.guardadas, 2);
  assert.equal((await call('POST', '/beneficios/personas', { personas: [{ ...A, desde: '2024-01-01' }] })).status, 200, 'con el mismo documento se actualiza');
  const suyas = (await call('GET', '/beneficios')).data.personas.filter((p) => p.nombre.endsWith(RUN));
  assert.equal(suyas.length, 2); assert.equal(suyas.find((p) => p.doc).desde, '2024-01-01');
  for (const [perfil, si] of [['comercial', false], ['produccion', false], ['marketing', false], ['backoffice', true]]) {
    const h = como(await tokenDe(perfil, await usuario(`ben-${perfil}`, { profile: perfil })));
    assert.equal((await call('GET', '/beneficios', undefined, h)).status, si ? 200 : 403, perfil);
    assert.equal((await call('POST', '/beneficios/personas', { personas: [{ nombre: `Otra ${perfil}${RUN}` }] }, h)).status, si ? 200 : 403, perfil);
  }
});

test('al entrar: seguro, dudoso y común; sin comercial, y sacarlo o ponerlo lo deja como estaba', async () => {
  const seguro = await entra({ cliente: 'ZULEMA', cuit: A.doc }), comun = await entra({ cliente: 'Otro cliente', cuit: cuil(dni()) }), dudoso = await entra({ cliente: B.nombre, cuit: cuil(dni()) });
  const s = await ver(seguro.id);
  assert.equal(s.props.tipo_de_pedido, TIPO); assert.equal(s.props.owner_id ?? null, null);
  assert.equal((await ver(comun.id)).props.tipo_de_pedido, 'PEDIDO NORMAL');
  assert.equal((await ver(dudoso.id)).props.tipo_de_pedido, 'PEDIDO NORMAL', 'por el nombre no se separa solo');
  assert.equal((await marca(dudoso.id)).a_confirmar, true);
  assert.ok((await call('GET', '/beneficios')).data.a_confirmar.some((d) => d.id === dudoso.id));

  // No se le pone comercial, y el tipo no se cambia por afuera.
  const lu = await usuario('ben-lu', { profile: 'comercial' }), L = como(await tokenDe('Lu', lu));
  assert.equal((await call('PATCH', `/records/order/${seguro.id}`, { props: { owner_id: lu.id } })).status, 409);
  assert.equal((await call('PATCH', `/records/order/${seguro.id}`, { props: { tipo_de_pedido: 'PEDIDO NORMAL' } })).status, 400);
  assert.equal((await call('PATCH', `/records/order/${comun.id}`, { props: { tipo_de_pedido: TIPO } })).status, 400);

  // Una comercial ve la marca y nada de la persona; no lo cambia.
  await call('PATCH', `/records/order/${comun.id}`, { props: { owner_id: lu.id } });
  assert.deepEqual(await marca(comun.id, L), { beneficio: false, puede: false });
  assert.equal((await call('PUT', `/records/order/${comun.id}/beneficio`, { beneficio: true }, L)).status, 403);

  // A mano: pierde el comercial y al sacarlo lo recupera; repetirlo no pisa lo guardado.
  const antes = (await ver(comun.id)).updated_at;
  for (let i = 0; i < 2; i++) assert.equal((await call('PUT', `/records/order/${comun.id}/beneficio`, { beneficio: true })).status, 200);
  let r = await ver(comun.id);
  assert.deepEqual([r.props.tipo_de_pedido, r.props.owner_id ?? null, r.updated_at], [TIPO, null, antes]);
  assert.equal((await marca(comun.id)).comercial_antes, lu.name);
  await call('PUT', `/records/order/${comun.id}/beneficio`, { beneficio: false });
  r = await ver(comun.id);
  assert.deepEqual([r.props.tipo_de_pedido, Number(r.props.owner_id)], ['PEDIDO NORMAL', lu.id]);

  // «No»: no se vuelve a preguntar.
  await call('PUT', `/records/order/${dudoso.id}/beneficio`, { beneficio: false });
  assert.equal((await marca(dudoso.id)).a_confirmar, false);
});

test('sigue el proceso «Va sin logo», salvo el que lleva logo', async () => {
  const p = await entra({ cliente: 'ZULEMA', cuit: A.doc }), q = await entra({ cliente: 'ZULEMA', cuit: A.doc });
  for (const x of [p, q]) enLaBase(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${x.id}, 0, 'MOC${RUN}', 'Mochila lisa', 1), (${x.id}, 1, 'TER${RUN}', 'Termo liso', 1);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${x.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  const lisos = async (id) => (await call('GET', `/records/order/${id}/products`)).data.items.filter((i) => i.sin_logo).map((i) => i.name).sort();
  assert.deepEqual(await lisos(p.id), ['Mochila lisa', 'Termo liso']);
  await call('PUT', `/records/order/${q.id}/beneficio`, { beneficio: true, con_logo: true });
  assert.deepEqual(await lisos(q.id), [], 'este lleva logo');
  await call('PUT', `/records/order/${p.id}/sin-logo`, { producto: `TER${RUN}`, producto_nombre: 'Termo liso', sin_logo: false });
  assert.deepEqual(await lisos(p.id), ['Mochila lisa'], 'se saca de uno solo');
});

test('fuera de ventas y desde el conector, con los mismos permisos', async () => {
  const mcp = mcpDe(await tok());
  const total = async () => (await mcp('report', { object_type: 'order', group_by: ['unidad_de_negocio'] })).datos;
  const suma = (d) => JSON.stringify(d.rows ?? d.results ?? d.grupos ?? d);
  const antes = suma(await total());
  const p = await entra({ cliente: 'ZULEMA', cuit: A.doc });
  assert.equal(suma(await total()), antes, 'no suma en el reporte');
  assert.match((await mcp('report', { object_type: 'order', group_by: ['tipo_de_pedido'] })).texto, /BENEFICIOS AL PERSONAL/i, 'salvo que se pregunte por el tipo');
  const x = await entra({ cliente: 'Cualquiera', cuit: cuil(dni()) });
  const r = (await mcp('beneficios_pedidos', { pedidos: [x.clave, 999999999], beneficio: true })).datos;
  assert.deepEqual([r.hechos, r.ids, r.no.length], [1, [x.id], 1]);
  assert.equal((await mcp('beneficios_pedidos', { pedidos: [x.id], beneficio: false })).datos.hechos, 1);
  assert.ok((await mcp('beneficios_personal')).datos.personas.some((q) => q.nombre === A.nombre));
  const c = mcpDe(await tokenDe('Comercial mcp', await usuario('ben-mcp', { profile: 'comercial' })));
  assert.equal((await c('beneficios_personal')).error, true);
  assert.equal((await c('beneficios_pedidos', { pedidos: [p.id], beneficio: false })).error, true);
});
