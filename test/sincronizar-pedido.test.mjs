// «Sincronizar ahora» de un pedido (src/worker/sincroPedido.ts): trae de Finnegans solo ese pedido (si está pago, saldo,
// cobrado, por facturar, total, facturas y remito), con límite de una vez cada 5 minutos por pedido, y lo mismo por el conector
// de Claude (pedido_sincronizar). Contra un Finnegans simulado en el puerto 8797 (.dev.vars.example: FINNEGANS_*).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const BASE = 700000 + (Date.now() % 90000);
const call = async (method, path, body) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

// Tres pedidos: A ya pagó en Finnegans (el Hub todavía cree que no), B pagó la mitad y C no pagó nada. Cada uno con su factura.
const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const pedidos = { A: BASE, B: BASE + 1, C: BASE + 2 };
const ie = (n) => `PEDVTASTP - ${String(n).padStart(8, '0')}`;
const fcIe = (n) => `FC PEDVTASTP-${String(n).padStart(8, '0')} 1`;
const fcDoc = (n) => `FCVTAELECT - ${String(n - 600000).padStart(7, '0')}`;
const saldoDe = { A: 0, B: 605, C: 1210 };   // lo que falta cobrar, con IVA
let consultas = [];
let server;

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (!u.pathname.startsWith('/fin/')) { res.statusCode = 404; return res.end('{}'); }
    const p = decodeURIComponent(u.pathname.slice(5));
    consultas.push(p);
    if (p === 'oauth/token') return res.end('tok');
    const cual = Object.keys(pedidos).find((k) => p.includes(ie(pedidos[k])) || u.searchParams.get('PARAMWEBREPORT_IdentificacionExternaOrigen') === ie(pedidos[k]));
    if (p.startsWith('pedidoVenta/')) return cual ? send({ Cliente: 'CLI', EmpresaCodigo: 'EMPRE01', Fecha: hoy }) : (res.statusCode = 404, res.end('null'));
    const todos = Object.entries(pedidos);
    if (p === 'reports/AnalisisdePedidosdeVentaPorProducto') {
      if (u.searchParams.get('PARAMWEBREPORT_Empresa') !== 'EMPRE01') return send([]);
      return send(todos.map(([, n]) => ({ DOCNROINT: ie(n), IMPORTEMONPRINCIPAL: 1000, IMPORTEPENDIENTEDESTINO: 0, TOTAL: 1210, ESTADO: 'Activa', FECHA: hoy })));
    }
    if (p === 'reports/COMPOSICIONSALDOSCLIENTES') {
      assert.match(req.url, /PARAMWEBREPORT_Empresa=\[EMPRE01,7\]/, 'las dos empresas, sin escapar');
      return send(todos.filter(([k]) => saldoDe[k] > 0).map(([k, n]) => ({ CUENTA: 'Deudores en Cta. Cte.', EMPRESA: 'FORMAS PUBLICITARIAS SA', IDENTIFICACIONEXTERNA: fcIe(n),
        DOCUMENTO: fcDoc(n), DESCRIPCION: String(n), IMPORTEMONPPAL: saldoDe[k] })));
    }
    if (p === 'reports/analisisFacturaVenta') return send(todos.map(([, n]) => ({ DOCNROINT: fcDoc(n), IMPORTEMONPRINCIPAL: 1000, TOTAL: 1210, DESCRIPCION: String(n), IDENTIFICACIONEXTERNA: fcIe(n), ESTADO: 'Activa' })));
    if (p === 'reports/ApiFacturasDeVenta') return send(todos.map(([, n]) => ({ IDENTIFICACIONEXTERNAFACT: fcIe(n), TRANSACCIONSUBTIPOCODIGO: 'PEDVTASTP', IDENTIFICACIONEXTERNA: ie(n), OBTUVOCAE: 'SI' })));
    if (p === 'reports/analisisDespachoVenta') return send([]);
    if (p === 'reports/ApiGetDocumentosDestinoByIdentificacionExternaDeals') {
      const n = cual && pedidos[cual];
      return send(n ? [{ CATEGORIATIPODOCUMENTO: -8, OBTUVOCAE: 'SI', TIPODOCUMENTO: 'FCVTAELECT', DESTINOIDENTIFICACIONEXTERNA: fcIe(n), DESTINONOMBRE: fcDoc(n), DESTINOTRANSACCIONID: n,
        DESTINOIMPORTETOTAL: 1210, DESTINOFECHA: hoy }] : []);
    }
    if (p.startsWith('facturaVenta/')) return send({ NumeroComprobante: `A-0001-${p.slice(-8)}`, Fecha: hoy, CAE: '1' });
    res.statusCode = 404; res.end('null');
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server?.close());

const nuevo = async (k, props) => {
  const r = (await call('POST', '/records/order', { props: { hs_order_name: `PDV SINC ${k} ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_patch(props, '${JSON.stringify({ pedido_finnegans: `PEDVTASTP - ${pedidos[k]}`, ...props })}') WHERE id = ${Number(r.id)}`);
  return Number(r.id);
};

test('sincronizar un pedido trae de Finnegans si está pago, con límite por pedido', async () => {
  // Los tres, con el dato viejo del Hub: ninguno pagó nada.
  const viejo = { hs_total_price: 1000, saldo_pendiente_de_pago_mxn: 1000, importe_cobrado: 0 };
  const A = await nuevo('A', viejo), B = await nuevo('B', viejo), C = await nuevo('C', viejo);

  consultas = [];
  const a = await call('POST', `/records/order/${A}/sincronizar`, {});
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.pago.v, 'ok', 'A ya pagó');
  assert.equal(a.data.cambio, true);
  assert.match(a.data.antes, /No pagó nada/);
  assert.equal(a.data.saldo, 0);
  assert.equal(a.data.cobrado, 1000);
  assert.equal(a.data.facturas_nuevas, 1, 'la factura con CAE queda adjunta');
  assert.ok(consultas.length < 30, `pocas consultas a Finnegans (${consultas.length})`);
  const pa = (await call('GET', `/records/order/${A}`)).data.record.props;
  assert.equal(Number(pa.saldo_pendiente_de_pago_mxn), 0);
  assert.ok(pa.factura_numero, 'el número de factura');

  const b = (await call('POST', `/records/order/${B}/sincronizar`, {})).data;
  assert.equal(b.pago.v, 'parcial', 'B pagó la mitad');
  assert.equal(b.saldo, 500);
  assert.equal(b.cobrado, 500);
  const c = (await call('POST', `/records/order/${C}/sincronizar`, {})).data;
  assert.equal(c.pago.v, 'no', 'C no pagó nada');
  assert.equal(c.cambio, false);

  // Otra vez enseguida: no consulta Finnegans y dice cuándo se puede.
  consultas = [];
  const otra = await call('POST', `/records/order/${A}/sincronizar`, {});
  assert.equal(otra.status, 429);
  assert.match(otra.data.error, /de nuevo en \d+ minuto/);
  assert.equal(consultas.length, 0);
  const est = (await call('GET', `/records/order/${A}/sincronizar`)).data;
  assert.ok(est.proximo, 'cuándo se puede de nuevo');
  assert.equal(est.ultima.pago.v, 'ok');

  // Pasados los 5 minutos, de nuevo; ahora C pagó.
  sql(`UPDATE pedido_sincro SET at = '2020-01-01T00:00:00.000Z' WHERE record_id = ${C}`);
  saldoDe.C = 0;
  assert.equal((await call('POST', `/records/order/${C}/sincronizar`, {})).data.pago.v, 'ok');

  // Un pedido sin su pedido de Finnegans no tiene qué sincronizar.
  const sin = (await call('POST', '/records/order', { props: { hs_order_name: `PDV SINC sin ${RUN}` } })).data;
  const r = await call('POST', `/records/order/${sin.id}/sincronizar`, {});
  assert.equal(r.status, 400);
  assert.match(r.data.error, /no tiene su pedido de Finnegans/);
});

test('el conector de Claude sincroniza con los mismos límites (pedido_sincronizar)', async () => {
  saldoDe.A = 1210;   // A volvió a deber (una nota de débito, por ejemplo)
  const A = await nuevo('A', { hs_total_price: 1000 });
  const yo = (await call('GET', '/me')).data;
  const tok = (await call('POST', '/tokens', { name: `MCP SINC ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'pedido_sincronizar', { id: A });
  const res = r.structuredContent ?? JSON.parse(r.content[0].text);
  assert.equal(res.pago.v, 'no', JSON.stringify(res));
  const otra = await mcp(tok, 'pedido_sincronizar', { id: A });
  assert.ok(otra.isError, 'el límite vale también por el conector');
  const ver = await mcp(tok, 'pedido_sincronizar', { id: A, solo_ver: true });
  const v = ver.structuredContent ?? JSON.parse(ver.content[0].text);
  assert.equal(v.ultima.pago.v, 'no');
});
