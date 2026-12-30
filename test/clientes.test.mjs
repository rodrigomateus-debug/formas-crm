// Compras de clientes: el cálculo del estado (scripts/clientes.mjs, sin red) y la aplicación en las empresas (/hooks/clientes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { calcular, compraDePedido, cruzar, armarClientes, mepPorFecha } from '../scripts/clientes.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const HOY = '2026-11-03';
const c = (fecha, usd = 1000, vendedor = 'Eli') => ({ fecha, usd, vendedor, unidad: 'Formas Shop' });

test('estado del cliente con los umbrales del tablero', () => {
  assert.equal(calcular([c('2026-09-01')], HOY).estado_cliente, 'Nuevo', 'primera compra en los últimos 12 meses');
  assert.equal(calcular([c('2024-03-01'), c('2026-08-01')], HOY).estado_cliente, 'Recuperado', 'volvió después de más de 12 meses');
  assert.equal(calcular([c('2025-06-01'), c('2025-12-01'), c('2026-10-01')], HOY).estado_cliente, 'Activo');
  // Compra cada ~30 días y lleva 120 sin comprar: más de 90 y de 2,5 × 30.
  const seguido = ['2024-07-01', '2024-08-01', '2024-09-01', '2024-10-01', '2024-11-01', '2024-12-01', '2025-01-01', '2025-02-01', '2025-03-01',
    '2025-04-01', '2025-05-01', '2025-06-01', '2025-07-01'].map((f) => c(f));
  assert.equal(calcular(seguido, '2025-10-29').estado_cliente, 'En riesgo');
  assert.equal(calcular(seguido, '2025-08-15').estado_cliente, 'Activo', 'todavía dentro de su ritmo');
  assert.equal(calcular([c('2025-06-01')], HOY).estado_cliente, 'Perdido', 'más de 12 meses sin comprar');
  assert.equal(calcular([c('2023-06-01')], HOY).estado_cliente, 'Dormido', 'más de 2 años');
  const r = calcular([c('2025-01-10', 1000, 'Lucia'), c('2026-02-01', 3000, 'Eli'), c('2026-05-01', -500, 'Eli')], HOY);
  assert.equal(r.cantidad_de_compras, 2, 'la nota de crédito no es una compra');
  assert.equal(r.compra_historica_usd, 3500);
  assert.equal(r.compra_12m_usd, 2500);
  assert.equal(r.ticket_promedio_usd, 1750);
  assert.equal(r.fecha_ultima_compra, '2026-02-01');
  assert.equal(r.vendedora_finnegans, 'Eli');
  assert.equal(calcular([c('2026-05-01', -100)], HOY), null, 'solo notas de crédito: sin compras');
});

test('año por año, el mejor año y lo que queda por recuperar', () => {
  const r = calcular([c('2019-05-01', 2000), c('2022-03-01', 9000), c('2022-08-01', 3000), c('2022-09-01', -1000), c('2026-02-01', 1500), c('2026-06-01', 500)], HOY);
  assert.deepEqual(r.anios, [{ anio: 2026, pedidos: 2, usd: 2000 }, { anio: 2022, pedidos: 2, usd: 11000 }, { anio: 2019, pedidos: 1, usd: 2000 }], 'la nota de crédito resta y no es un pedido');
  assert.deepEqual([r.pedidos_12m, r.compra_12m_usd, r.mejor_ano_usd, r.por_recuperar_usd], [2, 2000, 11000, 9000]);
  assert.equal(calcular([c('2026-02-01', 1500)], HOY).por_recuperar_usd, 0, 'quien está en su mejor año no tiene nada por recuperar');
  assert.equal(calcular([c('2022-03-01', 9000)], HOY).por_recuperar_usd, 9000, 'quien dejó de comprar, todo su mejor año');
});

test('la historia vale hasta marzo de 2023, los pesos de antes van a su dólar y Soutex no cuenta', () => {
  const mep = mepPorFecha([{ fecha: '2018-10-29', venta: 37 }, { fecha: '2023-01-01', venta: 100 }]);
  assert.ok(mep('2017-06-15') > 15 && mep('2017-06-15') < 18, 'en 2017 el dólar no valía 37');
  assert.equal(mep('2018-10-29'), 37);
  const h = (fecha, extra = {}) => ({ fecha, cuit: '30-71234567-1', cliente: 'ACME S.A.', tipo: 'Factura', neto: 1000, ...extra });
  const [a, ...otros] = armarClientes({ pedidos: [{ fecha: '2023-03-15', importe: 1000, cliente: 'ACME S.A.', cuit: '30712345671', vendedor: null, unidad: 'Corporate' }],
    historico: [h('2019-02-01', { tipo: 'Pedido' }), h('2023-03-20'), h('2023-04-01'), h('2022-01-01', { cliente: 'SOUTEX S.A.', cuit: '30-79999999-1' })], mep, saldos: { porCuit: new Map() }, hoy: HOY });
  assert.equal(otros.length, 0, 'Soutex no es un cliente');
  assert.equal(a.props.cantidad_de_compras, 3, 'el pedido de marzo no corta las facturas de esa quincena; las de abril en adelante ya son pedidos');
});

test('qué pedidos cuentan como compra', () => {
  const linea = (extra) => ({ EMPRESA: 'EMPRE01', DOCNROINT: 'PEDVTAFP - 1', FECHA: '05-10-2026', CLIENTE: 'ACME SA', NRODEIDENTIFICACION: '30-71234567-1',
    VENDEDOR: 'Carmen Donoso', IMPORTE: 1000, TRANSACCONSUBTIPONOMBRE: 'Pedido de Venta - FP', ESTADO: 'Activa', ...extra });
  const p = compraDePedido([linea(), linea({ IMPORTE: 500, FECHA: '03-10-2026' })]);
  assert.deepEqual([p.fecha, p.importe, p.unidad, p.cuit], ['2026-10-03', 1500, 'Corporate', '30712345671']);
  assert.equal(compraDePedido([linea({ USRNUMOC: 'Beneficios al personal' })]), null);
  assert.equal(compraDePedido([linea({ CLIENTE: 'FORMAS PUBLICITARIAS S.A.' })]), null, 'ventas a Formas');
  assert.ok(compraDePedido([linea({ CLIENTE: 'FORMAS PUBLICITARIAS S.A.', DESCITEM: 'Pelotita antiestrés' })]), 'salvo los antiestrés');
  assert.equal(compraDePedido([linea({ TRANSACCONSUBTIPONOMBRE: 'Pedido de Venta - Meli' })]), null, 'Mercado Libre no tiene cliente');
  assert.equal(compraDePedido([linea({ TRANSACCONSUBTIPONOMBRE: 'OBJETIVOS DE VENTA' })]), null);
  assert.equal(compraDePedido([linea({ USRNUMOC: 'kit noestres' })]).unidad, 'NoEstres');
});

test('cruce con las empresas: código, CUIT o nombre único; el histórico solo antes de los pedidos', () => {
  const mep = mepPorFecha([{ fecha: '2020-01-01', venta: 80 }, { fecha: '2026-01-01', venta: 1500 }]);
  const pedidos = [{ fecha: '2026-03-01', importe: 1_500_000, cliente: 'ACME S.A.', cuit: '30712345671', vendedor: 'Eli', unidad: 'Formas Shop' },
    { fecha: '2026-04-01', importe: 300_000, cliente: 'Beta SRL', cuit: null, vendedor: 'Lucia', unidad: 'Formas Shop' }];
  const historico = [{ fecha: '2021-05-01', cuit: '30-71234567-1', cliente: 'ACME SOCIEDAD ANONIMA', tipo: 'Factura', neto: 80_000 },
    { fecha: '2026-03-01', cuit: '30-71234567-1', cliente: 'ACME S.A.', tipo: 'Factura', neto: 1_500_000 }];   // ya está como pedido
  const clientes = armarClientes({ pedidos, historico, mep, saldos: { porCuit: new Map([['30712345671', { saldo: 1210, vencido: 0 }]]) }, hoy: HOY });
  const acme = clientes.find((x) => x.cuit === '30712345671');
  assert.equal(acme.props.compra_historica_usd, 2000, '1.000 del pedido + 1.000 del histórico de 2021');
  assert.equal(acme.props.estado_cliente, 'Recuperado');
  assert.equal(acme.props.saldo_pendiente, 1210);
  const empresas = [{ id: 1, name: 'Acme', cuit: null, codigo: '77' }, { id: 2, name: 'Otra', cuit: '30-71234567-1' }, { id: 3, name: 'BETA S.R.L.' }, { id: 4, name: 'Nadie' }];
  const { updates, via } = cruzar(empresas, clientes, { codigoDe: new Map([['77', '30712345671']]) });
  assert.deepEqual(updates.map((u) => u.id), [1, 2, 3]);
  assert.deepEqual(via, { codigo: 1, cuit: 1, nombre: 1 });
  assert.equal(updates[0].completar.cuit, '30-71234567-1');
  assert.equal(updates[0].completar.codigo_de_finnegans, '77');
});

test('una empresa suma sus razones sociales; un grupo que se mide junto toma el estado de todas', () => {
  const mep = mepPorFecha([{ fecha: '2020-01-01', venta: 1000 }]);
  // Gulf compraba seguido y lleva meses sin comprar con su CUIT; DeltaPatagonia (otra razón social del mismo cliente) sigue comprando.
  const seguido = ['2025-07-01', '2025-08-01', '2025-09-01', '2025-10-01', '2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01'];
  const pedidos = [...seguido.map((fecha) => ({ fecha, importe: 1_000_000, cliente: 'GULF OIL ARGENTINA S.A.', cuit: '30552871029', vendedor: 'Mili', unidad: 'Corporate' })),
    { fecha: '2026-10-08', importe: 5_000_000, cliente: 'DELTAPATAGONIA S.A.', cuit: '30715370928', vendedor: 'Mili', unidad: 'Corporate' },
    { fecha: '2026-09-01', importe: 2_000_000, cliente: 'OTRA RAZON S.A.', cuit: '30711111118', vendedor: 'Mili', unidad: 'Corporate' }];
  const saldos = { porCuit: new Map([['30715370928', { saldo: 100, vencido: 10 }], ['30711111118', { saldo: 50, vencido: 0 }]]) };
  const clientes = armarClientes({ pedidos, historico: [], mep, saldos, hoy: HOY });
  assert.equal(clientes.find((x) => x.cuit === '30552871029').props.estado_cliente, 'En riesgo', 'Gulf sola');
  // Una empresa con dos razones sociales: suma las dos.
  const conRazones = cruzar([{ id: 9, name: 'Delta', cuit: '30-71537092-8', cuits: ['30715370928', '30711111118'] }], clientes, { hoy: HOY });
  const d = conRazones.updates[0].props;
  assert.equal(d.compra_historica_usd, 7000);
  assert.equal(d.cantidad_de_compras, 2);
  assert.equal(d.saldo_pendiente, 150);
  assert.equal(d.estado_propio, d.estado_cliente, 'sin grupo, el estado propio es el mismo');
  // Grupo «Gulf»: Gulf Oil y DeltaPatagonia, cada una con su ficha; una tercera del grupo sin compras propias.
  const empresas = [{ id: 1, name: 'GULF OIL ARGENTINA S.A.', cuit: '30-55287102-9', grupo: 7 }, { id: 2, name: 'DeltaPatagonia', cuit: '30-71537092-8', grupo: 7 },
    { id: 3, name: 'Sin compras', grupo: 7 }, { id: 4, name: 'Otra', cuit: '30-71111111-8' }];
  const { updates, grupos } = cruzar(empresas, clientes, { hoy: HOY });
  const de = (id) => updates.find((u) => u.id === id).props;
  assert.equal(de(1).estado_propio, 'En riesgo', 'Gulf sola sigue en riesgo');
  assert.equal(de(1).estado_cliente, de(2).estado_cliente, 'el estado del cliente es el del grupo');
  assert.notEqual(de(1).estado_cliente, 'En riesgo', 'el grupo sigue comprando');
  assert.equal(de(1).compra_historica_usd, 12000, 'los números de la empresa siguen siendo los suyos');
  assert.equal(de(3).estado_cliente, de(2).estado_cliente, 'la del grupo sin compras toma el estado del grupo');
  assert.equal(de(3).compra_historica_usd, null);
  assert.equal(de(4).estado_cliente, de(4).estado_propio, 'la que no está en un grupo, igual que siempre');
  assert.deepEqual(grupos.map((g) => [g.id, g.compras.compra_historica_usd, g.compras.fecha_ultima_compra]), [[7, 17000, '2026-10-08']]);
});

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('las compras se aplican en la empresa, completan lo que falta y se limpian', async () => {
  const tok = (await call('POST', '/tokens', { name: `Clientes ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  assert.equal((await call('GET', '/hooks/clientes/empresas')).status, 401);
  const emp = (await call('POST', '/records/company', { props: { name: `Compradora ${RUN}`, razon_social: 'La que puso la vendedora' } })).data;
  const props = { estado_cliente: 'En riesgo', fecha_ultima_compra: '2026-07-01', compra_historica_usd: 12345, compra_12m_usd: 2000, ticket_promedio_usd: 1234, saldo_pendiente: 50000, saldo_vencido: 10000 };
  const r = (await call('POST', '/hooks/clientes/aplicar', { updates: [{ id: emp.id, props, completar: { cuit: '30-71234567-1', razon_social: 'COMPRADORA SA' } }], resumen: { cruzadas: 1 } }, H)).data;
  assert.deepEqual([r.actualizadas, r.completadas], [1, 1]);
  const got = (await call('GET', `/records/company/${emp.id}`)).data.record.props;
  assert.equal(got.estado_cliente, 'En riesgo');
  assert.equal(got.compra_historica_usd, 12345);
  assert.equal(got.cuit, '30-71234567-1', 'completa el CUIT que faltaba');
  assert.equal(got.razon_social, 'La que puso la vendedora', 'no pisa lo que ya estaba');
  assert.equal((await call('PATCH', `/records/company/${emp.id}`, { props: { estado_cliente: 'Activo' } })).data?.record?.props?.estado_cliente ?? 'En riesgo', 'En riesgo', 'es de solo lectura');
  assert.ok((await call('GET', '/hooks/clientes/empresas', undefined, H)).data.some((e) => e.id === emp.id && e.estado === 'En riesgo'));
  await call('POST', '/hooks/clientes/aplicar', { limpiar: [emp.id] }, H);
  assert.equal((await call('GET', `/records/company/${emp.id}`)).data.record.props.estado_cliente, undefined);
  assert.equal((await call('GET', '/hooks/clientes/estado', undefined, H)).data.cruzadas, 1);
});

test('historial: años guardados, permisos al ver, ordenar y filtrar, y conector', async () => {
  const ok = async (method, path, body, headers) => { const r = await call(method, path, body, headers); assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const H = { authorization: `Bearer ${(await ok('POST', '/tokens', { name: `Historial ${RUN}`, source: 'api' })).token}` };
  const persona = (n) => ok('POST', '/users', { email: `${n}.hc${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial' });
  const [ana, eva] = [await persona('ana'), await persona('eva')];
  const como = (u) => ({ 'x-dev-user': u.email });
  const nueva = async (n, owner) => (await ok('POST', '/records/company', { props: { name: `${n} ${RUN}hc`, owner_id: owner.id } })).id;
  const ids = { grande: await nueva('Grande', ana), chica: await nueva('Chica', ana), deEva: await nueva('De Eva', eva) };
  const props = (mejor, doce) => ({ estado_cliente: 'Perdido', estado_propio: 'Perdido', compra_historica_usd: mejor * 2, compra_12m_usd: doce, pedidos_12m: doce ? 1 : 0, cantidad_de_compras: 7, mejor_ano_usd: mejor, por_recuperar_usd: mejor - doce });
  const anios = [{ anio: 2022, pedidos: 5, usd: 80000 }, { anio: 2019, pedidos: 2, usd: 80000 }];
  const aplicar = (lista) => ok('POST', '/hooks/clientes/aplicar', { updates: lista }, H);
  await aplicar([{ id: ids.grande, props: { ...props(80000, 0), anios } }, { id: ids.chica, props: { ...props(500, 100), anios: [{ anio: 2026, pedidos: 1, usd: 100 }] } }, { id: ids.deEva, props: { ...props(3000, 0), anios: [] } }]);

  const h = await ok('GET', `/records/company/${ids.grande}/compras`, undefined, como(ana));
  assert.deepEqual(h.anios, anios);
  assert.equal(h.compras.por_recuperar_usd, 80000);
  // Con la misma lista no se escribe de nuevo; un año que ya no está se va; una corrida vieja (sin años) no los toca.
  await aplicar([{ id: ids.grande, props: { ...props(80000, 0), anios: anios.slice(0, 1) } }]);
  await aplicar([{ id: ids.grande, props: props(80000, 0) }]);
  assert.deepEqual((await ok('GET', `/records/company/${ids.grande}/compras`)).anios, anios.slice(0, 1));

  // Las de otra: ni en la ficha, ni en la lista, ni filtrando; al ordenar quedan al final, sin decir nada.
  assert.equal((await call('GET', `/records/company/${ids.grande}/compras`, undefined, como(eva))).status, 403);
  const lista = async (u, extra) => (await ok('GET', `/records/company?listado=1&limit=50&q=${RUN}hc${extra}`, undefined, como(u))).results;
  const IMPORTES = ['compra_historica_usd', 'compra_12m_usd', 'pedidos_12m', 'cantidad_de_compras', 'mejor_ano_usd', 'por_recuperar_usd'];
  for (const k of IMPORTES) {
    const l = await lista(eva, `&sort=${k}&dir=desc`);
    assert.equal(l[0].id, ids.deEva, `${k}: primero la suya`);
    for (const r of l.slice(1)) assert.equal(r.props[k], undefined, `${k} no viaja`);
    assert.deepEqual((await lista(eva, `&filters=${encodeURIComponent(JSON.stringify([{ prop: k, op: 'gte', value: 0 }]))}`)).map((r) => r.id), [ids.deEva], `${k}: filtrar no las trae`);
  }
  assert.deepEqual((await lista(ana, '&sort=por_recuperar_usd&dir=desc')).slice(0, 2).map((r) => r.id), [ids.grande, ids.chica], 'a su dueña, primero la que más dejó de comprar');

  const claude = async (u, name, args) => {
    const { token } = await ok('POST', '/tokens', { name: `hc ${u.name}`, source: 'mcp', user_id: u.id });
    return (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  };
  const suyo = await claude(ana, 'compras_empresa', { company_id: ids.grande });
  assert.match(JSON.stringify(suyo), /80000/);
  const ajeno = await claude(eva, 'compras_empresa', { company_id: ids.grande });
  assert.ok(ajeno.isError && !/80000/.test(JSON.stringify(ajeno)));

  await ok('POST', '/hooks/clientes/aplicar', { limpiar: [ids.grande] }, H);
  assert.deepEqual((await ok('GET', `/records/company/${ids.grande}/compras`)).anios, []);
  assert.match(JSON.stringify(enLaBase(`EXPLAIN QUERY PLAN SELECT anio, pedidos, usd FROM empresa_compras_anio WHERE company_id = 1 ORDER BY anio DESC`)), /PRIMARY KEY/);
});
