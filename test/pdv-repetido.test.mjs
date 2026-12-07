// Un PDV que se volvió a crear en ClickUp (podarPdvsReemplazados en produccion.ts, aviso de Rodrigo del 03/12/2026, PDV
// 31923): la tarea vieja se borró y se cargó otra con el mismo número. En Producción tiene que quedar una sola. Si las dos
// siguen en ClickUp, quedan las dos (eso se arregla allá). Contra un ClickUp simulado (puerto 8797), como test/kits.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(80000 + Math.floor(Math.random() * 9000));
const VIEJO = `rv${RUN}`;
const NUEVO = `rn${RUN}`;
const F = { cantidad: 'eb9f3a13-3f31-4a2f-b924-3cfaec8d376f', unidad: '8dcf7531-1dad-45f5-aff3-bb9e45895c98', npdv: 'c0ead31a-5a3e-4a89-b666-f2d282a6f921' };
const CECI = { id: 9102, username: `Ceci ${RUN}`, email: `ceci.r.${RUN}@formas.ar` };
const unidad = { id: F.unidad, name: 'UNIDAD DE NEGOCIO', type: 'drop_down', value: 'u-shop', type_config: { options: [{ id: 'u-shop', name: 'FORMAS SHOP', orderindex: 0 }] } };

async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}

const art = (pdv, estado) => ({
  id: `${pdv}-a`, name: `Set de herramientas ${RUN}`, parent: pdv, url: `https://app.clickup.com/t/${pdv}-a`, date_updated: String(Date.now()), orderindex: '1',
  status: { status: estado }, assignees: [CECI], tags: [], text_content: `Producto: Set ${RUN}\nCantidad: 4\nCódigo: CDO_${RUN}`,
  custom_fields: [unidad, { id: F.cantidad, name: 'CANTIDAD ', type: 'number', value: '4' }],
});
const pdv = (id, estado) => ({
  id, name: `PDV - ${NPDV}`, parent: null, url: `https://app.clickup.com/t/${id}`, date_updated: String(Date.now()), status: { status: 'pdv' }, assignees: [CECI], tags: [],
  text_content: `Pedido: PEDVTASTP - ${NPDV}\nCliente: Repetido ${RUN} S.A.\nVendedor: Rodrigo Mateus`,
  custom_fields: [{ id: F.npdv, name: 'N° PDV', type: 'short_text', value: `PDV - ${NPDV}` }, unidad],
  subtasks: [art(id, estado)],
});
// Qué hay en ClickUp: al principio solo el viejo.
const cu = { viejo: true, nuevo: false, solo: false };
// Un PDV que se borra en ClickUp sin que se cargue otro (auditoría del 07/12/2026: 2441, 31675).
const SOLO = `rs${RUN}`;
const tareas = () => [...(cu.viejo ? [pdv(VIEJO, 'en el impresor')] : []), ...(cu.nuevo ? [pdv(NUEVO, 'ingreso de pedido')] : []),
  ...(cu.solo ? [{ ...pdv(SOLO, 'pedido al proveedor'), name: `PDV - ${Number(NPDV) + 1}`, custom_fields: [{ id: F.npdv, name: 'N° PDV', type: 'short_text', value: `PDV - ${Number(NPDV) + 1}` }, unidad],
    text_content: `Pedido: PEDVTASTP - ${Number(NPDV) + 1}\nCliente: Borrado ${RUN} S.A.\nVendedor: Rodrigo Mateus` }] : [])];

let server;
before(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    req.resume();
    req.on('end', () => {
      if (p === '/clickup/list/901326159292/task') return send({ tasks: tareas().flatMap((t) => [t, ...t.subtasks]), last_page: true });
      // Los mismos estados que test/produccion.test.mjs (el CRM los guarda por un día).
      if (p === '/clickup/list/901326159292') return send({ statuses: [{ status: 'ingreso de pedido', color: 'var(--cu-status-red)', type: 'open' }, { status: 'pdv', color: '#a18072', type: 'unstarted' }, { status: 'en revision', color: '#0f9d9f', type: 'custom' },
        { status: 'en el impresor', color: '#ffc53d', type: 'custom' }, { status: 'listo para entergar', color: '#008844', type: 'custom' },
        { status: 'anulado', color: '#8d8d8d', type: 'done' }, { status: 'entregados', color: '#008844', type: 'closed' }] });
      if (p === '/clickup/team') return send({ teams: [{ id: 1, members: [{ user: CECI }] }] });
      const t = tareas().flatMap((x) => [x, ...x.subtasks]).find((x) => p === `/clickup/task/${x.id}`);
      if (t) return send(t);
      if (p === '/fin/oauth/token') { res.setHeader('content-type', 'application/json'); return res.end('"token"'); }
      if (p.startsWith('/fin/pedidoVenta/')) return send({ Items: [] });
      if (p.startsWith('/fin/')) return send([]);
      return send({ err: 'Task not found, deleted', ECODE: 'ITEM_013' }, 404);
    });
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server?.close());

const sync = () => api('POST', '/integrations/clickup/sync', { full: true });
const losPdv = async () => (await api('GET', '/produccion')).data.pdvs.filter((x) => x.npdv === NPDV);

test('PDV repetido: si se borró el PDV en ClickUp y se cargó otro con el mismo número, en Producción queda el nuevo', async () => {
  const cfg = (await api('GET', '/produccion/config')).data;
  if (!cfg.unidades.includes('FORMAS SHOP')) await api('PUT', '/produccion/config', { ...cfg, unidades: [...cfg.unidades, 'FORMAS SHOP'] });
  await sync();
  let ps = await losPdv();
  assert.deepEqual(ps.map((p) => p.task_id), [VIEJO], 'el PDV viejo está en Producción');

  // Las dos tareas en ClickUp (cargado dos veces): se ven las dos, no se borra nada.
  cu.nuevo = true;
  await sync();
  ps = await losPdv();
  assert.deepEqual(ps.map((p) => p.task_id).sort(), [NUEVO, VIEJO].sort(), 'con los dos en ClickUp, quedan los dos');
  assert.equal(ps[0].record_id, ps[1].record_id, 'del mismo pedido');

  // Borran el viejo en ClickUp: en la próxima lectura del nuevo, el viejo deja de verse, con su artículo.
  cu.viejo = false;
  await sync();
  ps = await losPdv();
  assert.deepEqual(ps.map((p) => p.task_id), [NUEVO], 'queda solo el nuevo');
  assert.deepEqual(ps[0].articulos.map((a) => a.task_id), [`${NUEVO}-a`]);
  assert.equal(ps[0].articulos[0].estado, 'ingreso de pedido');
  const pedido = (await api('GET', `/records/order/${ps[0].record_id}`)).data.record;
  assert.equal(pedido.props.url_clickup, `https://app.clickup.com/t/${NUEVO}`);
});

test('PDV borrado en ClickUp sin otro que lo reemplace: sale de Producción con sus artículos en la próxima lectura completa', async () => {
  cu.solo = true;
  await sync();
  const esta = async () => (await api('GET', '/produccion')).data.pdvs.filter((x) => x.task_id === SOLO);
  assert.equal((await esta()).length, 1, 'el PDV está en Producción');
  cu.solo = false;
  await sync();
  assert.equal((await esta()).length, 0, 'ya no está');
  const sueltos = (await api('GET', '/produccion')).data.pdvs.flatMap((x) => x.articulos).filter((a) => a.task_id === `${SOLO}-a`);
  assert.equal(sueltos.length, 0, 'ni su artículo');
});
