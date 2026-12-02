// Kits desglosados en Producción (produccion.ts, kitsDesglosados y agregarPieza): un kit que se compra entero y Producción
// separa en sus piezas. Contra un ClickUp simulado (puerto 8797), como test/produccion.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(60000 + Math.floor(Math.random() * 20000));
const PDV = `pk${RUN}`;
const KIT = `${PDV}-kit`;
const OTRO = `${PDV}-otro`;
const SUELTA = `${PDV}-suelta`;
const F = { cantidad: 'eb9f3a13-3f31-4a2f-b924-3cfaec8d376f', unidad: '8dcf7531-1dad-45f5-aff3-bb9e45895c98', npdv: 'c0ead31a-5a3e-4a89-b666-f2d282a6f921' };
const CECI = { id: 9101, username: `Ceci ${RUN}`, email: `ceci.k.${RUN}@formas.ar` };
const unidad = { id: F.unidad, name: 'UNIDAD DE NEGOCIO', type: 'drop_down', value: 'u-shop', type_config: { options: [{ id: 'u-shop', name: 'FORMAS SHOP', orderindex: 0 }] } };

async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}

// El PDV con el kit (Set) y otro producto aparte (Taza), los dos con código. Las piezas que se crean van dentro del kit.
const piezas = [];       // las subtareas creadas dentro del kit
const creadas = [];      // lo que recibió ClickUp al crear
const art = (id, nombre, codigo, extra = {}) => ({
  id, name: nombre, parent: PDV, url: `https://app.clickup.com/t/${id}`, date_updated: String(Date.now()), orderindex: id === KIT ? '1' : '2',
  status: { status: 'pedido al proveedor' }, assignees: [CECI], tags: [], text_content: codigo ? `Producto: ${nombre}\nCantidad: 29\nCódigo: ${codigo}` : '',
  custom_fields: [unidad, { id: F.cantidad, name: 'CANTIDAD ', type: 'number', value: '29' }], ...extra,
});
const kit = () => ({ ...art(KIT, `Cuadernos ${RUN}`, `SET_${RUN}`), subtasks: piezas });
const pdv = () => ({
  id: PDV, name: `PDV - ${NPDV}`, parent: null, url: `https://app.clickup.com/t/${PDV}`, date_updated: String(Date.now()), status: { status: 'pdv' }, assignees: [CECI], tags: [],
  text_content: `Pedido: PEDVTASTP - ${NPDV}\nCliente: Kits ${RUN} S.A.\nVendedor: Rodrigo Mateus`,
  custom_fields: [{ id: F.npdv, name: 'N° PDV', type: 'short_text', value: `PDV - ${NPDV}` }, unidad],
  // Como hace ClickUp: al leer el PDV vienen sus subtareas directas, no las piezas que están dentro del kit.
  subtasks: [kit(), art(OTRO, `Taza ${RUN}`, `TAZ_${RUN}`), ...(sueltaPuesta ? [art(SUELTA, `Bolsa ${RUN}`, null)] : [])].map(({ subtasks: _s, ...t }) => t),
});
let sueltaPuesta = false;

let server;
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    let body = '';
    req.on('data', (ch) => { body += ch; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      if (p === '/clickup/list/901326159292/task' && req.method === 'POST') {
        creadas.push(json);
        const t = { ...art(`${KIT}-p${piezas.length}`, json.name, null), parent: json.parent, top_level_parent: PDV, status: { status: json.status } };
        piezas.push(t);
        return send(t);
      }
      if (p === '/clickup/list/901326159292/task') {
        // La lista trae todo, con las piezas colgando del kit (y sin top_level_parent, para probar el caso sin él).
        const p0 = pdv();
        return send({ tasks: [p0, ...p0.subtasks, ...piezas.map(({ top_level_parent: _t, ...x }) => x)], last_page: true });
      }
      // Los mismos estados que test/produccion.test.mjs (el CRM los guarda por un día).
      if (p === '/clickup/list/901326159292') return send({ statuses: [{ status: 'ingreso de pedido', color: 'var(--cu-status-red)', type: 'open' }, { status: 'pdv', color: '#a18072', type: 'unstarted' }, { status: 'en revision', color: '#0f9d9f', type: 'custom' },
        { status: 'en el impresor', color: '#ffc53d', type: 'custom' }, { status: 'listo para entergar', color: '#008844', type: 'custom' },
        { status: 'anulado', color: '#8d8d8d', type: 'done' }, { status: 'entregados', color: '#008844', type: 'closed' }] });
      if (p === '/clickup/team') return send({ teams: [{ id: 1, members: [{ user: CECI }] }] });
      if (p === `/clickup/task/${PDV}`) return send(pdv());
      if (p === `/clickup/task/${KIT}`) return send(kit());
      if (p === '/fin/oauth/token') { res.setHeader('content-type', 'application/json'); return res.end('"token"'); }
      if (p.startsWith('/fin/pedidoVenta/')) return send({ Items: [] });
      if (p.startsWith('/fin/')) return send([]);
      return send({ err: 'no' }, 404);
    });
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server?.close());

const sync = () => api('POST', '/integrations/clickup/sync', { full: true });
const elPdv = async () => (await api('GET', '/produccion')).data.pdvs.find((x) => x.npdv === NPDV);

test('kits: la pieza se crea dentro del artículo del kit y queda atada a ese kit aunque el PDV tenga otro producto', async () => {
  const cfg = (await api('GET', '/produccion/config')).data;
  if (!cfg.unidades.includes('FORMAS SHOP')) await api('PUT', '/produccion/config', { ...cfg, unidades: [...cfg.unidades, 'FORMAS SHOP'] });
  await sync();
  let p = await elPdv();
  assert.ok(p, 'el PDV está en Producción');
  assert.equal(p.articulos.length, 2);
  assert.ok(p.articulos.every((a) => !a.kit), 'con dos productos con código, nada es pieza de un kit');

  const r = await api('POST', `/produccion/${KIT}/piezas`, { nombre: '  Bolígrafos  ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(creadas[0].parent, KIT, 'se crea dentro del artículo del kit');
  assert.equal(creadas[0].name, 'Bolígrafos');
  assert.equal(creadas[0].status, 'pedido al proveedor', 'con el estado del kit');
  assert.deepEqual(creadas[0].assignees, [CECI.id], 'con la gente del kit');
  assert.ok(creadas[0].custom_fields.some((c) => c.id === F.npdv && c.value === `PDV - ${NPDV}`), 'con el N° PDV');
  assert.ok(creadas[0].custom_fields.some((c) => c.id === F.cantidad && c.value === 29), 'con la cantidad del kit');
  p = r.data.pdv;
  const nombres = p.articulos.map((a) => a.nombre);
  assert.deepEqual(nombres, [`Cuadernos ${RUN}`, 'Bolígrafos', `Taza ${RUN}`], 'la pieza va debajo del kit');
  const pieza = p.articulos.find((a) => a.nombre === 'Bolígrafos');
  assert.equal(pieza.kit?.task_id, KIT);

  // Otra lectura completa: la lista trae la pieza colgando del kit (sin el PDV arriba) y el PDV no la trae entre sus
  // subtareas. Sigue en su PDV y atada al kit, no se borra.
  await sync();
  p = await elPdv();
  assert.deepEqual(p.articulos.map((a) => a.nombre), [`Cuadernos ${RUN}`, 'Bolígrafos', `Taza ${RUN}`]);
  assert.equal(p.articulos.find((a) => a.nombre === 'Bolígrafos').kit?.task_id, KIT);
  assert.ok(!(await api('GET', '/produccion')).data.pdvs.some((x) => x.task_id === KIT), 'el kit no pasa a ser un PDV');

  // Una pieza sin código creada directo en el PDV, con dos productos con código: no se sabe de cuál es.
  sueltaPuesta = true;
  await sync();
  p = await elPdv();
  assert.equal(p.articulos.find((a) => a.nombre === `Bolsa ${RUN}`)?.kit ?? null, null);

  // En una pieza no se agrega otra; en el PDV tampoco.
  assert.equal((await api('POST', `/produccion/${pieza.task_id}/piezas`, { nombre: 'x' })).status, 400);
  assert.equal((await api('POST', `/produccion/${PDV}/piezas`, { nombre: 'x' })).status, 400);
  assert.equal((await api('POST', `/produccion/${KIT}/piezas`, { nombre: ' ' })).status, 400);
});
