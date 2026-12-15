// Total sin IVA de los pedidos desde Finnegans (scripts/pedidos-totales.mjs y /hooks/pedidos/totales) y el pie de cada
// columna del tablero de pedidos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as T from '../scripts/pedidos-totales.mjs';
const { totalesPorPedido, clavePedido, filasDeSaldo, vendedoresPorPedido, direccionDeEntrega, entregasPorPedido, partesDireccion } = T;

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('total sin IVA por pedido a partir de los renglones del informe', () => {
  const fila = (doc, imp, extra = {}) => ({ DOCNROINT: doc, IMPORTEMONPRINCIPAL: imp, ESTADO: 'Activa', ...extra });
  const t = totalesPorPedido([
    [fila('PEDVTASTP - 31277', 1000), fila('PEDVTASTP - 31277', 250.255), fila('PEDVTAFP - 12', 10), fila('PEDVTAFP - 12', 99, { ESTADO: 'Anulada' }), fila('PDVOBJETIVOS - 1', 5e8)],
    [fila('PEDVTASTP - 00031277', 7), fila('PEDVTANE - 84', 300)],
  ]);
  assert.deepEqual(t, { 'PEDVTASTP - 31277': 1250.26, 'PEDVTAFP - 12': 10, 'PEDVTANE - 84': 300 }, 'Formas primero, sin anulados ni objetivos');
  assert.equal(clavePedido('pedvtastp-00031277'), 'PEDVTASTP - 31277');
  assert.equal(clavePedido('29-10-2026'), null);
});

test('el vendedor de cada pedido: el que más se repite en sus renglones, sin STP ni objetivos', () => {
  const fila = (doc, v) => ({ DOCNROINT: doc, VENDEDOR: v, ESTADO: 'Activa' });
  const v = vendedoresPorPedido([
    [fila('PEDVTAFP - 2402', 'SENINI, LUCIA'), fila('PEDVTAFP - 2402', 'SENINI, LUCIA'), fila('PEDVTAFP - 2402', 'Otro'), fila('PEDVTASTP - 9', 'STP'), fila('PDVOBJETIVOS - 1', 'X')],
    [fila('PEDVTAFP - 00002402', 'Otra empresa'), fila('PEDVTANE - 5', ' Elizabeth Reynoso ')],
  ]);
  assert.deepEqual(v, { 'PEDVTAFP - 2402': 'SENINI, LUCIA', 'PEDVTANE - 5': 'Elizabeth Reynoso' }, 'Formas primero, sin STP ni objetivos');
});

test('el hook de totales pide token de administrador y valida el cuerpo', async () => {
  assert.equal((await call('POST', '/hooks/pedidos/totales', { totales: {} })).status, 401, 'sin token no');
  const tok = (await call('POST', '/tokens', { name: `Totales ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  assert.equal((await call('POST', '/hooks/pedidos/totales', { nada: 1 }, H)).status, 400);
  const r = (await call('POST', '/hooks/pedidos/totales', { totales: { 'PEDVTASTP - 1': 5, 'no es un pedido': 3 } }, H)).data;
  assert.equal(r.recibidos, 1, 'solo los números de pedido válidos');
  // Los pedidos con su número de Finnegans los crea la sincronización de ClickUp: la prueba de punta a punta está en
  // test/pedidos.test.mjs («total sin IVA de Finnegans…»).
});

test('al combinar el pedido de HubSpot con su PDV de Finnegans quedan el pedido de Finnegans y su fecha', async () => {
  const tok = (await call('POST', '/tokens', { name: `Combinar ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  const n = 600000 + Math.floor(Math.random() * 99999);
  // El PDV entra por Finnegans (con su pedido, su fecha y la razón social, que son de solo lectura).
  const alta = (await call('POST', '/hooks/pedidos/totales', { totales: {}, pedidos: { [`PEDVTASTP - ${n}`]: { cliente: `Razón ${RUN}`, cuit: '30711111119', fecha: '2026-11-04' } } }, H)).data;
  assert.equal(alta.nuevos?.creados, 1, JSON.stringify(alta));
  const pdv = (await call('GET', `/records/order?q=${encodeURIComponent(`PDV ${n}`)}`)).data.results[0];
  // El que armó HubSpot al ganar el negocio, sin número de PDV.
  const hs = (await call('POST', '/records/order', { props: { hs_order_name: `Cliente ${RUN}` } })).data;
  const r = await call('POST', `/records/order/${hs.id}/merge`, { other_id: pdv.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = r.data.props;
  assert.equal(p.pdv_finnegans, String(n));
  assert.equal(p.pedido_finnegans, `PEDVTASTP - ${n}`, 'el pedido de Finnegans (solo lectura) no se pierde');
  assert.equal(p.razon_social, `Razón ${RUN}`);
  assert.equal(p.fecha_pedido, '2026-11-04');
});

test('saldos: del informe de composición solo van los deudores, sin datos del cliente', () => {
  const f = filasDeSaldo([
    { CUENTA: 'Deudores en Cta. Cte.', IDENTIFICACIONEXTERNA: 'FCVTAELECT - 2583', DOCUMENTO: 'FCVTAELECT - 2583', DESCRIPCION: '31089 / SIN OC', IMPORTEMONPPAL: '1210.5', FECHAVTO: '20-11-2026', ORGANIZACION: 'CLIENTE SA', CUIT: '30-11111111-1' },
    { CUENTA: 'Proveedores', DOCUMENTO: 'FCCOMPRA - 1', IMPORTEMONPPAL: '-500' },
    { CUENTA: 'Deudores en Cta. Cte.', DOCUMENTO: 'FCVTAELECT - 1', IMPORTEMONPPAL: '0' },
  ]);
  assert.deepEqual(f, [{ emp: 'EMPRE01', ie: 'FCVTAELECT - 2583', doc: 'FCVTAELECT - 2583', desc: '31089 / SIN OC', importe: 1210.5, vto: '20-11-2026' }]);
  assert.deepEqual(filasDeSaldo(null), []);
});

test('el PDV de la descripción de una factura o un remito, como lo escriben', () => {
  for (const [d, n, ne] of [['31089', 31089, false], ['2407 / OC N°: 4400197895', 2407, false], ['PDV:36 NOESTRES', 36, true], ['PDV N° 31512 / OC: 1', 31512, false],
    ['PDV N°: 31512 - OC N°: 9', 31512, false], ['PDV NOESTRES N° 36', 36, true], ['pdv 31089', 31089, false], ['PDV 31224 / SIN OC', 31224, false]]) {
    assert.deepEqual(T.pdvDeDescripcion(d), { n, ne }, d);
  }
  assert.equal(T.pdvDeDescripcion('ROMI ML'), null);
  assert.equal(T.pdvDeDescripcion('PONCHO PAMPA'), null);
});

test('por facturar, sin IVA y al centavo: lo pendiente en Finnegans, los remitos de Corporate, los anticipos y las facturas', () => {
  const ped = (doc, neto, pend, total, extra = {}) => ({ DOCNROINT: doc, IMPORTEMONPRINCIPAL: neto, IMPORTEPENDIENTEDESTINO: pend, TOTAL: total, ESTADO: 'Activa', ...extra });
  const resumen = T.resumenPedidos([[
    ped('PEDVTASTP - 00031277', 1000, 0, 1210),       // Formas Shop facturado (y su remito de entrega nunca se factura)
    ped('PEDVTASTP - 31278', 1000, 1000, 1210),       // Formas Shop sin facturar
    ped('PEDVTAFP - 2413', 600, 0, 1452), ped('PEDVTAFP - 2413', 600, 0, 1452),   // Corporate remitido, el remito sin facturar
    ped('PEDVTAFP - 2414', 1000, 400, 1210),          // Corporate: remitió 600 y los facturó; 400 sin remitir
    ped('PEDVTAFP - 2415', 5000, 5000, 6050),         // Corporate con anticipo de 2000 ya facturado
    ped('PEDVTAFP - 2416', 1000, 1000, 1210),         // Finnegans lo da pendiente, pero se facturó sin enlazar al pedido
    ped('PEDVTAFP - 2417', 1000, 0, 1210),            // facturado y después una nota de crédito por un descuento
    ped('PEDVTAFP - 2418', 1000, 1000, 1210, { ESTADO: 'Anulada' }),
    ped('PEDVTAFP - 2419', 3600, 0, 4356),            // facturado directo, anulado con nota y refacturado; un remito sin facturar
    ped('PDVOBJETIVOS - 1', 9e9, 9e9, 9e9),
  ]]);
  assert.equal(resumen.get('PEDVTAFP - 2413').neto, 1200);
  assert.equal(resumen.has('PDVOBJETIVOS - 1'), false);
  const fac = (doc, neto, total, desc, extra = {}) => ({ DOCNROINT: doc, IMPORTEMONPRINCIPAL: neto, TOTAL: total, DESCRIPCION: desc, ESTADO: 'Activa', IDENTIFICACIONEXTERNA: doc, ...extra });
  const docs = T.docsDeFacturas([{ emp: 'EMPRE01', filas: [
    fac('FCVTAELECT - 1', 1000, 1245, '31277', { IDENTIFICACIONEXTERNA: 'FC PEDVTASTP-00031277 1' }),
    fac('FCVTAELECT - 2', 600, 726, 'pdv 2414', { IDENTIFICACIONEXTERNA: 'FC FPREMVTA-1979 1' }),
    fac('FACTVENANTMASIVO - 3', 2000, 2420, '2415', { PRODUCTO: 'ANTICIPO FINANCIERO' }),
    fac('FCVTAELECT - 4', 1000, 1210, 'PDV N° 2416 / OC: 7'),
    fac('FCVTAELECT - 5', 1000, 1210, '2417'),
    fac('NCVEE - 6', -100, -121, '2417'),
    fac('FCVTAELECT - 7', 300, 363, 'ROMI ML'),
    fac('NCVEE - 8', -1000, -1210, 'NC ANULA FC 4', { IDENTIFICACIONEXTERNA: 'NC FCVTAELECT-4 1' }),
    fac('FCVTAELECT - 9', 1000, 1210, '2416'),
    fac('FCVTAELECT - 10', 3080, 3727, '2419 / OC: 1180/2026', { IDENTIFICACIONEXTERNA: 'FC PEDVTAFP-00002419 1' }),
    fac('NCVEE - 11', -3080, -3727, '2419 / OC: 1180/2026'),
    fac('FCVTAELECT - 12', 3080, 3727, '2419 / OC: 1180/2026'),
  ] }]);
  assert.equal(docs.get('EMPRE01|FACTVENANTMASIVO - 3').anticipo, 2000);
  const orig = T.origenesDe([{ emp: 'EMPRE01', filas: [
    { TRANSACCIONSUBTIPOCODIGO: 'PEDVTASTP', IDENTIFICACIONEXTERNA: 'PEDVTASTP - 00031277', IDENTIFICACIONEXTERNAFACT: 'FC PEDVTASTP-00031277 1' },
    { TRANSACCIONSUBTIPOCODIGO: 'FPREMVTA', IDENTIFICACIONEXTERNA: 'FPREMVTA - 1979', IDENTIFICACIONEXTERNAFACT: 'FC FPREMVTA-1979 1', DESCRIPCION: '' },
  ] }, { emp: '7', filas: [
    // FP DEMO numera igual: su FCVTAELECT - 5 sale de otro pedido y no tiene que pisar a la de Formas.
    { TRANSACCIONSUBTIPOCODIGO: 'PEDVTAFP', IDENTIFICACIONEXTERNA: 'PEDVTAFP - 00000099', IDENTIFICACIONEXTERNAFACT: 'FCVTAELECT - 5' },
  ] }, { emp: 'EMPRE01', filas: [
    // La FCVTAELECT - 9 sale de dos documentos: un pedido ajeno y un remito del 2416, que es lo que dice la factura.
    { TRANSACCIONSUBTIPOCODIGO: 'FPREMVTA', IDENTIFICACIONEXTERNA: 'FPREMVTA - 1990', IDENTIFICACIONEXTERNAFACT: 'FCVTAELECT - 9', DESCRIPCION: 'pdv 2416' },
    { TRANSACCIONSUBTIPOCODIGO: 'PEDVTAFP', IDENTIFICACIONEXTERNA: 'PEDVTAFP - 00002413', IDENTIFICACIONEXTERNAFACT: 'FCVTAELECT - 9' },
  ] }]);
  // El remito facturado no dice el PDV: se encontró buscando los remitos del pedido.
  const asignadas = T.asignarFacturas(docs, orig, resumen, new Map([['FPREMVTA - 1979', 'PEDVTAFP - 2414']]));
  assert.deepEqual(Object.fromEntries([...asignadas].map(([k, v]) => [k.split('|')[1], v])), {
    'FCVTAELECT - 1': 'PEDVTASTP - 31277', 'FCVTAELECT - 2': 'PEDVTAFP - 2414', 'FACTVENANTMASIVO - 3': 'PEDVTAFP - 2415', 'FCVTAELECT - 4': 'PEDVTAFP - 2416',
    'FCVTAELECT - 5': 'PEDVTAFP - 2417', 'NCVEE - 6': 'PEDVTAFP - 2417', 'FCVTAELECT - 7': null, 'NCVEE - 8': 'PEDVTAFP - 2416', 'FCVTAELECT - 9': 'PEDVTAFP - 2416',
    'FCVTAELECT - 10': 'PEDVTAFP - 2419', 'NCVEE - 11': 'PEDVTAFP - 2419', 'FCVTAELECT - 12': 'PEDVTAFP - 2419',
  });
  const remitos = T.remitosPendientes([{ emp: 'EMPRE01', filas: [
    { DOCNROINT: 'FPREMVTA - 2001', IMPORTEPENDIENTEDESTINO: 1200, DESCRIPCION: 'pdv 2413', ESTADO: 'Activa' },
    { DOCNROINT: 'FPREMVTA - 2002', IMPORTEPENDIENTEDESTINO: 1000, DESCRIPCION: 'pdv 31277', ESTADO: 'Activa' },   // de Formas Shop: no cuenta
    { DOCNROINT: 'FPREMVTA - 2003', IMPORTEPENDIENTEDESTINO: 50, DESCRIPCION: '', ESTADO: 'Activa' },
    { DOCNROINT: 'FPREMVTA - 2004', IMPORTEPENDIENTEDESTINO: 520, DESCRIPCION: 'pdv 2419', ESTADO: 'Activa' },
  ] }]);
  const pend = T.pendientePorRemitos(remitos, resumen);
  assert.deepEqual([...pend.porPedido], [['PEDVTAFP - 2413', 1200], ['PEDVTAFP - 2419', 520]]);
  assert.deepEqual(pend.sinPedido.map((r) => r.doc), ['FPREMVTA - 2002', 'FPREMVTA - 2003']);
  const anticipos = T.anticiposDe(docs, asignadas);
  assert.deepEqual([...anticipos], [['PEDVTAFP - 2415', 2000]]);
  assert.deepEqual(T.porFacturarDe(resumen, pend.porPedido, anticipos, T.netoFacturado(docs, asignadas)), {
    'PEDVTASTP - 31277': 0, 'PEDVTASTP - 31278': 1000, 'PEDVTAFP - 2413': 1200, 'PEDVTAFP - 2414': 400, 'PEDVTAFP - 2415': 3000,
    'PEDVTAFP - 2416': 0, 'PEDVTAFP - 2417': 0, 'PEDVTAFP - 2418': 0, 'PEDVTAFP - 2419': 520,
  });
  // Para el CRM: cada comprobante con su pedido y su total/neto exacto.
  const crm = T.facturasParaCrm(docs, asignadas);
  assert.deepEqual(crm['EMPRE01|FCVTAELECT - 1'], { pedido: 'PEDVTASTP - 31277', factor: 1.245 });
  assert.deepEqual(crm['EMPRE01|FCVTAELECT - 7'], { pedido: null, factor: 1.21 });
});

test('lo cobrado de cada pedido sale de sus facturas, no de restar el saldo del total del pedido', () => {
  // Una factura que no coincide con su pedido (aviso del 20/11/2026, PDV 31748): pedido de 432.361,80 sin IVA, factura de
  // neto 357.323,80 sin cobrar nada. Restando el saldo (357.323,80) del total del pedido parecía que ya había pagado el 17 %.
  const ped = (doc, neto, pend, total) => ({ DOCNROINT: doc, IMPORTEMONPRINCIPAL: neto, IMPORTEPENDIENTEDESTINO: pend, TOTAL: total, ESTADO: 'Activa' });
  const resumen = T.resumenPedidos([[ped('PEDVTASTP - 31748', 432361.8, 0, 523157.78), ped('PEDVTAFP - 2500', 10000, 0, 12100), ped('PEDVTAFP - 2501', 1000, 1000, 1210)]]);
  const fac = (doc, neto, total, desc) => ({ DOCNROINT: doc, IMPORTEMONPRINCIPAL: neto, TOTAL: total, DESCRIPCION: desc, ESTADO: 'Activa', IDENTIFICACIONEXTERNA: doc });
  const docs = T.docsDeFacturas([{ emp: 'EMPRE01', filas: [
    fac('FCVTAELECT - 20', 357323.8, 432361.8, '31748'),
    fac('FACTVENANTMASIVO - 21', 5000, 6050, '2500'),   // el anticipo, cobrado entero: ya no está en el informe de saldos
    fac('FCVTAELECT - 22', 5000, 6050, '2500'),          // la final, sin cobrar
    fac('NCVEE - 23', -1000, -1210, '2500'),             // una nota de crédito sin aplicar: no es un pago
  ] }]);
  const asignadas = T.asignarFacturas(docs, new Map(), resumen);
  const fila = (doc, importe) => ({ CUENTA: 'Deudores en Cta. Cte.', EMPRESA: 'FORMAS PUBLICITARIAS SA', IDENTIFICACIONEXTERNA: doc, DOCUMENTO: doc, DESCRIPCION: '', IMPORTEMONPPAL: importe });
  const filas = T.filasDeSaldo([fila('FCVTAELECT - 0000020', 432361.8), fila('FCVTAELECT - 0000022', 6050), fila('NCVEE - 23', -1210),
    fila('COBRANZAFORMAS - 1', -500)]);   // una cobranza sin aplicar no es de ninguna factura: no cuenta hasta que se aplica
  assert.deepEqual(T.cobradoDe(resumen, docs, asignadas, filas), { 'PEDVTASTP - 31748': 0, 'PEDVTAFP - 2500': 5000, 'PEDVTAFP - 2501': 0 });
});

test('una factura sin IVA (FP DEMO) cuyos renglones suman una nada más que el total sigue siendo sin IVA', () => {
  // FCVTAELECT - 2726 del PDV 31748 (20/11/2026): 3 renglones de 144.120,60 suman 432.361,80000000005 en coma flotante,
  // contra un total de 432.361,80. El total/neto daba 0,9999999999999999 y se descartaba: el CRM le sacaba un 21 % de IVA
  // al saldo y lo cobrado daba 253.699,90 en vez de 216.180,90 (el 50 % de adelanto).
  const resumen = T.resumenPedidos([[], [1, 2, 3].map(() => ({ DOCNROINT: 'PEDVTASTP - 31748', IMPORTEMONPRINCIPAL: 144120.6, IMPORTEPENDIENTEDESTINO: 0, TOTAL: 523157.78, ESTADO: 'Activa' }))]);
  const docs = T.docsDeFacturas([{ emp: '7', filas: [1, 2, 3].map(() => ({ DOCNROINT: 'FCVTAELECT - 2726', IMPORTEMONPRINCIPAL: 144120.6, TOTAL: 432361.8,
    DESCRIPCION: '31748', ESTADO: 'Activa', IDENTIFICACIONEXTERNA: 'FC PEDVTASTP-00031748 1' })) }]);
  assert.ok(docs.get('7|FCVTAELECT - 2726').neto > 432361.8, 'el neto, sumado en coma flotante, se pasa del total');
  const asignadas = T.asignarFacturas(docs, new Map(), resumen);
  assert.deepEqual(T.facturasParaCrm(docs, asignadas)['7|FCVTAELECT - 2726'], { pedido: 'PEDVTASTP - 31748', factor: 1 });
  const filas = T.filasDeSaldo([{ CUENTA: 'Deudores en Cta. Cte.', EMPRESA: 'FP DEMO', IDENTIFICACIONEXTERNA: 'FC PEDVTASTP-00031748 1', DOCUMENTO: 'FCVTAELECT - 2726',
    DESCRIPCION: '31748', IMPORTEMONPPAL: 216180.9 }]);
  assert.deepEqual(T.cobradoDe(resumen, docs, asignadas, filas), { 'PEDVTASTP - 31748': 216180.9 });
  assert.ok(Math.abs(T.factorTotalNeto(523157.78, 432361.8) - 1.21) < 1e-6);
  assert.equal(T.factorTotalNeto(100, 0), null);
});

// Dirección de entrega (datos inventados): la columna de dirección y, si está vacía, las observaciones de entrega cuando
// parecen una dirección (la tienda STP la manda ahí: «… CP: 1428»).
test('dirección de entrega: la columna o, si no, las observaciones que parecen una dirección', () => {
  assert.equal(direccionDeEntrega('Calle Falsa 123, CABA', 'otra cosa'), 'Calle Falsa 123, CABA');
  assert.equal(direccionDeEntrega('', 'Calle Falsa 123, Piso: 2, CP: 1428'), 'Calle Falsa 123, Piso: 2, CP: 1428');
  assert.equal(direccionDeEntrega(null, 'Dirección de entrega: Av. Siempreviva 742 Ciudad: CABA'), 'Av. Siempreviva 742 Ciudad: CABA');
  assert.equal(direccionDeEntrega('', 'Mitre 450 piso 3'), 'Mitre 450 piso 3');
  for (const obs of ['Entregar antes del 20 de diciembre', 'contacto 1155667788', '300 unidades por caja', 'Horario 9 a 13 hs', 'Coordinar antes 15/12', ''])
    assert.equal(direccionDeEntrega('', obs), null, obs);
  assert.equal(direccionDeEntrega(1234, ''), null, 'un número (id de Finnegans) no es una dirección');
});

test('una dirección por pedido, Formas antes que FP DEMO, sin anulados ni objetivos', () => {
  const f = (doc, dir, obs, extra = {}) => ({ DOCNROINT: doc, USRDIRECCIONENTREGA: dir, USROBSERVACIONESENTREGA: obs, ESTADO: 'Activa', ...extra });
  const e = entregasPorPedido([
    [f('PEDVTAFP - 9001', '', 'nada'), f('PEDVTAFP - 9001', 'Calle Falsa 123', ''), f('PEDVTASTP - 9002', '', 'Siempreviva 742, CP: 1406'),
      f('PEDVTAFP - 9003', 'Calle Falsa 1', '', { ESTADO: 'Anulada' }), f('PDVOBJETIVOS - 1', 'Calle Falsa 2', '')],
    [f('PEDVTASTP - 00009002', 'Otra Calle 99', ''), f('PEDVTANE - 9004', '', 'llamar antes')],
  ]);
  assert.deepEqual(e, { 'PEDVTAFP - 9001': 'Calle Falsa 123', 'PEDVTASTP - 9002': 'Siempreviva 742, CP: 1406', 'PEDVTANE - 9004': null });
});

test('el hook de totales guarda la dirección de Finnegans y la sugiere en la entrega del pedido', async () => {
  const tok = (await call('POST', '/tokens', { name: `Entregas ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  const n = 80000 + Math.floor(Math.random() * 9999);
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Dir ${RUN}` } })).data;
  // El pedido de Finnegans no se escribe desde la pantalla: lo pone el alta de pedidos.
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command',
    `UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - ${n}') WHERE id = ${pedido.id}`], { stdio: 'pipe' });
  const url = `/records/order/${pedido.id}/direcciones`;
  let r = (await call('POST', '/hooks/pedidos/totales', { totales: {}, entregas: { [`PEDVTASTP - ${n}`]: 'Calle Falsa 123, CP: 1428' } }, H)).data;
  assert.ok(r.entregas?.cambiadas >= 1, JSON.stringify(r));
  let d = (await call('GET', url)).data;
  assert.equal(d.sugerida, 'Calle Falsa 123, CP: 1428');
  assert.equal(d.sugerida_de, 'finnegans');
  r = (await call('POST', '/hooks/pedidos/totales', { totales: {}, entregas: { [`PEDVTASTP - ${n}`]: null } }, H)).data;
  assert.equal(r.entregas.cambiadas, 0, 'si Finnegans ya no la trae, no se borra la que había');
  assert.equal((await call('GET', url)).data.sugerida, 'Calle Falsa 123, CP: 1428');
});

test('la dirección en partes para Google Maps: calle y altura, localidad, CP; el piso aparte; sin teléfonos', () => {
  const p = (t) => { const x = partesDireccion(t); return [x.consulta, x.altura, x.cp, x.detalle]; };
  assert.deepEqual(p('Calle Falsa 123, Piso: 2, Dpto: B, CP: 1428'), ['Calle Falsa 123, 1428', '123', '1428', 'Piso 2, Dpto B']);
  assert.deepEqual(p('Dirección de entrega: Av. Siempreviva 742 Ciudad: Sarandí Provincia: Buenos Aires Código postal: 1872'),
    ['Av. Siempreviva 742, Sarandí, Buenos Aires, 1872', '742', '1872', null]);
  assert.deepEqual(p('Recibe Juan. Tel 1155667788. Lavalle 1234, CABA, CP 1048'), ['Lavalle 1234, CABA, 1048', '1234', '1048', null]);
  assert.deepEqual(p('Calle Falsa, 1234, CP:1824, , Ciudad Lanús Oeste'), ['Calle Falsa 1234, Ciudad Lanús Oeste, 1824', '1234', '1824', null], 'la columna separa calle y altura');
  assert.deepEqual(p('Av. 9 de Julio 1500 - CABA - CP: 1043'), ['Av. 9 de Julio 1500, CABA, 1043', '1500', '1043', null], 'el 9 es del nombre');
  assert.deepEqual(p('Sarmiento 450 2 piso (timbre), Ciudad: CABA'), ['Sarmiento 450, CABA', '450', null, 'Piso 2']);
  assert.deepEqual(p('Calle Falsa 1234 entre Otra y Otra 2, CABA'), ['Calle Falsa 1234, CABA', '1234', null, null]);
  assert.equal(partesDireccion('llamar antes de ir').consulta, null);
});
