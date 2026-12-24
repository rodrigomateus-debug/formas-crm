// Control 1 a 1 de los pedidos contra Finnegans (src/worker/controlFin.ts): qué coincide, qué está sin enlace, qué falta y qué
// sobra; enlazar y traer lo que elige un administrador, también por el conector. Y la carga de HubSpot no revive un pedido
// borrado o combinado en el Hub (src/worker/migrate.ts). Contra un Finnegans simulado en el puerto 8797.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { esDeSoutex } from '../scripts/pedidos-totales.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const seed = Date.now() % 90000;
const BASE = 1_000_000 + seed * 10;
const call = async (method, path, body) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

const dia = (n) => new Date(Date.now() - 3 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);
const VIEJO = dia(300), desde = dia(310), hasta = dia(290);
const ENTREGADO = '1237498998';
// Finnegans: A enlazado, B suelto con otro total, C y D faltan (D con un negocio que tiene su número). E es de esta semana.
const n = { A: BASE, B: BASE + 1, C: BASE + 2, D: BASE + 3, E: BASE + 4, SOBRA: BASE + 5, ST: BASE + 6 };
const clave = (k) => `PEDVTASTP - ${n[k]}`;
const CUIT_FIN = `30-7${String(seed).padStart(7, '0')}-1`, CUIT_VIEJO = `309${String(seed).padStart(7, '0')}2`;
let server, consultas = 0;

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    const p = decodeURIComponent(u.pathname);
    consultas++;
    if (p === '/fin/oauth/token') return res.end('tok');
    if (p === '/fin/reports/AnalisisdePedidosdeVentaPorProducto') {
      if (u.searchParams.get('PARAMWEBREPORT_Empresa') !== 'EMPRE01') return send([]);
      const d = u.searchParams.get('PARAMWEBREPORT_FechaDesde'), h = u.searchParams.get('PARAMWEBREPORT_FechaHasta');
      const fila = (k, fecha) => ({ DOCNROINT: `PEDVTASTP - ${String(n[k]).padStart(8, '0')}`, CLIENTE: `Cliente ${k} ${RUN}`, NRODEIDENTIFICACION: k === 'A' ? CUIT_FIN : '', VENDEDOR: '', FECHA: fecha, ESTADO: 'Activa', IMPORTEMONPRINCIPAL: 500 });
      return send([['A', VIEJO], ['B', VIEJO], ['C', VIEJO], ['D', VIEJO], ['E', dia(3)]].filter(([, f]) => f >= d && f <= h).flatMap(([k, f]) => [fila(k, f), fila(k, f)])
        // Uno de Soutex (PEDVTAST): no es del Hub de Formas, el control no lo cuenta.
        .concat(VIEJO >= d && VIEJO <= h ? [{ ...fila('A', VIEJO), DOCNROINT: `PEDVTAST - ${n.A + 7}` },
          { ...fila('A', VIEJO), DOCNROINT: clave('ST'), CLIENTE: 'TRAFIGURA PRUEBA' }] : []));
    }
    res.statusCode = 404; res.end('null');
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server?.close());

const nuevo = async (k, props) => {
  const r = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido ${k} ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_patch(props, '${JSON.stringify(props)}'), updated_at = '2026-01-05T10:00:00.000Z' WHERE id = ${Number(r.id)}`);
  return Number(r.id);
};
const ficha = async (type, id) => (await call('GET', `/records/${type}/${id}`)).data;

test('control 1 a 1: muestra, enlaza y trae solo lo elegido', async () => {
  const A = await nuevo('A', { pedido_finnegans: clave('A'), pdv_finnegans: String(n.A), hs_total_price: 1000, fecha_pedido: VIEJO });
  const B = await nuevo('B', { pdv_finnegans: String(n.B), hs_total_price: 700, hs_pipeline_stage: ENTREGADO });
  const S = await nuevo('S', { pedido_finnegans: clave('SOBRA'), pdv_finnegans: String(n.SOBRA), fecha_pedido: VIEJO });
  const pipe = (await call('GET', '/meta')).data.pipelines.find((p) => p.id === 'default');
  const deal = (await call('POST', '/records/deal', { props: { dealname: `Negocio D ${RUN}`, pipeline: 'default', dealstage: pipe.stages[0].id, amount: 1 } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pdv_finnegans', '${n.D}') WHERE id = ${Number(deal.id)}`);

  consultas = 0;
  const r = await call('GET', `/pedidos/control?desde=${desde}&hasta=${hasta}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(consultas, 3, 'el token y un informe por empresa');
  assert.equal(r.data.en_finnegans, 4);
  assert.equal(r.data.enlazados, 1);
  assert.deepEqual(r.data.sin_enlace.map((x) => [x.id, x.pedido, x.total, x.total_hub, x.monto_distinto]), [[B, clave('B'), 1000, 700, true]]);
  assert.deepEqual(r.data.faltan.map((x) => x.pedido).sort(), [clave('C'), clave('D')]);
  assert.ok(!JSON.stringify(r.data).includes('PEDVTAST -'), 'los PEDVTAST no figuran');
  assert.deepEqual(r.data.de_soutex.map((x) => [x.pedido, x.id]), [[clave('ST'), null]], 'los de Soutex, aparte');
  assert.ok(r.data.sobran.some((x) => x.id === S));
  assert.equal((await ficha('order', B)).record.props.pedido_finnegans, undefined, 'mirar no cambia nada');

  const a = (await call('POST', '/pedidos/control', { desde, hasta, enlazar: [{ id: B, pedido: clave('B') }, { id: A, pedido: clave('C') }], traer: [clave('C'), clave('D'), clave('A'), clave('ST')] })).data;
  assert.deepEqual(a.enlazados, [{ id: B, pedido: clave('B') }]);
  assert.deepEqual(a.traidos.map((x) => x.pedido), [clave('C'), clave('D')]);
  assert.equal(a.traidos[0].negocio, null);
  assert.equal(a.traidos[1].negocio, Number(deal.id), 'se ata al negocio que tiene su número');
  assert.equal(a.no.length, 3, JSON.stringify(a.no));
  assert.match(a.no.find((x) => x.pedido === clave('ST')).motivo, /Soutex/);

  const b = (await ficha('order', B)).record;
  assert.equal(b.props.pedido_finnegans, clave('B'));
  assert.equal(Number(b.props.hs_total_price), 1000, 'vale el total de Finnegans');
  assert.equal(b.props.hs_pipeline_stage, ENTREGADO, 'la etapa no cambia');
  assert.equal(b.updated_at, '2026-01-05T10:00:00.000Z', 'queda en su lugar');
  const c = (await ficha('order', a.traidos[0].id)).record;
  assert.equal(c.props.hs_pipeline_stage, ENTREGADO);
  assert.equal(c.props.fecha_pedido, VIEJO);
  assert.equal(c.created_at.slice(0, 10), VIEJO);
  assert.equal(c.props.unidad_de_negocio, 'FORMAS SHOP');

  // Repetirlo no duplica, y el control queda sin diferencias (salvo el que sobra).
  const otra = (await call('POST', '/pedidos/control', { desde, hasta, traer: [clave('C')] })).data;
  assert.equal(otra.traidos.length, 0);
  const fin = (await call('GET', `/pedidos/control?desde=${desde}&hasta=${hasta}`)).data;
  assert.equal(fin.enlazados, 4);
  assert.equal(fin.sin_enlace.length + fin.faltan.length + fin.monto_distinto.length, 0);
});

test('control 1 a 1: el CUIT que no es el de Finnegans se muestra y se corrige solo si se pide', async () => {
  const cuit = CUIT_FIN.replace(/\D/g, '');
  const A = (await call('GET', `/pedidos/control?desde=${desde}&hasta=${hasta}`)).data;
  assert.equal(A.cliente_distinto.length, 0, 'sin CUIT en el Hub no es una diferencia');
  const id = Number((await call('GET', `/records/order?q=${encodeURIComponent(`Pedido A ${RUN}`)}&limit=5`)).data.results[0].id);
  const empresa = (await call('POST', '/records/company', { props: { name: `Empresa vieja ${RUN}` } })).data;
  await call('POST', '/associations', { from_id: id, to_id: Number(empresa.id), primary: true });
  sql(`UPDATE records SET props = json_set(props, '$.cuit', '${CUIT_VIEJO}', '$.razon_social', 'Razón vieja'), updated_at = '2026-01-05T10:00:00.000Z' WHERE id = ${id}`);

  const r = (await call('GET', `/pedidos/control?desde=${desde}&hasta=${hasta}`)).data;
  assert.deepEqual(r.cliente_distinto.map((x) => [x.id, x.pedido, x.cuit, x.cuit_hub, x.cliente_hub]), [[id, clave('A'), cuit, CUIT_VIEJO, 'Razón vieja']]);
  assert.equal((await ficha('order', id)).record.props.cuit, CUIT_VIEJO, 'mirar no cambia nada');

  const a = (await call('POST', '/pedidos/control', { desde, hasta, corregir_cliente: [clave('A'), clave('E')] })).data;
  assert.deepEqual(a.clientes, [{ id, pedido: clave('A'), antes: 'Razón vieja', cuit_antes: CUIT_VIEJO, ahora: `Cliente A ${RUN}`, cuit }]);
  assert.equal(a.no.length, 1);
  const f = (await ficha('order', id));
  assert.equal(f.record.props.cuit, cuit);
  assert.equal(f.record.props.razon_social, `Cliente A ${RUN}`);
  assert.equal(f.record.updated_at, '2026-01-05T10:00:00.000Z', 'queda en su lugar');
  assert.ok(JSON.stringify(f.associations ?? f).includes(`Empresa vieja ${RUN}`), 'la empresa que tenía queda');
  assert.equal((await call('GET', `/pedidos/control?desde=${desde}&hasta=${hasta}`)).data.cliente_distinto.length, 0);
});

test('control 1 a 1: límites y permisos, también en el conector', async () => {
  assert.equal((await call('GET', `/pedidos/control?desde=${dia(100)}&hasta=${dia(10)}`)).status, 400, 'hasta 31 días');
  assert.equal((await call('GET', '/pedidos/control?desde=ayer&hasta=hoy')).status, 400);
  const e = (await call('POST', '/pedidos/control', { desde: dia(10), hasta: dia(0), traer: [clave('E')] })).data;
  assert.equal(e.traidos.length, 0);
  assert.match(e.no[0].motivo, /entran solos/);

  const u = (await call('POST', '/users', { email: `control.${RUN}@formas.ar`, name: `Control ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const tok = (await call('POST', '/tokens', { name: `MCP ${RUN}`, source: 'mcp', user_id: u.id })).data.token;
  assert.ok((await mcp(tok, 'pedidos_control_finnegans', { desde, hasta })).isError, 'una comercial no');
  assert.ok((await mcp(tok, 'pedidos_control_aplicar', { desde, hasta, traer: [clave('C')] })).isError);
  const yo = (await call('GET', '/me')).data;
  const adm = (await call('POST', '/tokens', { name: `MCP admin ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(adm, 'pedidos_control_finnegans', { desde, hasta });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.match(r.content[0].text, /"en_finnegans": ?4/);
});

test('la carga de HubSpot no revive un pedido borrado en el Hub ni se lleva el que quedó de una combinación', async () => {
  const token = (await call('POST', '/tokens', { name: `control ${RUN}`, source: 'hubspot' })).data.token;
  const hook = async (body) => (await fetch(`${CRM}/hooks/migrate`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const hs = (i) => String(72_000_000_000 + seed * 10 + i);
  const pdv = String(BASE + 9);
  const rec = (i, name, mas = {}) => ({ type: 'orders', hs_id: hs(i), props: { hs_order_name: name, ...mas }, created_at: '2026-01-01T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' });
  await hook({ kind: 'records', force: true, items: [rec(1, `Borrado ${RUN}`), rec(2, `Combinado ${RUN}`), rec(3, `Archivado allá ${RUN}`)] });
  assert.equal((await call('DELETE', `/records/order/${hs(1)}`)).status, 200);
  await hook({ kind: 'archive', items: [{ kind: 'record', id: hs(3) }] });
  const queda = await nuevo('Q', { pdv_finnegans: pdv });
  sql(`UPDATE records SET archived = 1, merged_into = ${queda} WHERE id = ${hs(2)}`);

  const r = await hook({ kind: 'records', force: true, items: [rec(1, `Borrado ${RUN}`), rec(2, `Combinado ${RUN}`, { pdv_finnegans: pdv }), rec(3, `Archivado allá ${RUN}`)] });
  assert.equal(r.salteados, 2, JSON.stringify(r));
  assert.equal(r.merged, 0, 'el que quedó no se combina con el archivado');
  const lista = (await call('GET', `/records/order?q=${encodeURIComponent(RUN)}&limit=100`)).data.results.map((x) => x.name);
  assert.ok(!lista.includes(`Borrado ${RUN}`), 'sigue borrado');
  assert.ok(lista.includes(`Pedido Q ${RUN}`), 'el que quedó sigue en la lista');
  assert.ok(lista.includes(`Archivado allá ${RUN}`), 'lo que archivó HubSpot sí puede volver');
});

test('los pedidos de Soutex no entran al Hub con la carga de cada hora; los demás sí', async () => {
  assert.ok(esDeSoutex('Refinería Bahía Blanca SA') && esDeSoutex('FORMAS PUBLICITARIAS S.A.', 'Trafigura') && !esDeSoutex('Otro cliente', 'Trafigura'));
  const token = (await call('POST', '/tokens', { name: `soutex ${RUN}`, source: 'finnegans' })).data.token;
  const st = `PEDVTASTP - ${BASE + 7}`, comun = `PEDVTASTP - ${BASE + 8}`;
  const r = await fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ totales: {}, pedidos: { [st]: { cliente: 'TRAFIGURA PRUEBA', fecha: dia(1) }, [comun]: { cliente: `Común ${RUN}`, fecha: dia(1) } } }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).nuevos.creados, 1);
});
