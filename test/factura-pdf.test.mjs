// El PDF de las facturas de FP DEMO (21/12/2026): quedaban en «PDF en camino» para siempre, porque sin CAE nadie completaba
// su número interno de Finnegans y la tarea del PDF las salteaba. Y si un PDF no llega, el pedido lo dice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const N = Number(String(Date.now()).slice(-6));
const api = async (method, path, body, headers = {}) => {
  const res = await fetch(path.startsWith('/hooks') || path.startsWith('/mcp') ? `${BASE}${path}` : `${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
};
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
let fin, conFactura = true;
const documentos = new Map();   // origen exacto en Finnegans → sus documentos (pedidos de No Estrés)
before(async () => {
  fin = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    if (u.pathname.endsWith('oauth/token')) return res.end('tok');
    const origen = u.searchParams.get('PARAMWEBREPORT_IdentificacionExternaOrigen') ?? '';
    const n = origen.match(/\d+$/)?.[0];
    if (origen.startsWith('PEDVTANE')) return res.end(JSON.stringify(documentos.get(origen) ?? []));
    if (u.pathname.endsWith('ApiGetDocumentosDestinoByIdentificacionExternaDeals')) {
      return res.end(JSON.stringify(conFactura ? [{ CATEGORIATIPODOCUMENTO: -8, OBTUVOCAE: 'NO', TIPODOCUMENTO: 'FCVTAELECT', DESTINOIDENTIFICACIONEXTERNA: `FC PDF-${Number(n)} 1`, DESTINONOMBRE: 'FCVTAELECT - 1', DESTINOTRANSACCIONID: 777, DESTINOIMPORTETOTAL: 1000, DESTINOFECHA: '16-12-2026' }] : []));
    }
    res.statusCode = 404; res.end('null');
  });
  await new Promise((r) => fin.listen(8797, r));
});
after(() => { fin?.close(); });

async function pedidoCon(n, empresa) {
  const o = (await api('POST', '/records/order', { props: { hs_order_name: `PDV PDF ${n} ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - ${n}') WHERE id = ${o.id};
    INSERT INTO files (record_id, kind, name, mime, source, source_ref, meta) VALUES (${o.id}, 'factura', 'Factura.pdf', 'application/pdf', 'finnegans', 'FC PDF-${n} 1', '${JSON.stringify({ numero: `A-0001-${n}`, cae: null, empresa })}')`);
  const factura = async () => (await api('GET', `/records/order/${o.id}/files`)).data.find((f) => f.kind === 'factura');
  return { id: o.id, factura };
}

test('PDF de la factura: FP DEMO sin CAE baja, y si no llega el pedido lo dice', async () => {
  const auth = { authorization: `Bearer ${(await api('POST', '/tokens', { name: `PDF demo ${RUN}`, source: 'api' })).data.token}` };
  const pendiente = async (id) => (await api('GET', '/hooks/facturas/pendientes?limit=200', undefined, auth)).data.find((f) => f.id === id);
  const demo = await pedidoCon(N, '7');
  const formas = await pedidoCon(N + 1, 'EMPRE01');
  const f = await demo.factura(), g = await formas.factura();
  assert.equal(f.pdf.estado, 'en_camino');
  assert.equal(g.pdf.estado, 'espera_cae', 'una de Formas sin CAE espera el CAE');

  // La lista de la tarea completa el número interno de la de FP DEMO, no el de la de Formas sin CAE.
  assert.equal((await pendiente(f.id)).transaccion_id, 777);
  assert.equal((await pendiente(g.id)).transaccion_id, undefined);

  // No se pudo bajar: el pedido dice por qué y aparece en los chequeos.
  assert.equal((await api('POST', `/hooks/facturas/${f.id}/pdf-error`, { motivo: 'x' })).status, 401);
  assert.equal((await api('POST', `/hooks/facturas/${f.id}/pdf-error`, {}, auth)).status, 400);
  assert.equal((await api('POST', `/hooks/facturas/${f.id}/pdf-error`, { motivo: 'Finnegans no devolvió el PDF.' }, auth)).status, 200);
  assert.deepEqual((await demo.factura()).pdf, { estado: 'no_llego', motivo: 'Finnegans no devolvió el PDF.' });
  assert.ok(await pendiente(f.id), 'la tarea la sigue intentando');

  // «Volver a buscar», desde el conector: vuelve a «en camino» y no se repite antes de 5 minutos.
  const tok = (await api('POST', '/tokens', { name: `MCP pdf ${RUN}`, source: 'mcp' })).data.token;
  const mcp = async (args) => (await api('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'factura_pdf', arguments: args } })).data.result;
  const r = await mcp({ id: demo.id });
  assert.equal(r.structuredContent?.estado, 'en_camino', JSON.stringify(r));
  assert.equal((await demo.factura()).pdf.estado, 'en_camino');
  assert.equal((await api('POST', `/records/order/${demo.id}/factura-pdf`, {})).status, 429);
  assert.equal((await api('POST', `/records/order/${formas.id}/factura-pdf`, {})).status, 409, 'sin CAE no se pide');

  // «Solo mira» no puede.
  const mira = (await api('POST', '/users', { email: `mira.pdf.${RUN}@formas.ar`, name: `Mira ${RUN}`, role: 'viewer' })).data;
  assert.equal((await api('POST', `/records/order/${demo.id}/factura-pdf`, {}, { 'x-dev-user': mira.email })).status, 403);

  // Llega: queda listo y sin rastro del error.
  assert.equal((await api('PUT', `/hooks/facturas/${f.id}/pdf`, new TextEncoder().encode('%PDF-1.4 prueba'), { ...auth, 'content-type': 'application/pdf' })).status, 200);
  const lista = await demo.factura();
  assert.equal(lista.pdf.estado, 'listo');
  assert.equal(lista.meta.pdf_error, undefined);

  // Finnegans no la tiene entre los documentos del pedido (anulada o rehecha): se dice, no queda «en camino».
  conFactura = false;
  const otra = await pedidoCon(N + 2, '7');
  await pendiente((await otra.factura()).id);
  assert.match((await otra.factura()).pdf.motivo, /no encuentra la factura/);
});

test('PDF de la factura: FP DEMO sale siempre con «FP DEMO Proforma»', () => {
  const s = readFileSync(new URL('../scripts/facturas-pdf.mjs', import.meta.url), 'utf8');
  assert.match(s, /7: \{ empresaId: 90, archivo: 'ProformaFPDemo\.jrxml', formato: 'FP DEMO Proforma' \}/);
  assert.match(s, /EMPRE01: \{ empresaId: 16, archivo: 'FacturaSF\.jrxml', formato: 'FACTURA DE VENTA FP' \}/);
});

// 22/12/2026: los pedidos de No Estrés pasaron a la numeración general y Finnegans los guarda con ceros. Se buscaban sin ellos:
// su factura salía de la cola sin el número interno y el PDF no llegaba nunca.
test('PDF de la factura: No Estrés con numeración vieja o nueva, y no sale de la cola sin su número interno', async () => {
  const doc = (ie, id, cae) => [{ CATEGORIATIPODOCUMENTO: -8, OBTUVOCAE: cae, TIPODOCUMENTO: 'FCVTAELECT', DESTINOIDENTIFICACIONEXTERNA: ie, DESTINONOMBRE: 'FCVTAELECT - 1', DESTINOTRANSACCIONID: id, DESTINOIMPORTETOTAL: 1000, DESTINOFECHA: '22-12-2026' }];
  const armar = async (num) => {
    const o = (await api('POST', '/records/order', { props: { hs_order_name: `PDV NE ${num} ${RUN}` } })).data;
    const ie = `FC NE-${num}-${RUN} 1`;
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTANE - ${num}') WHERE id = ${o.id};
      INSERT INTO files (record_id, kind, name, mime, source, source_ref, meta) VALUES (${o.id}, 'factura', 'Factura.pdf', 'application/pdf', 'finnegans', '${ie}', '${JSON.stringify({ numero: `A-${num}`, cae: '1', empresa: 'EMPRE01' })}');
      INSERT INTO facturas_pendientes (record_id, ie, created_at) VALUES (${o.id}, '${ie}', '2020-01-01T00:00:00.000Z')`);
    return { ie, id: async () => (await api('GET', `/records/order/${o.id}/files`)).data.find((f) => f.kind === 'factura').meta.transaccion_id };
  };
  const nueva = await armar(N), vieja = await armar(84);
  documentos.set(`PEDVTANE - ${String(N).padStart(8, '0')}`, doc(nueva.ie, 9001, 'NO'));   // Finnegans todavía no le marcó el CAE
  documentos.set('PEDVTANE - 84', doc(vieja.ie, 9002, 'SI'));
  const sync = async () => (await api('POST', '/integrations/finnegans/sync', { barrido: false })).data;
  await sync();
  assert.equal(await vieja.id(), 9002, 'la numeración vieja, sin ceros');
  assert.equal(await nueva.id(), undefined);
  documentos.set(`PEDVTANE - ${String(N).padStart(8, '0')}`, doc(nueva.ie, 9001, 'SI'));
  const r = await sync();
  assert.equal(await nueva.id(), 9001, 'siguió en la cola hasta tener su número interno');
  assert.ok(['sin_token', 'disparado', 'reciente'].includes(r.pdf), `hay un PDF para bajar y se llama a la tarea (${r.pdf})`);
});
