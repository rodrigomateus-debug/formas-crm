// «Traer pedidos nuevos» de Producción (src/worker/produccionSincro.ts): trae de Finnegans los pedidos de venta nuevos, les arma
// el PDV y dice cuántos entraron; para todos juntos, una vez cada 2 minutos. Lo tocan administradores y Producción,
// por la pantalla y por el conector de Claude (produccion_traer_pedidos). Contra un Finnegans simulado en el puerto 8797
// (.dev.vars.example: FINNEGANS_*). Datos ficticios. Al terminar, la configuración de Producción vuelve a como estaba.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const BASE = 800000 + (Date.now() % 90000);
const call = async (method, path, body) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const mcp = async (tok, name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const libre = () => sql("UPDATE settings SET value = '{}' WHERE key = 'produccion_sincro'");

const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const ie = (n) => `PEDVTASTP - ${String(n).padStart(8, '0')}`;
// Dos pedidos nuevos en Formas Shop (uno con dos productos) y otro que ya se anuló.
let pedidos = [BASE, BASE + 1];
const anulado = BASE + 2;
let consultas = [];
let server;
let antes = null;

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (!u.pathname.startsWith('/fin/')) { res.statusCode = 404; return res.end('{}'); }
    const p = decodeURIComponent(u.pathname.slice(5));
    consultas.push(p);
    if (p === 'oauth/token') return res.end('tok');
    if (p === 'reports/AnalisisdePedidosdeVentaPorProducto') {
      if (u.searchParams.get('PARAMWEBREPORT_Empresa') !== 'EMPRE01') return send([]);
      return send([
        ...pedidos.map((n) => ({ DOCNROINT: ie(n), CLIENTE: `Cliente ${RUN}`, NRODEIDENTIFICACION: '', VENDEDOR: '', FECHA: hoy, ESTADO: 'Activa', IMPORTEMONPRINCIPAL: 1000 })),
        { DOCNROINT: ie(anulado), CLIENTE: `Cliente ${RUN}`, FECHA: hoy, ESTADO: 'Anulada', IMPORTEMONPRINCIPAL: 0 },
      ]);
    }
    if (p.startsWith('pedidoVenta/')) {
      const n = Number(p.match(/(\d+)$/)?.[1]);
      return send({ Cliente: 'CLI', EmpresaCodigo: 'EMPRE01', Fecha: hoy, MonedaCodigo: 'PES', Items: [
        { ProductoCodigo: `GOR${RUN}`, Descripcion: `Gorra ${RUN}`, Cantidad: 100, Precio: 10 },
        ...(n === BASE ? [{ ProductoCodigo: `TAZ${RUN}`, Descripcion: `Taza ${RUN}`, Cantidad: 50, Precio: 10 }] : []),
      ] });
    }
    if (p.startsWith('producto/')) return send({ Codigo: p.slice(9), Nombre: p.slice(9) });
    res.statusCode = 404; res.end('null');
  });
  await new Promise((r) => server.listen(8797, r));
  antes = (await call('GET', '/produccion/config')).data;
  // Como en producción (pedidosAMano.ts, 18/12/2026): nadie crea pedidos a mano, y «Traer pedidos» los crea igual.
  sql("INSERT INTO settings (key, value) VALUES ('pedidos_a_mano', 'no') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const cfg = (await call('PUT', '/produccion/config', { replica_clickup: false })).data;
  assert.equal(cfg.replica_clickup, false);
  // Como si la réplica se hubiera apagado ayer (los pedidos entran con la fecha del pedido de Finnegans, hoy a las 12 UTC).
  sql(`UPDATE settings SET value = json_set(value, '$.hub_desde', '${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z') WHERE key = 'produccion'`);
  // Los pedidos de Finnegans que dejaron las pruebas anteriores de la tanda (sin PDV) quedan fuera: si no, «Traer pedidos»
  // gasta consultas leyendo sus productos y el tope (45) depende de cuántas pruebas corrieron antes, no de esta.
  sql(`UPDATE records SET created_at = '2000-01-01T00:00:00.000Z' WHERE object_type = 'order' AND json_extract(props, '$.pdv_finnegans') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM produccion p WHERE p.record_id = records.id AND p.es_pdv = 1)`);
});
after(async () => {
  server?.close();
  sql("DELETE FROM settings WHERE key = 'pedidos_a_mano'");
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

const pedidoDe = async (n) => (await call('GET', `/records/order?q=${encodeURIComponent(String(n))}`)).data?.results?.find((r) => String(r.props?.pdv_finnegans) === String(n));

test('traer pedidos nuevos: entran de Finnegans con su PDV y dice cuántos; después, una vez cada 2 minutos', async () => {
  libre();
  const est = (await call('GET', '/produccion/traer-pedidos')).data;
  assert.equal(est.puede, true, 'el administrador lo ve');
  consultas = [];
  const r = await call('POST', '/produccion/traer-pedidos', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.pedidos_nuevos, 2, JSON.stringify(r.data));
  assert.ok(r.data.pdvs_armados >= 2, `PDV armados: ${JSON.stringify(r.data)}`);
  assert.match(r.data.texto, /2 pedidos nuevos/);
  assert.ok(consultas.filter((c) => c.startsWith('reports/')).length === 2, 'un informe por empresa');
  assert.ok(r.data.consultas < 45, `dentro del tope de consultas (${r.data.consultas})`);

  // Los dos pedidos están en Producción con sus artículos (sin esperar la corrida de cada 10 minutos).
  const prod = (await call('GET', '/produccion?unidades=FORMAS%20SHOP')).data.pdvs;
  const a = prod.find((p) => p.npdv === String(BASE));
  const b = prod.find((p) => p.npdv === String(BASE + 1));
  assert.ok(a && b, 'los dos PDV en Producción');
  assert.equal(a.articulos.length, 2);
  assert.equal(b.articulos.length, 1);
  assert.equal(prod.some((p) => p.npdv === String(anulado)), false, 'el anulado no entra');

  // Enseguida otra vez: no consulta Finnegans y dice cuándo se puede.
  consultas = [];
  const otra = await call('POST', '/produccion/traer-pedidos', {});
  assert.equal(otra.status, 429);
  assert.match(otra.data.error, /de nuevo en \d+ minuto/);
  assert.equal(consultas.length, 0);
  const e2 = (await call('GET', '/produccion/traer-pedidos')).data;
  assert.ok(e2.proximo);
  assert.equal(e2.ultima.resultado.pedidos_nuevos, 2);

  // Pasados los 2 minutos: los mismos pedidos no entran dos veces.
  libre();
  const tercera = (await call('POST', '/produccion/traer-pedidos', {})).data;
  assert.equal(tercera.pedidos_nuevos, 0, JSON.stringify(tercera));
  // (puede armar PDV de pedidos de otras pruebas que quedaron sin el suyo: no se cuenta acá)
  assert.match(tercera.texto, /Sin pedidos nuevos/);
  assert.equal((await call('GET', '/produccion?unidades=FORMAS%20SHOP')).data.pdvs.filter((p) => p.npdv === String(BASE)).length, 1);
});

test('perfiles: Producción sí (también por el conector); Ventas, Back office, Logística sola y «Solo mira» no', async () => {
  const ceci = await usuario('ceci-traer', { profile: 'produccion' });
  const bo = await usuario('bo-traer', { perfiles: ['backoffice'] });
  const andrea = await usuario('andrea-traer', { profile: 'comercial' });
  const martin = await usuario('martin-traer', { profile: 'logistica' });
  const mira = await usuario('mira-traer', { role: 'viewer', profile: 'produccion' });

  pedidos = [BASE + 10];
  libre();
  const r = await mcp(await tokenDe(ceci), 'produccion_traer_pedidos', {});
  assert.ok(!r.isError, r.content?.[0]?.text);
  const res = r.structuredContent ?? JSON.parse(r.content[0].text);
  assert.equal(res.pedidos_nuevos, 1, JSON.stringify(res));
  // El límite vale igual por el conector.
  const tokCeci = await tokenDe(ceci);
  const otra = await mcp(tokCeci, 'produccion_traer_pedidos', {});
  assert.ok(otra.isError, 'una vez cada 2 minutos, también por el conector');
  const est = await mcp(tokCeci, 'produccion_traer_pedidos', { solo_estado: true });
  const v = est.structuredContent ?? JSON.parse(est.content[0].text);
  assert.equal(v.puede, true, 'Producción lo puede');
  assert.equal(v.ultima.resultado.pedidos_nuevos, 1);

  for (const u of [andrea, bo, martin, mira]) {
    libre();
    const x = await mcp(await tokenDe(u), 'produccion_traer_pedidos', {});
    assert.ok(x.isError, `${u.name} no lo puede`);
  }
  const lg = await mcp(await tokenDe(martin), 'produccion_traer_pedidos', { solo_estado: true });
  const lv = lg.structuredContent ?? JSON.parse(lg.content[0].text);
  assert.equal(lv.puede, false, 'Logística sola no ve el botón');
});
