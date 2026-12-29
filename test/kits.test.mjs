// Kits desglosados en Producción (produccion.ts, kitsDesglosados y agregarPieza): un kit que se compra entero y Producción
// separa en sus piezas. Contra un ClickUp simulado (puerto 8797), como test/produccion.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { olvidarEstadosClickup } from './enLaBase.mjs';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(1330000 + Math.floor(Math.random() * 9000));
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
const escritos = [];     // los cambios de estado que recibió ClickUp: { task, status }
let kitEstado = 'pedido al proveedor';
const kit = () => ({ ...art(KIT, `Cuadernos ${RUN}`, `SET_${RUN}`), status: { status: kitEstado }, subtasks: piezas });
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
  olvidarEstadosClickup();
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    let body = '';
    req.on('data', (ch) => { body += ch; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      const tarea = p.match(/^\/clickup\/task\/([^/]+)$/)?.[1];
      if (tarea && req.method === 'PUT') {
        if (json?.status) {
          escritos.push({ task: tarea, status: json.status });
          if (tarea === KIT) kitEstado = json.status;
          const pz = piezas.find((x) => x.id === tarea);
          if (pz) { pz.status = { status: json.status }; pz.date_updated = String(Date.now()); }
        }
        return send({});
      }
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
after(() => { server?.close(); olvidarEstadosClickup(); });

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

  const r = await api('POST', `/produccion/${KIT}/piezas`, { nombres: ['  Bolígrafos  ', 'Lapiceras'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(creadas[0].parent, KIT, 'se crea dentro del artículo del kit');
  assert.equal(creadas[0].name, 'Bolígrafos');
  assert.equal(creadas[0].status, 'pedido al proveedor', 'con el estado del kit');
  assert.deepEqual(creadas[0].assignees, [CECI.id], 'con la gente del kit');
  assert.ok(creadas[0].custom_fields.some((c) => c.id === F.npdv && c.value === `PDV - ${NPDV}`), 'con el N° PDV');
  assert.ok(creadas[0].custom_fields.some((c) => c.id === F.cantidad && c.value === 29), 'con la cantidad del kit');
  p = r.data.pdv;
  const nombres = p.articulos.map((a) => a.nombre);
  assert.deepEqual(nombres, [`Cuadernos ${RUN}`, 'Bolígrafos', 'Lapiceras', `Taza ${RUN}`], 'las piezas van debajo del kit');
  const pieza = p.articulos.find((a) => a.nombre === 'Bolígrafos');
  assert.equal(pieza.kit?.task_id, KIT);

  // Otra lectura completa: la lista trae la pieza colgando del kit (sin el PDV arriba) y el PDV no la trae entre sus
  // subtareas. Sigue en su PDV y atada al kit, no se borra.
  await sync();
  p = await elPdv();
  assert.deepEqual(p.articulos.map((a) => a.nombre), [`Cuadernos ${RUN}`, 'Bolígrafos', 'Lapiceras', `Taza ${RUN}`]);
  assert.equal(p.articulos.find((a) => a.nombre === 'Bolígrafos').kit?.task_id, KIT);
  assert.ok(!(await api('GET', '/produccion')).data.pdvs.some((x) => x.task_id === KIT), 'el kit no pasa a ser un PDV');

  // Una pieza sin código creada directo en el PDV, con dos productos con código: no se sabe de cuál es.
  sueltaPuesta = true;
  await sync();
  p = await elPdv();
  assert.equal(p.articulos.find((a) => a.nombre === `Bolsa ${RUN}`)?.kit ?? null, null);

  // El estado del kit sale de sus piezas: con una, el mismo; se escribe también en ClickUp.
  const otro = p;
  assert.equal(otro.total, 3 + 1, 'cuentan las dos piezas, la taza y la bolsa; el kit no');
  const ids = otro.articulos.filter((a) => a.kit?.task_id === KIT && !a.piezas).map((a) => a.task_id);
  assert.equal(ids.length, 2);
  let r2 = await api('PATCH', `/produccion/${ids[0]}`, { campo: 'estado', valor: 'en el impresor' });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  // Las dos piezas cambian: el kit queda como la más atrasada.
  r2 = await api('PATCH', `/produccion/${ids[1]}`, { campo: 'estado', valor: 'en revision' });
  let k = r2.data.pdv.articulos.find((a) => a.task_id === KIT);
  assert.equal(k.piezas, 2);
  // El orden es el de la lista de ClickUp que tenga guardada el CRM (cada prueba simula la suya).
  const orden = (await api('GET', '/produccion')).data.estados.map((e) => e.status);
  const atrasada = orden.indexOf('en revision') < orden.indexOf('en el impresor') ? 'en revision' : 'en el impresor';
  assert.equal(k.estado, atrasada, 'la más atrasada de las dos');
  assert.equal(kitEstado, atrasada, 'y así queda en ClickUp');
  r2 = await api('PATCH', `/produccion/${ids[1]}`, { campo: 'estado', valor: 'entregados' });
  k = r2.data.pdv.articulos.find((a) => a.task_id === KIT);
  assert.equal(k.estado, orden.includes('parcial entregado') ? 'parcial entregado' : 'en el impresor', 'una entregada y otra no: «parcial entregado» (si la lista lo tiene) o la que falta');
  // Cambiado en el kit, va a la pieza que falta; la entregada no se toca.
  const aMano = await api('PATCH', `/produccion/${KIT}`, { campo: 'estado', valor: 'en revision' });
  assert.equal(aMano.status, 200, JSON.stringify(aMano.data));
  const est = (id) => aMano.data.pdv.articulos.find((a) => a.task_id === id).estado;
  assert.equal(est(ids[0]), 'en revision');
  assert.equal(piezas.find((x) => x.id === ids[1]).status.status, 'entregados');
  const parcial = est(KIT);
  assert.equal(parcial, orden.includes('parcial entregado') ? 'parcial entregado' : 'en revision');
  // Una sincronización no lo pisa con lo que tenía en ClickUp.
  kitEstado = 'pdv';
  await sync();
  p = await elPdv();
  assert.equal(p.articulos.find((a) => a.task_id === KIT).estado, parcial);
  assert.equal(kitEstado, parcial, 'y ClickUp vuelve a quedar como sale de las piezas');

  // En una pieza no se agrega otra; en el PDV tampoco.
  assert.equal((await api('POST', `/produccion/${pieza.task_id}/piezas`, { nombre: 'x' })).status, 400);
  assert.equal((await api('POST', `/produccion/${PDV}/piezas`, { nombre: 'x' })).status, 400);
  assert.equal((await api('POST', `/produccion/${KIT}/piezas`, { nombre: ' ' })).status, 400);
});
