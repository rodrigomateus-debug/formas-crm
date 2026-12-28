// Producción en el CRM (produccion.ts): la vista de los PDV con sus artículos, contra un ClickUp simulado (puerto 8797).
// Necesita en .dev.vars las variables de .dev.vars.example (CLICKUP_* apuntando a localhost:8797).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { olvidarEstadosClickup } from './enLaBase.mjs';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const PDV = String(1320000 + Math.floor(Math.random() * 9000));
const PDV_C = String(Number(PDV) + 1);   // de Corporate: se ve, pero se sigue trabajando en ClickUp
const PDV_Z = String(Number(PDV) + 2);
const PDV_R = String(Number(PDV) + 3);
const PDV_T = String(Number(PDV) + 4);   // de Formas Shop, con una prenda en varios talles (talles.ts)   // de Formas Shop: sus renglones de Finnegans se atan a los artículos por el nombre   // de Formas Shop, con artículos sin proveedor: sale del SKU
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}

// ---------- ClickUp simulado ----------
const F = {
  entrega: '10e3d8d0-bbd5-47af-946b-504ef9804428', ingresoProv: '98df51eb-1142-4ff5-b80c-9fd239ea3aac', retiroProv: '7fd568b7-9cfd-45fc-9f05-22864a0b9e9a',
  egresoImp: 'c278fabb-b558-4a28-a6f6-f6b26a8e29eb', retiroImp: '3146d848-4952-4ac8-aac4-971e1361609b', proveedor: 'fd7010e7-cece-4d06-850a-ce5e948c1f83',
  impresor: '555918b9-e727-4f89-aa67-b97a94dd6136', cantidad: 'eb9f3a13-3f31-4a2f-b924-3cfaec8d376f', unidad: '8dcf7531-1dad-45f5-aff3-bb9e45895c98',
};
// Opciones con repetidas (como en la lista real): STOCK SUR / STOCKSUR, FYR SA / FYRSA, y STOCK que no es una empresa.
const OP_PROV = [{ id: `prov-stocksur-${RUN}`, name: `STOCK SUR ${RUN}`, orderindex: 0 }, { id: `prov-stock-${RUN}`, name: 'STOCK', orderindex: 1 }, { id: `prov-zecat-${RUN}`, name: `ZECAT ${RUN}`, orderindex: 2 }];
const OP_IMP = [{ id: `imp-fyr-${RUN}`, name: `FYR ${RUN} SA`, orderindex: 0 }, { id: `imp-fyrsa-${RUN}`, name: `FYR ${RUN} S.A.`, orderindex: 1 }, { id: `imp-stocksur-${RUN}`, name: `STOCKSUR ${RUN}`, orderindex: 2 }];
const OP_UNIDAD = [{ id: 'u-shop', name: 'FORMAS SHOP', orderindex: 0 }, { id: 'u-corp', name: 'CORPORATE ', orderindex: 1 }];
const dd = (id, name, value, options) => ({ id, name, type: 'drop_down', value, type_config: { options } });
const fecha = (id, name, dia) => ({ id, name, type: 'date', value: dia ? String(Date.parse(`${dia}T15:00:00Z`)) : null });
const FOTO_NEC = `https://example.com/necessaire-${RUN}.jpg`;
const CECI = { id: 9001, username: `Ceci ${RUN}`, email: `ceci.${RUN}@formas.ar`, initials: 'CE', color: '#7b68ee', profilePicture: null };
const SOLE = { id: 9002, username: `Sole ${RUN}`, email: `sole.${RUN}@formas.ar`, initials: 'SO', color: '#e5484d', profilePicture: 'https://example.com/sole.png' };

const estado = { arts: {}, pdv: {} };   // lo que el CRM cambió en ClickUp
const escrito = [];                      // cada escritura que recibió ClickUp
function articulo(pdvId, i, unidad, base) {
  const id = `${pdvId}-a${i}`;
  const e = estado.arts[id] ?? {};
  return {
    id, name: `${base.nombre} - Proveedor`, parent: pdvId, url: `https://app.clickup.com/t/${id}`, date_updated: String(e.updated ?? base.updated), orderindex: String(i),
    status: { status: e.status ?? base.status }, assignees: e.assignees ?? base.assignees ?? [], tags: [],
    text_content: `Producto: ${base.nombre}\nCantidad: ${base.cantidad}\nCódigo: ${base.codigo}`,
    custom_fields: [
      dd(F.unidad, 'UNIDAD DE NEGOCIO', unidad === 'CORPORATE' ? 'u-corp' : 'u-shop', OP_UNIDAD),
      { id: F.cantidad, name: 'CANTIDAD ', type: 'number', value: String(base.cantidad) },
      dd(F.proveedor, 'PROVEEDOR', e.proveedor !== undefined ? e.proveedor : base.proveedor ?? null, OP_PROV),
      dd(F.impresor, 'IMPRESOR', base.impresor ?? null, OP_IMP),
      fecha(F.entrega, 'ENTREGAS (FECHA REAL)', 'miercoles' in base ? base.miercoles : '2026-11-18'),
      fecha(F.ingresoProv, 'INGRESO (PROVEEDOR)', base.ingresoProv ?? null),
      fecha(F.retiroProv, 'RETIROS (PROVEEDOR)', null),
      fecha(F.egresoImp, 'EGRESO (IMPRESOR)', e.egresoImp !== undefined ? e.egresoImp : null),
      fecha(F.retiroImp, 'RETIRO (IMPRESOR)', null),
    ],
  };
}
const ARTS = {
  shop: [
    { nombre: `Necessaire ${RUN}`, codigo: `NEC_${RUN}`, cantidad: 600, status: 'en revision', proveedor: OP_PROV[0].id, impresor: OP_IMP[0].id, assignees: [CECI], ingresoProv: '2026-11-10', updated: 0 },
    { nombre: `Pelota ${RUN}`, codigo: 'PEL_1', cantidad: 600, status: 'listo para entergar', proveedor: OP_PROV[1].id, impresor: OP_IMP[1].id, assignees: [SOLE], updated: 0 },
    { nombre: `Set pinturas ${RUN}`, codigo: 'SET_1', cantidad: 250, status: 'listo para entergar', proveedor: OP_PROV[0].id, assignees: [], updated: 0 },
    { nombre: `Taza anulada ${RUN}`, codigo: 'TAZ_1', cantidad: 10, status: 'anulado', updated: 0 },
  ],
  corp: [{ nombre: `Mochila ${RUN}`, codigo: 'MOC_1', cantidad: 100, status: 'en revision', impresor: OP_IMP[2].id, assignees: [CECI], updated: 0 },
    { nombre: `Remera ${RUN}`, codigo: `ZEC-R${RUN}`, cantidad: 5, status: 'pdv', updated: 0 }],
  // El proveedor por el SKU: ZEC es Zecat (hay opción); MYA es Maya (no hay opción); el que ya tiene proveedor, el
  // anulado y el que no empieza con un prefijo de importador no se tocan.
  sku: [
    { nombre: `Mochila Zecat ${RUN}`, codigo: `ZEC-${RUN}`, cantidad: 50, status: 'pdv', updated: 0 },
    { nombre: `Botella Maya ${RUN}`, codigo: `MYA\\_${RUN}`, cantidad: 20, status: 'pdv', updated: 0 },
    { nombre: `Gorro ${RUN}`, codigo: `ZEC-G${RUN}`, cantidad: 30, status: 'pdv', proveedor: OP_PROV[1].id, updated: 0 },
    { nombre: `Lapicera ${RUN}`, codigo: `ZEC-L${RUN}`, cantidad: 10, status: 'anulado', updated: 0 },
    { nombre: `Taza ${RUN}`, codigo: `TAZ_Z${RUN}`, cantidad: 10, status: 'pdv', updated: 0 },
  ],
};
function pdvTask(id, npdv, unidad, arts) {
  const updated = Date.now();
  const subtasks = arts.map((a, i) => articulo(id, i, unidad, { ...a, updated: a.updated || updated }));
  return {
    id, name: `PDV - ${npdv}`, parent: null, url: `https://app.clickup.com/t/${id}`, date_updated: String(estado.pdv[id]?.updated ?? updated), status: { status: 'pdv' },
    assignees: estado.pdv[id]?.assignees ?? [CECI], tags: [{ name: 'urgente' }],
    text_content: `Pedido: PEDVTASTP - ${npdv}\nCliente: Gador ${RUN} S.A.\nVendedor: Rodrigo Mateus\nEs evento: No\nFecha entrega: 25-11-2026`,
    custom_fields: [{ id: 'c0ead31a-5a3e-4a89-b666-f2d282a6f921', name: 'N° PDV', type: 'short_text', value: `PDV - ${npdv}` },
      { id: '55db0f4f-7ab0-4b56-8bde-417e31f44c88', name: 'CLIENTE', type: 'short_text', value: `Gador ${RUN} S.A.` },
      { name: '🧑‍💻 VENDEDOR', type: 'short_text', value: 'Rodrigo Mateus' },
      dd(F.unidad, 'UNIDAD DE NEGOCIO', unidad === 'CORPORATE' ? 'u-corp' : 'u-shop', OP_UNIDAD), fecha(F.entrega, 'ENTREGAS (FECHA REAL)', '2026-11-18')],
    subtasks,
  };
}
// El PDV de los renglones (aviso de Rodrigo del 17/11/2026, PDV 31544): sus artículos llegan sin la descripción (sin el
// «Código:») y el pedido de Finnegans trae los renglones sin descripción; tienen la misma cantidad.
const ARTS_R = [{ nombre: `Gorro Sidney ${RUN} - Naranja`, codigo: `GOR_R${RUN}`, cantidad: 50, status: 'en el impresor', updated: 0 },
  { nombre: `Mochila Lisa ${RUN} - Azul Francia`, codigo: `MOC_R${RUN}`, cantidad: 50, status: 'en el impresor', updated: 0 }];
const sinDescripcion = (t) => ({ ...t, subtasks: t.subtasks.map(({ text_content: _t, ...s }) => s) });
// Productos con talle (pedido de Rodrigo del 20/11/2026, PDV 31725): la Campera Stone negra en 5 talles (cargados
// desordenados, como vienen), la misma en azul en 2 talles (otro color: otro producto) y el Gorro Trucker amarillo (su
// SKU tiene D01, que en Zecat es el talle S y también el amarillo: sin talle en el nombre, no es un talle).
const STONE = (talle, d, q, color = 'Negro', cc = 'D62') => ({ nombre: `Campera Stone ${talle} - ${color} - Algodon 100%`, codigo: `ZEC_99030777273${d}${cc}D54`, cantidad: q,
  status: 'en revision', updated: 0 });
const ARTS_T = [STONE('Large', 'D03', 12), STONE('X Small', 'D00', 3), STONE('Small', 'D01', 4), STONE('Medium', 'D02', 8), STONE('X Large', 'D04', 3),
  STONE('Small', 'D01', 2, 'Azul', 'D09'), STONE('Medium', 'D02', 2, 'Azul', 'D09'),
  { nombre: 'Gorro Trucker Fluo Amarillo - Amarillo - .', codigo: 'ZEC_99030777198D01D01D63', cantidad: 50, status: 'en revision', updated: 0 }];
const PDVS = () => [pdvTask(`pa${RUN}`, PDV, 'FORMAS SHOP', ARTS.shop), pdvTask(`pc${RUN}`, PDV_C, 'CORPORATE', ARTS.corp), pdvTask(`pz${RUN}`, PDV_Z, 'FORMAS SHOP', ARTS.sku),
  sinDescripcion(pdvTask(`pr${RUN}`, PDV_R, 'FORMAS SHOP', ARTS_R)), pdvTask(`pt${RUN}`, PDV_T, 'FORMAS SHOP', ARTS_T)];

let server;
let sinSubtareas = false;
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
      const tarea = p.match(/^\/clickup\/task\/([^/]+)/)?.[1];
      if (tarea && req.method !== 'GET') {
        escrito.push({ method: req.method, task: tarea, path: p, body: json });
        const e = (estado.arts[tarea] ??= {});
        e.updated = Date.now();
        if (json?.status) e.status = json.status;
        if (json?.assignees) {
          const actual = (tarea.startsWith('p') && !tarea.includes('-a') ? estado.pdv[tarea]?.assignees ?? [CECI] : e.assignees ?? []);
          const nuevos = [...actual.filter((a) => !json.assignees.rem.includes(a.id)), ...[CECI, SOLE].filter((a) => json.assignees.add.includes(a.id))];
          if (tarea.includes('-a')) e.assignees = nuevos; else estado.pdv[tarea] = { ...(estado.pdv[tarea] ?? {}), assignees: nuevos, updated: Date.now() };
        }
        if (p.endsWith(`/field/${F.proveedor}`)) e.proveedor = req.method === 'DELETE' ? null : json.value;
        if (p.endsWith(`/field/${F.egresoImp}`)) e.egresoImp = req.method === 'DELETE' ? null : new Date(json.value - 3 * 3600_000).toISOString().slice(0, 10);
        return send({});
      }
      // «ingreso de pedido» viene con un color con nombre de ClickUp, no en hex.
      if (p === '/clickup/list/901326159292') return send({ statuses: [{ status: 'ingreso de pedido', color: 'var(--cu-status-red)', type: 'open' }, { status: 'pdv', color: '#a18072', type: 'unstarted' }, { status: 'en revision', color: '#0f9d9f', type: 'custom' },
        { status: 'en el impresor', color: '#ffc53d', type: 'custom' }, { status: 'listo para entergar', color: '#008844', type: 'custom' },
        { status: 'anulado', color: '#8d8d8d', type: 'done' }, { status: 'entregados', color: '#008844', type: 'closed' }] });
      // La gente del espacio de ClickUp (para quien todavía no tiene nada asignado).
      if (p === '/clickup/team') return send({ teams: [{ id: 1, members: [{ user: CECI }, { user: SOLE }] }] });
      if (p === '/clickup/list/901326159292/task') {
        const since = Number(url.searchParams.get('date_updated_gt') ?? 0);
        const tasks = PDVS().flatMap((t) => [t, ...t.subtasks]).filter((t) => Number(t.date_updated) > since);
        return send({ tasks, last_page: true });
      }
      // Finnegans: el pedido sin renglones, así los productos salen de los artículos de ClickUp.
      if (p === '/fin/oauth/token') { res.setHeader('content-type', 'application/json'); return res.end('"token-de-prueba"'); }
      if (p === `/fin/pedidoVenta/PEDVTASTP - ${PDV_R.padStart(8, '0')}`) return send({ Cliente: 'C1', MonedaCodigo: 'PES', Items: [
        { ProductoCodigo: `MOC_R${RUN}`, Cantidad: 50, Precio: 100, Descuento1: 0, Descuento2: 0, Descripcion: '' },
        { ProductoCodigo: `GOR_R${RUN}`, Cantidad: 50, Precio: 100, Descuento1: 0, Descuento2: 0, Descripcion: '' },
      ] });
      // El de los talles: un renglón por talle, sin descripción; el nombre (con el talle) sale de la ficha del producto.
      if (p === `/fin/pedidoVenta/PEDVTASTP - ${PDV_T.padStart(8, '0')}`) return send({ Cliente: 'C1', MonedaCodigo: 'PES', Items: ARTS_T.map((a) => (
        { ProductoCodigo: a.codigo, Cantidad: a.cantidad, Precio: a.codigo.includes('77198') ? 1433.73 : 54244.62, Descuento1: 0, Descuento2: 0, Descripcion: '' })) });
      if (p.startsWith('/fin/pedidoVenta/')) return send({ Items: [] });
      const deTalles = ARTS_T.find((a) => p === `/fin/producto/${a.codigo}`);
      if (deTalles) return send({ Nombre: deTalles.nombre });
      if (p === `/fin/producto/GOR_R${RUN}`) return send({ Nombre: `Gorro Sidney ${RUN} - Naranja` });
      if (p === `/fin/producto/MOC_R${RUN}`) return send({ Nombre: `Mochila Lisa ${RUN} - Azul Francia` });
      // La ficha del Necessaire tiene foto: es la que se ve en el pedido y en Producción.
      if (p === `/fin/producto/NEC_${RUN}`) return send({ Nombre: 'Necessaire', ProductoImagen: FOTO_NEC });
      if (p.startsWith('/fin/producto/')) return send({ Nombre: 'Producto' });
      // Las órdenes de compra (ordenescompra.ts): el informe ANALISISORDENESCOMPRA, un renglón por producto y pedido. La OC
      // 4321 junta este pedido (el Necessaire) y otro (la Pelota), más una fila de IVA; la 4330 es de hoy y el informe todavía
      // no tiene su pedido: sale del detalle (el Set de pinturas). La 4340 está anulada.
      if (p === '/fin/reports/ANALISISORDENESCOMPRA') {
        if (url.searchParams.get('PARAMWEBREPORT_dimension') !== 'PEDVTA' || url.searchParams.get('PARAMWEBREPORT_Empresa') !== 'EMPRE01') return send({ error: 'parámetros' }, 400);
        const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
        const fila = (o) => ({ TRANSACCIONSUBTIPOID: 71, ESTADO: 'Activa', FECHA: '10-11-2026', PROVEEDOR: `STOCK SUR ${RUN}`, ...o });
        return send([
          fila({ TRANSACCIONID: 987654, IDENTIFICACIONEXTERNA: `OC - 00${PDV} - P01435 ${RUN}`, DOCNROINT: 'OC - 4321', CODIGOPROD: `NEC_${RUN}`, DIMENSIONVALOR: `PEDVTASTP - ${PDV}` }),
          fila({ TRANSACCIONID: 987654, IDENTIFICACIONEXTERNA: `OC - 00${PDV} - P01435 ${RUN}`, DOCNROINT: 'OC - 4321', CODIGOPROD: 'PEL_1', DIMENSIONVALOR: 'PEDVTASTP - 99999' }),
          fila({ TRANSACCIONID: 987654, IDENTIFICACIONEXTERNA: `OC - 00${PDV} - P01435 ${RUN}`, DOCNROINT: 'OC - 4321', CODIGOPROD: `MOC_R${RUN}`, DIMENSIONVALOR: `PEDVTASTP - ${PDV_R}` }),
          fila({ TRANSACCIONID: 987654, IDENTIFICACIONEXTERNA: `OC - 00${PDV} - P01435 ${RUN}`, DOCNROINT: 'OC - 4321', CODIGOPROD: null, DIMENSIONVALOR: 'Sin dimensión valor' }),
          fila({ TRANSACCIONID: 987660, IDENTIFICACIONEXTERNA: `OC - 4330 ${RUN}`, DOCNROINT: 'OC - 4330', FECHA: hoy, CODIGOPROD: 'SET_1', DIMENSIONVALOR: 'Sin dimensión valor' }),
          fila({ TRANSACCIONID: 987670, IDENTIFICACIONEXTERNA: `OC - 4340 ${RUN}`, DOCNROINT: 'OC - 4340', ESTADO: 'Anulada', CODIGOPROD: 'PEL_1', DIMENSIONVALOR: `PEDVTASTP - ${PDV}` }),
        ]);
      }
      if (p === `/fin/ordenCompra/OC - 4330 ${RUN}`) return send({ Items: [{ ProductoCodigo: 'SET_1', Cantidad: 250, DimensionDistribucion: [
        { dimensionCodigo: 'DIMCTC', distribucionItems: [{ codigo: 'IMP', porcentaje: 100 }] },
        { dimensionCodigo: 'PEDVTA', distribucionItems: [{ codigo: `PEDVTASTP - ${PDV.padStart(8, '0')}`, porcentaje: 100 }] },
      ] }] });
      const t = PDVS().find((x) => x.id === tarea);
      // Como si ClickUp no hubiera dado los artículos al leer el pedido (los pedidos leídos antes de atar por la ficha).
      if (t && sinSubtareas && t.id === `pr${RUN}`) return send({ ...t, subtasks: [] });
      if (t) return send(t);
      return send({ err: 'no' }, 404);
    });
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => { server?.close(); olvidarEstadosClickup(); });

const sync = () => api('POST', '/integrations/clickup/sync', { full: true });
const vista = async (q = '') => (await api('GET', `/produccion${q}`)).data;
const pdvDe = (v, npdv) => v.pdvs.find((x) => x.npdv === npdv);

test('producción: los PDV con sus artículos, el estado general sale de los artículos y los proveedores son empresas', async (t) => {
  asUser = null;
  const st = (await api('GET', '/integrations/pedidos')).data;
  if (!st.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba (ver .dev.vars.example)'); return; }
  // Ceci tiene usuario en el CRM (perfil Producción): en la vista sale con su usuario.
  await api('POST', '/users', { email: CECI.email, name: `Ceci ${RUN}`, profile: 'produccion' });
  await sync();
  await sync();   // la segunda vuelta ata las opciones de proveedor e impresor a sus empresas
  const v = await vista();
  assert.deepEqual(v.unidades, ['FORMAS SHOP', 'CORPORATE', 'NO ESTRÉS'], 'arranca con Formas Shop, Corporate y NoEstres');
  // Los colores de los estados, los de ClickUp (también los que tienen nombre).
  assert.equal(v.estados.find((e) => e.status === 'en revision')?.color, '#0f9d9f');
  assert.ok(!v.estados.some((e) => ['ingreso de pedido', 'pdv'].includes(e.status)), 'los guardados de «sin arrancar» no se muestran (estadoVentas.ts)');
  const pdv = pdvDe(v, PDV);
  assert.ok(pdv, 'está el PDV de Formas Shop');
  assert.ok(pdvDe(v, PDV_C), 'el de Corporate también se ve al entrar');
  assert.equal(pdv.editable, true);
  assert.equal(pdv.etapa, '1237498994', 'algo en revisión: en producción');
  assert.equal(pdv.etapa_auto, true);
  assert.deepEqual([pdv.listos, pdv.total], [2, 3], 'dos listos de tres (el anulado no cuenta)');
  assert.equal(pdv.articulos.length, 3, 'el anulado no se muestra');
  assert.ok(pdv.record_id, 'atado a su pedido del CRM');
  assert.equal(pdv.entrega_real, '2026-11-18');
  assert.deepEqual(pdv.etiquetas, ['urgente']);
  const nec = pdv.articulos.find((a) => a.nombre.startsWith('Necessaire'));
  assert.equal(nec.estado, 'en revision');
  assert.equal(nec.cantidad, 600);
  assert.equal(nec.proveedor, OP_PROV[0].id);
  assert.equal(nec.ingreso_proveedor, '2026-11-10');
  assert.deepEqual(nec.asignados, [CECI.id]);
  assert.deepEqual(new Set(pdv.asignados_todos), new Set([CECI.id, SOLE.id]), 'el PDV junta a quienes tienen sus artículos');
  // La gente: Ceci con su usuario del CRM; Sole, que no tiene, con su foto de ClickUp.
  const ceci = v.personas.find((x) => x.clickup_id === CECI.id);
  assert.ok(ceci.user_id, 'Ceci con su usuario');
  assert.equal(v.personas.find((x) => x.clickup_id === SOLE.id).foto, SOLE.profilePicture);
  // Proveedores e impresores: las repetidas en la misma empresa; STOCK sin empresa.
  const op = (campo, id) => v.opciones.find((o) => o.campo === campo && o.option_id === id);
  assert.ok(op('impresor', OP_IMP[0].id).company_id);
  assert.equal(op('impresor', OP_IMP[0].id).company_id, op('impresor', OP_IMP[1].id).company_id, 'FYR SA y FYR S.A. son la misma');
  assert.equal(op('proveedor', OP_PROV[0].id).company_id, op('impresor', OP_IMP[2].id).company_id, 'STOCK SUR y STOCKSUR son la misma');
  assert.equal(op('proveedor', OP_PROV[1].id).company_id, null, 'STOCK no es una empresa');
  const stockSur = (await api('GET', `/records/company/${op('proveedor', OP_PROV[0].id).company_id}`)).data.record;
  assert.deepEqual(stockSur.props.tipo_de_relacion.split(';').sort(), ['impresor', 'proveedor'], 'da artículos y también imprime');
  // En la ficha de la empresa, lo que tiene en producción.
  const deStock = (await api('GET', `/records/company/${stockSur.id}/produccion`)).data;
  assert.ok(deStock.articulos.some((a) => a.nombre.startsWith('Necessaire') && a.rol === 'proveedor'));
  // Corporate, si se pide.
  const corp = pdvDe(await vista('?unidades=CORPORATE'), PDV_C);
  assert.ok(corp);
  assert.equal(corp.editable, false, 'Corporate se sigue trabajando en ClickUp');
});

test('producción: editar desde el CRM escribe en ClickUp y cambia el pedido', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const pdv = pdvDe(await vista(), PDV);
  const nec = pdv.articulos.find((a) => a.nombre.startsWith('Necessaire'));
  // Una vendedora no edita producción.
  const vende = `vende.${RUN}@formas.ar`;
  await api('POST', '/users', { email: vende, name: `Vende ${RUN}` });
  asUser = vende;
  assert.equal((await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'estado', valor: 'listo para entergar' })).status, 403);
  // Ceci (perfil Producción) sí.
  asUser = CECI.email;
  escrito.length = 0;
  // El estado: a ClickUp y, como ya están todos listos, el pedido pasa a «Listo para entregar».
  let r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'estado', valor: 'listo para entergar' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(escrito[0], { method: 'PUT', task: nec.task_id, path: `/clickup/task/${nec.task_id}`, body: { status: 'listo para entergar' } });
  assert.equal(r.data.pdv.articulos.find((a) => a.task_id === nec.task_id).estado, 'listo para entergar');
  assert.equal(r.data.pdv.etapa, '1237498996');
  const pedido = (await api('GET', `/records/order/${pdv.record_id}`)).data.record;
  assert.equal(pedido.props.hs_pipeline_stage, '1237498996', 'el pedido ya está «Listo para entregar», sin esperar la sincronización');
  // En la conversación del pedido: el cambio del artículo, a nombre de Ceci, una sola vez (la sincronización no lo repite).
  await sync();
  const conv = (await api('GET', `/records/order/${pdv.record_id}/conversacion`)).data;
  const cambios = conv.items.filter((i) => i.kind === 'articulo' && i.articulo === nec.nombre && i.despues === 'listo para entergar');
  assert.equal(cambios.length, 1, JSON.stringify(conv.items.filter((i) => i.kind === 'articulo')));
  assert.equal(cambios[0].source, 'crm');
  // Un estado que no existe no va.
  assert.equal((await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'estado', valor: 'inventado' })).status, 400);
  // Fecha: al mediodía de Buenos Aires; vacía, se borra.
  escrito.length = 0;
  r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'egreso_impresor', valor: '2026-11-13' });
  assert.equal(r.status, 200);
  assert.equal(escrito[0].method, 'POST');
  assert.equal(escrito[0].path, `/clickup/task/${nec.task_id}/field/${F.egresoImp}`);
  assert.equal(escrito[0].body.value, Date.UTC(2026, 10, 13, 15));
  assert.equal(r.data.pdv.articulos.find((a) => a.task_id === nec.task_id).egreso_impresor, '2026-11-13');
  r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'egreso_impresor', valor: '' });
  assert.equal(escrito[1].method, 'DELETE');
  assert.equal(r.data.pdv.articulos.find((a) => a.task_id === nec.task_id).egreso_impresor, null);
  // Proveedor: la opción de ClickUp.
  escrito.length = 0;
  r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'proveedor', valor: OP_PROV[2].id });
  assert.equal(r.status, 200);
  assert.deepEqual(escrito[0].body, { value: OP_PROV[2].id });
  assert.equal((await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'proveedor', valor: 'no-existe' })).status, 400);
  // Asignados: solo se suma a quien tiene perfil Producción. Sole todavía no tiene usuario en el CRM: no va.
  r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'asignados', valor: [CECI.id, SOLE.id] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /perfil Producción/);
  // Con su usuario de Producción (y la sincronización que la ata a su persona de ClickUp), sí: se suma Sole y se saca Ceci.
  asUser = null;
  await api('POST', '/users', { email: SOLE.email, name: `Sole ${RUN}`, profile: 'produccion' });
  await sync();
  assert.ok((await vista()).personas.find((x) => x.clickup_id === SOLE.id).produccion, 'Sole, de Producción');
  asUser = CECI.email;
  escrito.length = 0;
  r = await api('PATCH', `/produccion/${nec.task_id}`, { campo: 'asignados', valor: [SOLE.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(escrito[0].body, { assignees: { add: [SOLE.id], rem: [CECI.id] } });
  assert.deepEqual(r.data.pdv.articulos.find((a) => a.task_id === nec.task_id).asignados, [SOLE.id]);
  // Lo que se cambió en el CRM no se pierde con la próxima sincronización (ClickUp ya lo tiene).
  asUser = null;
  await sync();
  const despues = pdvDe(await vista(), PDV).articulos.find((a) => a.task_id === nec.task_id);
  assert.deepEqual([despues.estado, despues.proveedor, despues.asignados], ['listo para entergar', OP_PROV[2].id, [SOLE.id]]);
  // Un cambio hecho en ClickUp llega con la sincronización y queda en la conversación del pedido.
  const pelota = pdvDe(await vista(), PDV).articulos.find((a) => a.nombre.startsWith(`Pelota ${RUN}`));
  estado.arts[pelota.task_id] = { ...(estado.arts[pelota.task_id] ?? {}), status: 'en el impresor', updated: Date.now() };
  await sync();
  const enConv = (await api('GET', `/records/order/${pdv.record_id}/conversacion`)).data.items.filter((i) => i.kind === 'articulo' && i.source === 'clickup');
  assert.deepEqual(enConv.map((i) => [i.antes, i.despues]), [['listo para entergar', 'en el impresor']], JSON.stringify(enConv));
  estado.arts[pelota.task_id] = { ...estado.arts[pelota.task_id], status: 'listo para entergar', updated: Date.now() + 1 };
  await sync();
  // Reasignar el PDV pasa también sus artículos abiertos (el anulado no) a las mismas personas.
  asUser = CECI.email;
  const antesPdv = pdvDe(await vista(), PDV);
  escrito.length = 0;
  r = await api('PATCH', `/produccion/${antesPdv.task_id}`, { campo: 'asignados', valor: [CECI.id, SOLE.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(new Set(r.data.pdv.asignados), new Set([CECI.id, SOLE.id]));
  for (const a of r.data.pdv.articulos) assert.deepEqual(new Set(a.asignados), new Set([CECI.id, SOLE.id]), a.nombre);
  const anulada = Object.keys(estado.arts).find((k) => k.startsWith(antesPdv.task_id) && estado.arts[k].status === 'anulado');
  assert.ok(!escrito.some((e) => e.task === anulada), 'el anulado no se toca');
  assert.deepEqual(new Set(escrito.map((e) => e.task)), new Set([antesPdv.task_id, ...antesPdv.articulos.map((a) => a.task_id)]), 'el PDV y sus artículos abiertos, en ClickUp');
  // Y después cada artículo se cambia aparte.
  const pelotaId = antesPdv.articulos.find((a) => a.nombre.startsWith(`Pelota ${RUN}`)).task_id;
  r = await api('PATCH', `/produccion/${pelotaId}`, { campo: 'asignados', valor: [SOLE.id] });
  assert.deepEqual(r.data.pdv.articulos.find((a) => a.task_id === pelotaId).asignados, [SOLE.id]);
  assert.deepEqual(new Set(r.data.pdv.asignados), new Set([CECI.id, SOLE.id]), 'el PDV queda como estaba');
  // Corporate no se edita desde el CRM… hasta que el administrador lo habilita. Reasignar sí, en todas las unidades.
  const corp = pdvDe(await vista('?unidades=CORPORATE'), PDV_C);
  r = await api('PATCH', `/produccion/${corp.task_id}`, { campo: 'asignados', valor: [SOLE.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.pdv.articulos.filter((a) => a.estado !== 'anulado').map((a) => a.asignados), r.data.pdv.articulos.filter((a) => a.estado !== 'anulado').map(() => [SOLE.id]));
  r = await api('PATCH', `/produccion/${corp.articulos[0].task_id}`, { campo: 'estado', valor: 'en el impresor' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /ClickUp/);
  assert.equal((await api('PUT', '/produccion/config', { unidades: ['FORMAS SHOP', 'CORPORATE'] })).status, 403, 'la configuración es del administrador');
  asUser = null;
  assert.deepEqual((await api('PUT', '/produccion/config', { unidades: ['FORMAS SHOP', 'CORPORATE', 'inventada'] })).data, { unidades: ['FORMAS SHOP', 'CORPORATE'], replica_clickup: true, hub_desde: null });
  asUser = CECI.email;
  assert.equal((await api('PATCH', `/produccion/${corp.articulos[0].task_id}`, { campo: 'estado', valor: 'en el impresor' })).status, 200);
  asUser = null;
  await api('PUT', '/produccion/config', { unidades: ['FORMAS SHOP'] });
});

test('producción: la vendedora ve quién lo tiene asignado, en la tarjeta y en cada producto', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const pdv = pdvDe(await vista(), PDV);
  const prods = (await api('GET', `/records/order/${pdv.record_id}/products?refresh=1`)).data;
  assert.ok(prods.produccion, 'el resumen de producción del pedido');
  assert.ok(prods.produccion.asignados.some((p) => p.nombre === `Ceci ${RUN}` && p.user_id), 'Ceci, con su usuario');
  assert.deepEqual([prods.produccion.listos, prods.produccion.total], [3, 3]);
  assert.ok(prods.items.some((i) => i.status === 'listo para entergar' && i.status_color === '#008844'), 'cada producto con el color de su estado');
  const conAsignado = prods.items.filter((i) => i.asignados?.length);
  assert.ok(conAsignado.length, 'cada producto con quien lo tiene');
  // En Producción, cada artículo con la foto de su producto en el pedido.
  const conFoto = pdvDe(await vista(), PDV).articulos;
  assert.equal(conFoto.find((a) => a.nombre.startsWith('Necessaire')).foto, FOTO_NEC, 'la misma foto que en el pedido');
  assert.equal(conFoto.find((a) => a.nombre.startsWith('Pelota')).foto, null, 'sin foto, sin foto');
  // La tarjeta del tablero de pedidos.
  const tablero = (await api('GET', `/board-prop/order?prop=hs_pipeline_stage&q=${PDV}`)).data;
  const card = tablero.columns.flatMap((c) => c.records).find((r) => r.id === pdv.record_id);
  assert.ok(card?.adjuntos?.produccion, 'la tarjeta trae producción');
  assert.ok(card.adjuntos.produccion.asignados.some((p) => p.nombre === `Ceci ${RUN}`));
});

// La lista de Pedidos con sus productos abajo (pedidosprod.ts, pedido de Rodrigo del 17/11/2026): como Producción pero
// simplificado, también para la vendedora (solo de sus pedidos).
test('pedidos: cada producto con su estado simplificado, quién lo tiene en Producción y la fecha real', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const pdv = pdvDe(await vista(), PDV);
  const r = await api('GET', `/pedidos/articulos?ids=${pdv.record_id}`);
  assert.equal(r.status, 200);
  const p = r.data.pedidos[pdv.record_id];
  assert.ok(p, 'el pedido con su producción');
  assert.equal(p.articulos.length, 3, 'sin el anulado');
  assert.deepEqual([p.listos, p.total], [pdv.listos, pdv.total], 'los mismos listos que en Producción');
  assert.equal(p.entrega_real, pdv.entrega_real, 'la fecha real del PDV');
  const ETAPAS = ['esperando_boceto', '1237498994', '1237498996', 'entregado_parcial', '1237498998', null];
  for (const a of p.articulos) assert.ok(ETAPAS.includes(a.etapa), `estado simplificado: ${a.etapa}`);
  const nec = p.articulos.find((a) => a.nombre.startsWith('Necessaire'));
  assert.equal(nec.foto, FOTO_NEC, 'con la foto del producto');
  assert.ok(nec.entrega_real, 'con la fecha real que propuso Producción');
  assert.ok(p.asignados.some((x) => x.nombre === `Ceci ${RUN}` && x.user_id), 'quién lo tiene, con su usuario');
  assert.equal(nec.nombre, 'Necessaire', 'con el nombre con que se vendió (el del pedido), no el de la subtarea de ClickUp');
  const pel = p.articulos.find((a) => a.asignados.some((x) => x.id === SOLE.id));
  assert.ok(pel, 'cada producto con quien lo tiene');
  assert.equal(pel.etapa, '1237498996', '«listo para entergar» es Listo para entregar');
  // Las OC de Finnegans (la tarea de cada hora lee el informe): el Necessaire con la 4321 (su renglón es de este pedido),
  // la Pelota sin OC (su renglón de la 4321 es de otro pedido y la 4340 está anulada), el Set de pinturas con la 4330 (de
  // hoy, por el detalle). Con link a Finnegans GO por la transacción. En el pedido, todas.
  const tok = (await api('POST', '/tokens', { name: `OC ${RUN}`, source: 'api' })).data.token;
  const hook = (ruta, method = 'GET') => fetch(`${BASE}/hooks/ordenes-compra/${ruta}`, { method, headers: { authorization: `Bearer ${tok}` } });
  assert.equal((await fetch(`${BASE}/hooks/ordenes-compra/sincronizar`, { method: 'POST' })).status, 401, 'sin token, no');
  const sync = await (await hook('sincronizar?dias=30', 'POST')).json();
  assert.deepEqual([sync.ocs, sync.anuladas, sync.detalles], [3, 1, 1], 'tres OC, una anulada, el detalle de la de hoy');
  assert.ok(sync.cruzadas >= 2, 'atadas a este pedido');
  const conOc = (await api('GET', `/pedidos/articulos?ids=${pdv.record_id}`)).data.pedidos[pdv.record_id];
  const necOc = conOc.articulos.find((a) => a.nombre.startsWith('Necessaire'));
  assert.deepEqual(necOc.oc?.map((o) => o.numero), ['OC 4321'], 'el Necessaire con su OC (por el número interno, no la identificación)');
  assert.match(necOc.oc[0].url, /go\.finneg\.com\/mas\/vista\?fafViewCode=DF_VIEWER&pk=987654&docId=71&/, 'con link a la OC');
  assert.equal(necOc.oc[0].proveedor, `STOCK SUR ${RUN}`);
  assert.deepEqual(conOc.ocs.map((o) => o.numero).sort(), ['OC 4321', 'OC 4330'], 'el pedido, con todas sus OC (no la anulada)');
  const enProduccion = pdvDe(await vista(), PDV);
  const ocDe = (n) => enProduccion.articulos.find((a) => a.nombre.startsWith(n))?.oc?.map((o) => o.numero) ?? [];
  assert.deepEqual([ocDe('Necessaire'), ocDe('Set pinturas'), ocDe('Pelota')], [['OC 4321'], ['OC 4330'], []], 'en Producción, cada artículo con la suya');
  // La corrida siguiente no vuelve a pedir el detalle de la OC de hoy (Finnegans cobra por consulta): usa lo guardado.
  const otra = await (await hook('sincronizar?dias=30', 'POST')).json();
  assert.deepEqual([otra.detalles, otra.consultas], [0, 2], 'el token y el informe, nada más');
  assert.deepEqual(pdvDe(await vista(), PDV).articulos.find((a) => a.nombre.startsWith('Set pinturas'))?.oc?.map((o) => o.numero), ['OC 4330'], 'la OC de hoy sigue');
  // Lo que imprime la tarea de cada hora (repo público): solo cantidades.
  const est = await (await hook('estado')).json();
  assert.ok(est.total >= 2 && est.pedidos >= 1 && est.ultima?.ocs === 3 && est.ultima?.consultas === 2, 'cuenta las OC y la última lectura');
  // La columna «Cobro y papeles»: factura, remito y bocetos de cada pedido, solo si se piden.
  assert.deepEqual(r.data.adjuntos, {}, 'sin pedirlos, no van');
  const conAdj = (await api('GET', `/pedidos/articulos?ids=${pdv.record_id}&adjuntos=1`)).data.adjuntos[pdv.record_id];
  assert.ok(conAdj && typeof conAdj.facturas === 'number' && typeof conAdj.remitos === 'number', 'factura y remito del pedido');

  // La vendedora: de sus pedidos sí (no va por /produccion), de los demás nada; y en la ficha, quién lo tiene.
  const vera = (await api('POST', '/users', { email: `vera.prod.${RUN}@formas.ar`, name: `Vera Prod ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const antes = (await api('GET', `/records/order/${pdv.record_id}`)).data.record.props.owner_id ?? null;
  asUser = vera.email;
  assert.deepEqual((await api('GET', `/pedidos/articulos?ids=${pdv.record_id}`)).data.pedidos, {}, 'un pedido que no es suyo, nada');
  asUser = null;
  await api('PATCH', `/records/order/${pdv.record_id}`, { props: { owner_id: vera.id } });
  try {
    asUser = vera.email;
    const suyo = await api('GET', `/pedidos/articulos?ids=${pdv.record_id}`);
    assert.equal(suyo.status, 200);
    assert.equal(suyo.data.pedidos[pdv.record_id]?.articulos.length, 3, 'su pedido, con sus productos');
    assert.ok((await api('GET', `/records/order/${pdv.record_id}`)).data.produccion?.asignados.length, 'en la ficha, quién lo tiene en Producción');
  } finally {
    asUser = null;
    await api('PATCH', `/records/order/${pdv.record_id}`, { props: { owner_id: antes } });
  }
});

// Aviso de Rodrigo del 17/11/2026 (PDV 31544): los productos del pedido no se ataban a sus artículos de ClickUp cuando el
// renglón de Finnegans viene sin descripción y la consulta liviana de ClickUp no trae el «Código:». Sin eso no salían la OC,
// el costo del logo ni el proveedor por el SKU. Ahora se atan por el nombre de la ficha del producto.
test('productos: los renglones de Finnegans sin descripción se atan a su artículo por el nombre de la ficha', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const pdv = pdvDe(await vista(), PDV_R);
  assert.ok(pdv?.record_id, 'el PDV con su pedido');
  const prods = (await api('GET', `/records/order/${pdv.record_id}/products?refresh=1`)).data;
  const tarea = (code) => prods.items.find((i) => i.code === code)?.clickup_task;
  assert.deepEqual([tarea(`GOR_R${RUN}`), tarea(`MOC_R${RUN}`)], [`pr${RUN}-a0`, `pr${RUN}-a1`], 'cada renglón con su artículo, por el nombre (no por el orden ni la cantidad)');
  assert.ok(prods.items.every((i) => i.status === 'en el impresor'), 'cada producto con su estado de producción');
});

// Aviso de Rodrigo del 17/11/2026 («siguen con problema»): los pedidos que se leyeron antes del arreglo quedaban sin atar
// hasta la relectura de las 6 horas. Ahora los renglones sin artículo se atan con lo que guardó Producción, sin consultar
// ClickUp. Y en «Productos» del pedido, cada producto con su OC (link a Finnegans) o «Sin OC».
test('productos: los renglones sin atar se atan con lo guardado de Producción, y cada producto con su OC', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const pdv = pdvDe(await vista(), PDV_R);
  sinSubtareas = true;
  try {
    const prods = (await api('GET', `/records/order/${pdv.record_id}/products?refresh=1`)).data;
    const de = (code) => prods.items.find((i) => i.code === code);
    assert.deepEqual([de(`GOR_R${RUN}`)?.clickup_task, de(`MOC_R${RUN}`)?.clickup_task], [`pr${RUN}-a0`, `pr${RUN}-a1`], 'atados aunque ClickUp no dio los artículos');
    assert.equal(de(`GOR_R${RUN}`).status, 'en el impresor', 'con su estado de producción');
    assert.deepEqual(de(`MOC_R${RUN}`).oc?.map((o) => o.numero), ['OC 4321'], 'la mochila con su OC');
    assert.match(de(`MOC_R${RUN}`).oc[0].url, /pk=987654&docId=71/, 'con link a Finnegans GO');
    assert.deepEqual(de(`GOR_R${RUN}`).oc, [], 'el gorro sin OC');
  } finally { sinSubtareas = false; }
});

test('producción: el proveedor que falta sale del SKU y se escribe en ClickUp', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  await sync();
  const z = pdvDe(await vista(), PDV_Z);
  assert.ok(z, 'está el PDV');
  const art = (n) => z.articulos.find((a) => a.nombre.startsWith(n));
  const moch = art('Mochila Zecat');
  assert.match(moch.proveedor ?? '', /^prov-zecat-/, 'ZEC: la opción de Zecat');
  assert.equal(estado.arts[moch.task_id]?.proveedor, moch.proveedor, 'escrito en ClickUp');
  assert.equal(moch.proveedor_sku, `ZEC-${RUN}`, 'se ve que salió del SKU');
  assert.equal(art('Botella Maya').proveedor, null, 'Maya no tiene opción en el desplegable: queda vacío');
  assert.equal(estado.arts[art('Botella Maya').task_id]?.proveedor, undefined);
  assert.equal(art('Gorro').proveedor, OP_PROV[1].id, 'lo que eligió una persona no se toca');
  assert.equal(art('Gorro').proveedor_sku, null);
  assert.equal(art('Taza').proveedor, null, 'sin prefijo de importador');
  assert.equal(estado.arts[`pz${RUN}-a3`]?.proveedor, undefined, 'el anulado no');
  const remera = pdvDe(await vista('?unidades=CORPORATE'), PDV_C).articulos.find((a) => a.nombre.startsWith('Remera'));
  assert.equal(remera.proveedor, null, 'Corporate se sigue trabajando en ClickUp');
  // Si en ClickUp lo vacían (o lo cambian), el CRM no lo vuelve a poner.
  estado.arts[moch.task_id] = { ...estado.arts[moch.task_id], proveedor: null, updated: Date.now() };
  await sync();
  const despues = pdvDe(await vista(), PDV_Z).articulos.find((a) => a.task_id === moch.task_id);
  assert.equal(despues.proveedor, null);
  assert.equal(estado.arts[moch.task_id].proveedor, null);
  assert.equal(despues.proveedor_sku, null);
});

test('producción: cada artículo con lo que se tomó para el logo en la cotización del STP', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const tok = (await api('POST', '/tokens', { name: `Costos logo ${RUN}`, source: 'api' })).data.token;
  const hook = async (body, auth = true) => {
    const res = await fetch(`${BASE}/hooks/productos/costos-logo`, { method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${tok}` } : {}) } });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  assert.equal((await hook({ filas: [] }, false)).status, 401, 'sin token no');
  assert.equal((await hook({ nada: 1 })).status, 400);
  // El Necessaire con logo y setup (del modo costos); la Pelota, dos veces el mismo SKU: va la de su cantidad (600).
  const r = await hook({ filas: [
    [`PEDVTASTP - ${PDV}`, `NEC_${RUN}`, 'Necessaire', 600, 350.5, 49.5, 'costos'],
    [`PEDVTASTP - ${PDV}`, 'PEL_1', 'Pelota chica', 100, 999, 0, 'pedido'],
    [`PEDVTASTP - ${PDV}`, 'PEL_1', 'Pelota', 600, 0, 0, 'pedido'],
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.recibidos, 3);
  const pdv = pdvDe(await vista(), PDV);
  const nec = pdv.articulos.find((a) => a.nombre.startsWith('Necessaire'));
  assert.deepEqual(nec.costo_logo, { logo: 350.5, setup: 49.5, cantidad: 600, fuente: 'costos' });
  const pelota = pdv.articulos.find((a) => a.nombre.startsWith('Pelota'));
  assert.deepEqual(pelota.costo_logo, { logo: 0, setup: 0, cantidad: 600, fuente: 'pedido' }, 'el de la misma cantidad');
  assert.equal(pdv.articulos.find((a) => a.nombre.startsWith('Set pinturas')).costo_logo, null, 'sin cotización, nada');
  // Un envío nuevo del pedido reemplaza el anterior.
  await hook({ filas: [[`PEDVTASTP - ${PDV}`, `NEC_${RUN}`, 'Necessaire', 600, 100, 0, 'pedido']] });
  const otra = pdvDe(await vista(), PDV);
  assert.deepEqual(otra.articulos.find((a) => a.nombre.startsWith('Necessaire')).costo_logo, { logo: 100, setup: 0, cantidad: 600, fuente: 'pedido' });
  assert.equal(otra.articulos.find((a) => a.nombre.startsWith('Pelota')).costo_logo, null);
});

// «Pendiente de anticipo» (pedido de Rodrigo del 19/11/2026): el PDV y los artículos sin arrancar de un pedido que está
// en «$ Pendiente de Anticipo» se ven con ese estado, que sale del pedido y no se elige.
test('producción: lo que no arrancó de un pedido en «$ Pendiente de Anticipo» se ve «pendiente de anticipo»', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  const ANTICIPO = '937ea84d-0a4f-4dcf-9028-3f9c2aafbf03';
  const antes = pdvDe(await vista(), PDV_Z);
  assert.ok(antes.articulos.every((a) => ['pedido confirmado', 'listo para producción'].includes(a.estado)), 'antes, el estado del pedido en ventas');
  // En la lista de estados van primero los de ventas.
  const orden = (await vista()).estados.map((e) => e.status);
  assert.deepEqual(orden.slice(0, 5), ['pedido confirmado', 'pendiente de anticipo', 'pendiente boceto digital', 'pendiente de boceto u oc', 'listo para producción']);
  assert.equal((await api('PATCH', `/records/order/${antes.record_id}`, { props: { hs_pipeline_stage: ANTICIPO } })).status, 200);
  const z = pdvDe(await vista(), PDV_Z);
  assert.equal(z.etapa, ANTICIPO);
  assert.equal(z.estado, 'pendiente de anticipo', 'el PDV');
  assert.ok(z.articulos.length && z.articulos.every((a) => a.estado === 'pendiente de anticipo'), 'y sus artículos');
  // Un pedido que ya arrancó no cambia aunque diga otra cosa.
  assert.equal(pdvDe(await vista(), PDV).articulos.some((a) => a.estado === 'pendiente de anticipo'), false);
  assert.equal((await api('PATCH', `/produccion/${z.articulos[0].task_id}`, { campo: 'estado', valor: 'pendiente de anticipo' })).status, 400, 'no se elige');
  // Pagó: la vendedora lo pasa a «Listo para producción» y se ve así.
  assert.equal((await api('PATCH', `/records/order/${antes.record_id}`, { props: { hs_pipeline_stage: '3725360f-519b-4b18-a593-494d60a29c9f' } })).status, 200);
  assert.ok(pdvDe(await vista(), PDV_Z).articulos.every((a) => a.estado === 'listo para producción'));
});

// Productos con talle (pedido de Rodrigo del 20/11/2026; talles.ts): una prenda en varios talles es un solo producto, con
// el desglose de talles en orden, un costo de logo y un estado. SOLO talles: otro color es otro producto, y lo que no tiene
// talle (el gorro) queda como está.
test('talles: la prenda en varios talles es un producto; otro color, otro producto', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  await sync();
  const p = pdvDe(await vista(), PDV_T);
  assert.ok(p, 'está el PDV');
  const negros = p.articulos.filter((a) => a.nombre.includes('Negro'));
  const azules = p.articulos.filter((a) => a.nombre.includes('Azul'));
  const gorro = p.articulos.find((a) => a.nombre.startsWith('Gorro'));
  assert.deepEqual(negros.map((a) => a.talle), ['XS', 'S', 'M', 'L', 'XL'], 'en el orden de los talles');
  assert.ok(negros.every((a) => a.grupo && a.grupo === negros[0].grupo), 'un solo producto');
  assert.deepEqual(azules.map((a) => a.talle), ['S', 'M']);
  assert.ok(azules[0].grupo && azules[0].grupo === azules[1].grupo);
  assert.notEqual(azules[0].grupo, negros[0].grupo, 'otro color: otro producto');
  assert.equal(gorro.grupo, null, 'el gorro no tiene talle (D01 ahí es el amarillo)');
  assert.equal(gorro.talle, null);
  // Los talles de cada producto, seguidos (donde iba el primero que se cargó).
  const pos = negros.map((a) => p.articulos.indexOf(a));
  assert.deepEqual(pos, [pos[0], pos[0] + 1, pos[0] + 2, pos[0] + 3, pos[0] + 4]);
  assert.equal(p.grupos[negros[0].grupo].nombre, 'Campera Stone - Negro - Algodon 100% - Proveedor', 'el nombre sin el talle');
  assert.equal(p.total, 3, 'tres productos: la campera negra, la azul y el gorro');

  // El costo del logo del producto entero: el STP repite el setup ($239.998) prorrateado en cada talle; va una sola vez.
  const tok = (await api('POST', '/tokens', { name: `Talles ${RUN}`, source: 'api' })).data.token;
  const r = await fetch(`${BASE}/hooks/productos/costos-logo`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ filas: ARTS_T.slice(0, 5).map((a) => [`PEDVTASTP - ${PDV_T}`, a.codigo, a.nombre, a.cantidad, 0, 239998 / a.cantidad, 'pedido']) }) });
  assert.equal(r.status, 200);
  const c = pdvDe(await vista(), PDV_T).grupos[negros[0].grupo].costo_logo;
  assert.equal(c.cantidad, 30);
  assert.equal(c.setup_una_vez, true);
  assert.equal(Math.round(c.setup), 8000, '$239.998 entre las 30 unidades');

  // Editar el producto entero: el cambio va a cada talle en ClickUp; la campera azul no se toca.
  escrito.length = 0;
  const e = await api('PATCH', '/produccion/grupo', { tareas: negros.map((a) => a.task_id), campo: 'estado', valor: 'en el impresor' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(e.data.error, null);
  assert.deepEqual(escrito.filter((x) => x.body?.status).map((x) => x.task).sort(), negros.map((a) => a.task_id).sort());
  const despues = e.data.pdv;
  assert.ok(despues.articulos.filter((a) => a.grupo === negros[0].grupo).every((a) => a.estado === 'en el impresor'));
  assert.ok(despues.articulos.filter((a) => a.grupo === azules[0].grupo).every((a) => a.estado === 'en revision'));
  // Solo artículos del mismo PDV.
  const otro = pdvDe(await vista(), PDV).articulos[0].task_id;
  assert.equal((await api('PATCH', '/produccion/grupo', { tareas: [negros[0].task_id, otro], campo: 'estado', valor: 'en revision' })).status, 400);

  // Los productos del pedido: los renglones de Finnegans, con el talle y el producto.
  const prods = (await api('GET', `/records/order/${p.record_id}/products?refresh=1`)).data;
  const conTalle = prods.items.filter((i) => i.grupo);
  assert.equal(conTalle.length, 7, JSON.stringify(prods.items.map((i) => [i.name, i.talle, i.grupo])));
  assert.deepEqual(prods.items.filter((i) => i.name.includes('Negro')).map((i) => i.talle), ['XS', 'S', 'M', 'L', 'XL']);
  assert.equal(prods.grupos[conTalle[0].grupo].nombre, 'Campera Stone - Negro - Algodon 100%');
  assert.equal(prods.items.find((i) => i.name.startsWith('Gorro')).grupo, null);

  // La lista de Pedidos: un renglón por producto, con el desglose de talles.
  // Las notas de producto valen para todos los talles: una nota en el XS se ve en los 5 talles negros, no en la azul.
  const xs = ARTS_T.find((a) => a.nombre.includes('X Small')).codigo;
  const nota = await api('POST', `/productos/sku/${encodeURIComponent(xs)}/notas`, { texto: `La capucha se descose ${RUN}`, tipo: 'calidad', gravedad: 'ojo' });
  assert.equal(nota.status, 201, JSON.stringify(nota.data));
  assert.equal(nota.data.raiz, 'ZEC_99030777273D··D62D54', 'atada a la raíz del SKU');
  const conNota = pdvDe(await vista(), PDV_T);
  assert.ok(conNota.articulos.filter((a) => a.grupo === negros[0].grupo).every((a) => a.notas?.gravedad === 'ojo'), 'en todos los talles negros');
  assert.ok(conNota.articulos.filter((a) => a.grupo === azules[0].grupo).every((a) => !a.notas), 'no en la azul (otro color)');
  const ficha = (await api('GET', `/productos/sku/${encodeURIComponent(ARTS_T[0].codigo)}`)).data;   // el L
  assert.ok(ficha.notas.some((n) => n.texto.includes(RUN)), 'la ficha de otro talle la trae');
  assert.equal(ficha.raiz, 'ZEC_99030777273D··D62D54');
  assert.equal(ficha.ventas.find((v) => v.id === p.record_id)?.cantidad, 30, 'dónde se vendió: el pedido, con las 30 unidades de sus 5 talles');
  assert.equal((await api('GET', '/productos/notas')).data.productos.filter((x) => x.raiz === 'ZEC_99030777273D··D62D54').length, 1, 'una fila por producto');

  // El cronograma: cada movimiento con su talle y el producto (la tarjeta los junta).
  const crono = (await api('GET', '/cronograma?desde=2026-11-16&hasta=2026-11-22')).data;
  const entregas = crono.movimientos.filter((m) => m.npdv === PDV_T && m.tipo === 'entrega' && m.grupo === `pt${RUN}|${negros[0].grupo}`);
  assert.equal(entregas.length, 5, JSON.stringify(crono.movimientos.filter((m) => m.npdv === PDV_T).map((m) => [m.articulo, m.grupo])));
  assert.ok(entregas.every((m) => m.producto === 'Campera Stone - Negro - Algodon 100%'));
  assert.deepEqual(entregas.map((m) => m.talle).sort(), ['L', 'M', 'S', 'XL', 'XS']);

  // La conversación del pedido: el cambio de estado de los 5 talles, en un renglón.
  const conv = (await api('GET', `/records/order/${p.record_id}/conversacion`)).data;
  const art = conv.items.filter((i) => i.kind === 'articulo' && i.despues === 'en el impresor');
  assert.equal(art.length, 1, JSON.stringify(art.map((i) => i.articulo)));
  assert.match(art[0].articulo, /^Campera Stone - Negro - Algodon 100% - Proveedor \(5 talles: XS, S, M, L, XL\)$/);

  const lista = (await api('GET', `/pedidos/articulos?ids=${p.record_id}&adjuntos=1`)).data;
  const arts = lista.pedidos[p.record_id].articulos;
  assert.equal(arts.length, 3, JSON.stringify(arts.map((a) => a.nombre)));
  const campera = arts.find((a) => a.talles && a.nombre.includes('Negro'));
  assert.equal(campera.cantidad, 30);
  assert.deepEqual(campera.talles.map((x) => `${x.talle} ${x.cantidad}`), ['XS 3', 'S 4', 'M 8', 'L 12', 'XL 3']);
  assert.equal(lista.pedidos[p.record_id].total, 3);
  assert.equal(lista.adjuntos[p.record_id].productos, 3, 'la tarjeta cuenta tres productos');
});


// Por estado del producto (pedido de Rodrigo del 04/12/2026): el conector devuelve los productos por estado y, en los
// estados de impresión o de compra, juntos los del mismo impresor o proveedor; cada uno con su PDV y «1 de 2».
test('conector: producción agrupada por estado del producto, con su PDV y su impresor', async (t) => {
  asUser = null;
  const st = (await api('GET', '/integrations/pedidos')).data;
  if (!st.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba (ver .dev.vars.example)'); return; }
  const yo = (await api('GET', '/me')).data;
  const token = async (user_id) => (await api('POST', '/tokens', { name: `MCP prod ${RUN}`, source: 'mcp', user_id })).data.token;
  const usar = (tok) => async (name, args) => (await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const r = await usar(await token(yo.id))('produccion', { buscar: RUN, agrupar: 'estado_producto' });
  const d = JSON.parse(r.content[0].text);
  const imp = d.grupos.filter((g) => g.estado === 'en el impresor' && g.productos.some((p) => p.pdv === PDV_R));
  assert.equal(imp.length, 1, 'los dos productos del PDV en el impresor van juntos');
  assert.equal(imp[0].por, 'impresor');
  assert.deepEqual(imp[0].productos.filter((p) => p.pdv === PDV_R).map((p) => p.del_pdv).sort(), ['1 de 2', '2 de 2']);
  // Los estados van en el orden de ClickUp: «en el impresor» antes que «listo para entergar».
  const orden = d.grupos.map((g) => g.estado);
  assert.ok(orden.indexOf('en el impresor') < orden.lastIndexOf('listo para entergar'));
  // Un producto en un estado que no junta por empresa no dice proveedor ni impresor.
  assert.ok(d.grupos.filter((g) => g.estado === 'listo para entergar').every((g) => g.por === null && g.empresa === null));
  // Una vendedora no tiene Producción, tampoco por acá.
  const vera = (await api('POST', '/users', { email: `vera-prod.${RUN}@formas.ar`, name: `Vera prod ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const rv = await usar(await token(vera.id))('produccion', { agrupar: 'estado_producto' });
  assert.ok(rv.isError, `la vendedora no la ve: ${rv.content?.[0]?.text}`);
});

// Editar en lote (pedido de Producción del 16/12/2026, como la barra de selección de ClickUp): el mismo cambio en artículos de
// varios PDV, con los permisos de siempre; lo que no se puede (otra unidad) vuelve con el motivo y el resto queda cambiado.
test('producción: editar en lote, artículos de varios PDV y un PDV con sus artículos', async (t) => {
  asUser = null;
  if (!(await api('GET', '/integrations/pedidos')).data.clickup.configured) { t.skip('wrangler dev sin CLICKUP_TOKEN de prueba'); return; }
  await sync();
  const v = await vista('?unidades=FORMAS SHOP,CORPORATE');
  const z = pdvDe(v, PDV_Z);
  const tal = pdvDe(v, PDV_T);
  const corp = pdvDe(v, PDV_C);
  const gorro = tal.articulos.find((a) => a.nombre.startsWith('Gorro'));
  const abiertos = z.articulos.filter((a) => !['entregados', 'anulado'].includes(a.estado));
  const elegidos = [...abiertos.map((a) => a.task_id), gorro.task_id, corp.articulos[0].task_id];
  // Una vendedora no edita producción, tampoco en lote.
  asUser = `vende.${RUN}@formas.ar`;
  assert.equal((await api('POST', '/produccion/lote', { tareas: elegidos, campo: 'egreso_impresor', valor: '2026-12-20' })).status, 403);
  asUser = CECI.email;
  escrito.length = 0;
  let r = await api('POST', '/produccion/lote', { tareas: elegidos, campo: 'egreso_impresor', valor: '2026-12-20', con_articulos: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cambiados, abiertos.length + 1);
  assert.deepEqual(r.data.fallas.map((f) => f.task_id), [corp.articulos[0].task_id], 'Corporate se sigue trabajando en ClickUp');
  assert.match(r.data.fallas[0].error, /ClickUp/);
  assert.deepEqual(new Set(escrito.map((e) => e.task)), new Set([...abiertos.map((a) => a.task_id), gorro.task_id]));
  const despues = await vista();
  for (const id of [...abiertos.map((a) => a.task_id), gorro.task_id]) {
    const a = despues.pdvs.flatMap((p) => p.articulos).find((x) => x.task_id === id);
    assert.equal(a.egreso_impresor, '2026-12-20', a.nombre);
  }
  assert.ok(r.data.pdvs.some((p) => p.npdv === PDV_Z) && r.data.pdvs.some((p) => p.npdv === PDV_T), 'devuelve los PDV tocados');
  // Un PDV suma sus artículos abiertos; «sumar» agrega a quien ya estaba y «sacar» lo quita, a cada uno.
  r = await api('POST', '/produccion/lote', { tareas: [z.task_id], campo: 'asignados', valor: [SOLE.id], modo: 'sumar' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let zz = r.data.pdvs.find((p) => p.task_id === z.task_id);
  assert.ok(zz.asignados.includes(SOLE.id), 'el PDV también');
  for (const a of zz.articulos.filter((x) => abiertos.some((y) => y.task_id === x.task_id))) {
    const antes = abiertos.find((y) => y.task_id === a.task_id).asignados;
    assert.deepEqual(new Set(a.asignados), new Set([...antes, SOLE.id]), a.nombre);
  }
  r = await api('POST', '/produccion/lote', { tareas: [z.task_id], campo: 'asignados', valor: [SOLE.id], modo: 'sacar' });
  zz = r.data.pdvs.find((p) => p.task_id === z.task_id);
  assert.ok(zz.articulos.every((a) => !a.asignados.includes(SOLE.id)));
  // Lo que no va en lote, y todo de otra unidad: el mismo error que de a uno.
  assert.equal((await api('POST', '/produccion/lote', { tareas: [gorro.task_id], campo: 'cantidad_controlada', valor: 3 })).status, 400);
  assert.equal((await api('POST', '/produccion/lote', { tareas: [gorro.task_id], campo: 'proveedor', valor: OP_PROV[0].id, modo: 'sumar' })).status, 400);
  r = await api('POST', '/produccion/lote', { tareas: [corp.articulos[0].task_id], campo: 'estado', valor: 'en el impresor' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /ClickUp/);
  asUser = null;
});
