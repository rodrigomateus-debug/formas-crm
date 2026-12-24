// Productos del pedido con los entregados y el estado de Producción (pedido de Rodrigo del 17/12/2026, PDV 31935): el pedido
// de Finnegans tenía un solo renglón (la botella) y el PDV dos artículos (la botella y un kit ya entregado). La vista previa
// decía «Productos (1)» y la botella figuraba «Entregados» (lo que decía ClickUp, congelado) cuando en Producción estaba
// «Listo para entregar». Ahora: el estado es el de Producción y los artículos sin renglón también van, sin precio.
// Contra un ClickUp y un Finnegans simulados (puerto 8797), con las variables de .dev.vars.example.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const PDV = String(1300000 + Math.floor(Math.random() * 9000));
const BOTELLA = `BOT_${RUN}`.toUpperCase();
const KIT = `KIT_${RUN}`.toUpperCase();
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const mcp = async (tok, name, args) => (await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

// Lo que dice ClickUp de cada artículo; se cambia a mitad de la prueba (ClickUp quedó atrás de Producción).
const estadoCu = { botella: 'listo para entergar', kit: 'entregados' };
const ARTS = () => [
  { nombre: `Botella ${RUN} - Proveedor`, codigo: BOTELLA, cantidad: 30, status: estadoCu.botella },
  { nombre: `Kit termo ${RUN} - Proveedor`, codigo: KIT, cantidad: 1, status: estadoCu.kit },
];
const field = (name, value, type = 'short_text') => ({ name, type, value });
const tarea = () => {
  const updated = String(Date.now());
  return {
    id: `pe${RUN}`, name: `PDV - ${PDV}`, parent: null, url: `https://app.clickup.com/t/pe${RUN}`, date_updated: updated, status: { status: 'pdv' },
    text_content: `Pedido: PEDVTAFP - ${PDV}\nCliente: Entregados ${RUN} S.A.\nVendedor: Rodrigo Mateus\nEs evento: No\nFecha entrega: 30-11-2026`,
    custom_fields: [field('N° PDV', `PDV - ${PDV}`), field('CLIENTE', `Entregados ${RUN} S.A.`), field('🧑‍💻 VENDEDOR', 'Rodrigo Mateus'),
      { name: 'UNIDAD DE NEGOCIO', type: 'drop_down', value: { name: 'CORPORATE' } }],
    assignees: [], attachments: [],
    subtasks: ARTS().map((a, i) => ({ id: `pe${RUN}-${i}`, name: a.nombre, parent: `pe${RUN}`, url: `https://app.clickup.com/t/pe${RUN}-${i}`, date_updated: updated,
      status: { status: a.status }, assignees: [], tags: [], text_content: `Producto: ${a.nombre}\nCantidad: ${a.cantidad}\nCódigo: ${a.codigo.replace(/_/g, '\\_')}`,
      custom_fields: [field('CANTIDAD ', String(a.cantidad), 'number'), { name: 'UNIDAD DE NEGOCIO', type: 'drop_down', value: { name: 'CORPORATE' } }] })),
  };
};
let server;
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (p === '/clickup/list/901326159292/task') {
      const t = tarea();
      return send({ tasks: Number(url.searchParams.get('page') ?? 0) === 0 ? [t, ...t.subtasks] : [], last_page: true });
    }
    if (p === '/clickup/list/901326159292') return send({ statuses: [] });
    if (p === `/clickup/task/pe${RUN}`) return send(tarea());
    if (p === '/fin/oauth/token') return res.end('"token-de-prueba"');
    // En Finnegans, solo la botella.
    if (p === `/fin/pedidoVenta/PEDVTAFP - ${PDV.padStart(8, '0')}`) {
      return send({ Cliente: 'C-ENT', MonedaCodigo: 'PES', Items: [{ ProductoCodigo: BOTELLA, Cantidad: 30, Precio: 1000, Descripcion: '', IncluyeImpuesto: false }] });
    }
    if (p === `/fin/producto/${BOTELLA}`) return send({ Nombre: `Botella ${RUN}`, ProductoRubroCodigo: 'BAZ' });
    if (p === '/fin/reports/ApiGetDocumentosDestinoByIdentificacionExternaDeals') return send([]);
    send({ error: 'no simulado' }, 404);
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server.close());

const sync = async (full = false) => { const r = (await api('POST', '/integrations/clickup/sync', { full })).data; assert.ok(!r.error, r.error); return r; };
const pedido = async () => (await api('GET', `/records/order?q=${encodeURIComponent(`PDV ${PDV}`)}`)).data.results[0];

test('productos del pedido: todos (los entregados también) y con el estado de Producción', async (t) => {
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba (ver .dev.vars.example)'); return; }
  // 1. El PDV entra a Producción: la botella «listo para entregar», el kit «entregados».
  await sync(true);
  const o = await pedido();
  assert.ok(o, 'creó el pedido');

  // 2. ClickUp queda atrás: dice que la botella está entregada. Al releer los renglones, el pedido sigue mostrando lo de Producción.
  estadoCu.botella = 'entregados';
  const pr = (await api('GET', `/records/order/${o.id}/products?refresh=1`)).data;
  assert.equal(pr.source, 'finnegans');
  const bot = pr.items.find((i) => i.code === BOTELLA);
  assert.ok(bot, 'la botella, del renglón de Finnegans');
  assert.equal(bot.status, 'listo para entergar', 'el estado de Producción, no el de ClickUp');
  assert.equal(bot.sin_renglon, false);

  // 3. El kit no está en Finnegans pero está en Producción (ya entregado): también va, sin precio y sin sumar al total.
  assert.equal(pr.items.length, 2, 'los dos productos del PDV');
  const kit = pr.items.find((i) => i.code === KIT);
  assert.ok(kit, 'el kit entregado aparece');
  assert.equal(kit.status, 'entregados');
  assert.equal(kit.sin_renglon, true);
  assert.equal(kit.subtotal, null);
  assert.equal(kit.quantity, 1);
  assert.equal(pr.total, 30 * 1000, 'el total sigue siendo el de Finnegans');

  // 4. El conector (pedido_detalle) devuelve lo mismo.
  const yo = (await api('GET', '/me')).data;
  const tok = (await api('POST', '/tokens', { name: `MCP ENT ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const r = await mcp(tok, 'pedido_detalle', { id: o.id, partes: ['productos'] });
  const det = JSON.parse(r.content[0].text).productos;
  assert.deepEqual(det.items.map((i) => [i.code, i.status, i.sin_renglon]).sort(), [[BOTELLA, 'listo para entergar', false], [KIT, 'entregados', true]].sort());
});
