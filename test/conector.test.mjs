// Puente del conector de Claude a la API de la pantalla (src/worker/mcpPuente.ts): las herramientas que pasan por las
// rutas de api.ts heredan los permisos de perfil y las validaciones, igual que en el Hub (regla del 04/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const herramienta = (mcp) => (name, args = {}) => mcp('tools/call', { name, arguments: args });

test('conector: las herramientas que pasan por la API tienen los permisos de la pantalla', async () => {
  const vera = await usuario('vera-con', { profile: 'comercial' });
  const eva = await usuario('eva-con', { perfiles: ['marketing'] });
  const pepe = await usuario('pepe-con', { profile: 'produccion' });
  const prov = (await call('POST', '/records/company', { props: { name: `Proveedor Conector ${RUN}` } })).data;

  const admin = herramienta(mcpDe(await tokenDe({ id: (await call('GET', '/me')).data.id, name: 'admin' })));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deEva = herramienta(mcpDe(await tokenDe(eva)));
  const dePepe = herramienta(mcpDe(await tokenDe(pepe)));

  // Están en la lista.
  const lista = await mcpDe(await tokenDe(pepe))('tools/list', {});
  for (const t of ['notificaciones', 'marcar_notificaciones', 'produccion_de_empresa']) assert.ok(lista.tools.some((x) => x.name === t), t);

  // Producción de una empresa: como en la pantalla, Ventas y Marketing no; Producción y admin sí.
  const pantalla = (u) => call('GET', `/records/company/${prov.id}/produccion`, undefined, { 'x-dev-user': u.email });
  assert.equal((await pantalla(vera)).status, 403);
  const v = await deVera('produccion_de_empresa', { company_id: prov.id });
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${(await pantalla(vera)).data.error}`, 'el mismo «no» que en la pantalla');
  const e = await deEva('produccion_de_empresa', { company_id: prov.id });
  assert.equal(e.isError, true);
  assert.match(e.content[0].text, /no está en el perfil Marketing/);
  // Producción ve una empresa solo si está en un pedido o es proveedor (alcance.ts): esta no, y Claude dice lo mismo.
  const p = await dePepe('produccion_de_empresa', { company_id: prov.id });
  assert.equal(p.isError, true);
  assert.equal(p.content[0].text, `Error: ${(await pantalla(pepe)).data.error}`);
  const a = await admin('produccion_de_empresa', { company_id: prov.id });
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.deepEqual(a.structuredContent.articulos, []);

  // La campanita: una mención en un comentario de tarea le llega a Pepe y la marca leída desde Claude.
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Tarea conector ${RUN}`, owner_id: pepe.id, record_ids: [prov.id] })).data;
  await call('POST', `/tasks/${tarea.id}/comentarios`, { body: `Mirá esto @[${pepe.name}](${pepe.id})` });
  const antes = (await dePepe('notificaciones', { no_leidas: true })).structuredContent;
  assert.ok(antes.no_leidas >= 1, JSON.stringify(antes));
  const aviso = antes.items.find((n) => n.activity_id === tarea.id);
  assert.ok(aviso, JSON.stringify(antes.items));
  assert.equal((await dePepe('marcar_notificaciones', { ids: [aviso.id] })).isError, undefined);
  assert.ok(!(await dePepe('notificaciones', { no_leidas: true })).structuredContent.items.some((n) => n.id === aviso.id));
  // Las de Pepe no las ve Vera.
  assert.ok(!(await deVera('notificaciones')).structuredContent.items.some((n) => n.id === aviso.id));
});

// PR 3 del plan: Cronograma y Entregas por el conector, con los perfiles de la pantalla (cronograma.ts, remitos.ts, logistica.ts).
test('conector: cronograma y entregas, con los perfiles de la pantalla', async () => {
  const lu = await usuario('lu-crono', { profile: 'logistica' });
  const vera = await usuario('vera-crono', { profile: 'comercial' });
  const eva = await usuario('eva-crono', { perfiles: ['marketing'] });
  const deLu = herramienta(mcpDe(await tokenDe(lu)));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deEva = herramienta(mcpDe(await tokenDe(eva)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `Cronograma conector ${RUN}`, owner_id: vera.id } })).data;

  // Logística: ve la semana y la ruta, y anota la nota del día.
  const semana = ok(await deLu('cronograma_semana', { desde: '2026-12-07', hasta: '2026-12-11' }));
  assert.equal(semana.puede_editar, true);
  assert.ok(Array.isArray(semana.movimientos));
  ok(await deLu('cronograma_ruta', { fecha: '2026-12-09' }));
  const nota = ok(await deLu('cronograma_accion', { accion: 'nota_del_dia', datos: { fecha: '2026-12-09', texto: `Camioneta al service ${RUN}` } }));
  assert.ok(nota.id);
  assert.ok(ok(await deLu('cronograma_semana', { desde: '2026-12-09', hasta: '2026-12-09' })).notas.some((n) => n.id === nota.id));
  ok(await deLu('remitos_para_revisar', {}));
  // El filtro «Comercial» (15/12/2026): lo mismo que la pantalla con `comercial`.
  const filtrada = ok(await deLu('cronograma_semana', { desde: '2026-12-07', hasta: '2026-12-11', comercial: String(vera.id) }));
  const pantalla = (await call('GET', `/cronograma?desde=2026-12-07&hasta=2026-12-11&comercial=${vera.id}`, undefined, { 'x-dev-user': lu.email })).data;
  assert.deepEqual(filtrada.movimientos.map((m) => m.id), pantalla.movimientos.map((m) => m.id));
  assert.ok(filtrada.movimientos.every((m) => m.owner_id === vera.id));

  // Ventas: mira la semana (lo suyo), anota sobre la entrega de su pedido y ve sus remitos; no cambia el cronograma ni ve la bandeja.
  assert.equal(ok(await deVera('cronograma_semana', {})).puede_editar, false);
  const nv = ok(await deVera('notas_logistica', { accion: 'anotar', record_id: pedido.id, texto: 'Recibe Juan de 9 a 13' }));
  assert.ok(ok(await deLu('notas_logistica', { accion: 'ver', record_id: pedido.id })).notas.some((n) => n.id === nv.id));
  ok(await deVera('remitos_pedido', { id: pedido.id }));
  await igual(await deVera('cronograma_accion', { accion: 'nota_del_dia', datos: { fecha: '2026-12-09', texto: 'x' } }), 'POST', '/cronograma/notas', { fecha: '2026-12-09', texto: 'x' }, vera);
  // Dividir una entrega: la vendedora no (como en la pantalla); Logística llega a la validación de siempre.
  const div = { ids: ['no-existe'], desde: '2026-12-09', fecha: '2026-12-10', motivo: 'Faltan tazas', cantidades: [] };
  await igual(await deVera('cronograma_accion', { accion: 'dividir', datos: div }), 'POST', '/cronograma/dividir', div, vera);
  await igual(await deLu('cronograma_accion', { accion: 'dividir', datos: div }), 'POST', '/cronograma/dividir', div, lu);
  await igual(await deVera('remitos_para_revisar', {}), 'GET', '/remitos/revisar', undefined, vera);
  await igual(await deVera('entrega_accion', { accion: 'finalizar', pedido: pedido.id, datos: { motivo: 'falta' } }), 'POST', `/records/order/${pedido.id}/entrega/finalizar`, { motivo: 'falta' }, vera);

  // Marketing no tiene Cronograma ni Entregas.
  await igual(await deEva('cronograma_semana', { desde: '2026-12-07', hasta: '2026-12-11' }), 'GET', '/cronograma?desde=2026-12-07&hasta=2026-12-11', undefined, eva);
  await igual(await deEva('remitos_pedido', { id: pedido.id }), 'GET', `/records/order/${pedido.id}/remitos`, undefined, eva);
});

// PR 2 del plan: la conversación interna de las fichas y los comentarios de tareas por el conector (conversacion.ts, tareas.ts).
test('conector: conversación de la ficha y comentarios de tareas, con los permisos de la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const olga = await usuario('olga-conv', { profile: 'comercial' });
  const vera = await usuario('vera-conv', { profile: 'comercial' });
  const admin = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const deOlga = herramienta(mcpDe(await tokenDe(olga)));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `Conversación conector ${RUN}`, owner_id: olga.id } })).data;

  // Escribir con mención: le llega a Olga y aparece en su bandeja sin leer.
  const m = ok(await admin('escribir_en_ficha', { id: pedido.id, texto: `¿Ya mandaron la OC, @[${olga.name}](${olga.id})?` }));
  const bandeja = ok(await deOlga('conversaciones', { no_leidas: true }));
  assert.ok(JSON.stringify(bandeja).includes(String(pedido.id)), JSON.stringify(bandeja));
  const conv = ok(await deOlga('conversacion_ficha', { id: pedido.id }));
  assert.ok(JSON.stringify(conv).includes('Ya mandaron la OC'));
  ok(await deOlga('marcar_conversacion', { id: pedido.id, accion: 'leida' }));
  assert.ok(!JSON.stringify(ok(await deOlga('conversaciones', { no_leidas: true }))).includes(`"${pedido.id}"`));
  ok(await deOlga('mensaje_ficha', { mensaje: m.id, accion: 'reaccionar', emoji: '👍' }));
  ok(await deOlga('escribir_en_ficha', { id: pedido.id, texto: 'Sí, ayer', responde_a: m.id }));

  // Editar o borrar un mensaje ajeno, no (el mismo «no» que en la pantalla).
  const ajeno = await deOlga('mensaje_ficha', { mensaje: m.id, accion: 'editar', texto: 'otra cosa' });
  const ajenoPantalla = await call('PATCH', `/mensajes/${m.id}`, { body: 'otra cosa' }, { 'x-dev-user': olga.email });
  assert.equal(ajeno.isError, true);
  assert.equal(ajeno.content[0].text, `Error: ${ajenoPantalla.data.error}`);
  ok(await admin('mensaje_ficha', { mensaje: m.id, accion: 'editar', texto: '¿Ya mandaron la orden de compra?' }));

  // Otra vendedora no ve la conversación de un pedido que no es suyo.
  const v = await deVera('conversacion_ficha', { id: pedido.id });
  const vPantalla = await call('GET', `/records/order/${pedido.id}/conversacion`, undefined, { 'x-dev-user': vera.email });
  assert.equal(vPantalla.status, 403);
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${vPantalla.data.error}`);
  assert.equal((await deVera('escribir_en_ficha', { id: pedido.id, texto: 'hola' })).isError, true);

  // Comentarios de tareas: editar el propio, no el ajeno; marcar la tarea leída.
  const tarea = (await call('POST', '/activities', { type: 'task', subject: `Tarea conv ${RUN}`, owner_id: olga.id, record_ids: [pedido.id] })).data;
  const com = (await call('POST', `/tasks/${tarea.id}/comentarios`, { body: 'Primer comentario' })).data;
  assert.equal((await deOlga('comentario_tarea', { comentario: com.id, accion: 'editar', texto: 'cambio' })).isError, true);
  ok(await admin('comentario_tarea', { comentario: com.id, accion: 'editar', texto: 'Primer comentario, corregido' }));
  ok(await deOlga('tarea_leida', { id: tarea.id }));
  ok(await admin('comentario_tarea', { comentario: com.id, accion: 'borrar' }));
});

// PR 1 del plan: pedidos y facturación por el conector, con los permisos de la pantalla (facturacion.ts, direcciones.ts).
test('conector: detalle del pedido, pedir factura y direcciones, como en la pantalla', async () => {
  const sql = (q) => enLaBase(q);
  const bo = await usuario('bo-con', { perfiles: ['backoffice'] });
  const mili = await usuario('mili-con', { profile: 'comercial' });
  const eva = await usuario('eva-ped', { perfiles: ['marketing'] });
  assert.equal((await call('PATCH', `/users/${bo.id}`, { ve_usuarios: [mili.id] })).status, 200);
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV Conector Fact ${RUN}`, owner_id: mili.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 7${String(Date.now()).slice(-6)}') WHERE id = ${Number(pedido.id)}`);
  const antes = (await call('GET', '/facturacion/config')).data.activa;
  assert.equal((await call('PUT', '/facturacion/config', { activa: true })).status, 200);
  try {
    const deBo = herramienta(mcpDe(await tokenDe(bo)));
    const deMili = herramienta(mcpDe(await tokenDe(mili)));
    const deEva = herramienta(mcpDe(await tokenDe(eva)));

    // El detalle: el recuadro de facturación dice lo mismo que en la pantalla.
    const det = await deBo('pedido_detalle', { id: pedido.id, partes: ['facturacion', 'direcciones', 'razon_social'] });
    assert.equal(det.isError, undefined, det.content?.[0]?.text);
    const pantalla = (await call('GET', `/records/order/${pedido.id}/facturacion`, undefined, { 'x-dev-user': bo.email })).data;
    assert.deepEqual(det.structuredContent.facturacion, pantalla);
    assert.equal(pantalla.puede_pedir, true);

    // Otra vendedora no pide la factura de un pedido que no es suyo (como en la pantalla); el back office sí. La dueña
    // también podría (07/12/2026), pero acá la pide el back office.
    const otra = await usuario('otra-con', { profile: 'comercial' });
    const noMili = await herramienta(mcpDe(await tokenDe(otra)))('facturar_pedido', { accion: 'pedir', pedido: pedido.id });
    const noMiliPantalla = await call('POST', `/records/order/${pedido.id}/facturacion`, {}, { 'x-dev-user': otra.email });
    assert.equal(noMili.isError, true);
    assert.equal(noMili.content[0].text, `Error: ${noMiliPantalla.data.error}`);
    const pide = await deBo('facturar_pedido', { accion: 'pedir', pedido: pedido.id, nota: 'Facturar con la OC del cliente' });
    assert.equal(pide.isError, undefined, pide.content?.[0]?.text);
    const sol = (await call('GET', `/records/order/${pedido.id}/facturacion`)).data;
    const id = sol.actual?.id;
    assert.ok(id, JSON.stringify(sol));
    // No hay pregunta abierta: responder rebota con el mensaje de la pantalla; aprobar no existe por Claude.
    const resp = await deBo('facturar_pedido', { accion: 'responder', solicitud: id, texto: 'Sí' });
    assert.equal(resp.isError, true);
    assert.match(resp.content[0].text, /No hay una pregunta abierta/);
    assert.equal((await deBo('facturar_pedido', { accion: 'aprobar', solicitud: id })).isError, true);
    assert.equal((await deBo('facturar_pedido', { accion: 'cancelar', solicitud: id, texto: 'Prueba' })).isError, undefined);

    // Direcciones: el back office las carga; Marketing, que los pedidos los mira, no.
    const dir = await deBo('direcciones_pedido', { id: pedido.id, direcciones: [{ direccion: 'Av. Siempre Viva 742, CABA', nombre: 'Depósito' }] });
    assert.equal(dir.isError, undefined, dir.content?.[0]?.text);
    assert.equal((await call('GET', `/records/order/${pedido.id}/direcciones`)).data.direcciones.length, 1);
    const mk = await deEva('direcciones_pedido', { id: pedido.id, direcciones: [] });
    assert.equal(mk.isError, true);
    assert.match(mk.content[0].text, /perfil Marketing/);
  } finally {
    await call('PUT', '/facturacion/config', { activa: antes });
  }
});

// Pedido de Rodrigo (04/12/2026): por Claude, cambiar un pedido o vincularlo con un negocio replica lo mismo que en la
// pantalla (montos, N° de PDV, un pedido en un solo negocio, empresa del negocio en sus pedidos).
test('conector: crear, cambiar y asociar pedidos y negocios replica como en la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const mcp = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const monto = async (id) => Number((await call('GET', `/records/deal/${id}`)).data.record.props.amount);
  const N = 1630000 + Math.floor(Math.random() * 9000);

  const empresa = ok(await mcp('create_record', { object_type: 'company', properties: { name: `Conector Pedidos ${RUN} SA` } }));
  const d1 = ok(await mcp('create_record', { object_type: 'deal', properties: { dealname: `Conector uno ${RUN}`, pipeline: 'default', amount: 1 }, associate_with: [empresa.id] }));
  const d2 = ok(await mcp('create_record', { object_type: 'deal', properties: { dealname: `Conector dos ${RUN}`, pipeline: 'default', amount: 2 }, associate_with: [empresa.id] }));

  // Un pedido creado en un negocio: el monto del negocio pasa a ser el del pedido.
  const o1 = ok(await mcp('create_record', { object_type: 'order', properties: { hs_order_name: `Conector pedido ${RUN}`, hs_total_price: 120000 }, associate_with: [d1.id] }));
  assert.equal(await monto(d1.id), 120000);
  // Un pedido en dos negocios, no: ni al crearlo ni al asociarlo.
  const dos = await mcp('create_record', { object_type: 'order', properties: { hs_order_name: `Conector doble ${RUN}` }, associate_with: [d1.id, d2.id] });
  assert.equal(dos.isError, true);
  assert.match(dos.content[0].text, /un solo negocio/);
  const otro = await mcp('associate_records', { from_id: o1.id, to_id: d2.id });
  assert.equal(otro.isError, true);
  assert.match(otro.content[0].text, /ya está en el negocio/);
  // Cambiar el total del pedido mueve el monto de su negocio.
  ok(await mcp('update_record', { id: o1.id, properties: { hs_total_price: 150000 } }));
  assert.equal(await monto(d1.id), 150000);
  // Quitarlo del negocio y sumarlo al otro: los montos siguen al pedido.
  ok(await mcp('associate_records', { from_id: o1.id, to_id: d1.id, remove: true }));
  ok(await mcp('associate_records', { from_id: o1.id, to_id: d2.id }));
  assert.equal(await monto(d2.id), 150000);

  // El N° de PDV en un negocio lo vincula con su pedido; el mismo número en otro negocio rebota sin cambiar nada.
  const o3 = ok(await mcp('create_record', { object_type: 'order', properties: { hs_order_name: `PDV ${N} · Conector ${RUN}`, pdv_finnegans: String(N), hs_total_price: 77000 } }));
  const d3 = ok(await mcp('create_record', { object_type: 'deal', properties: { dealname: `Conector tres ${RUN}`, pipeline: 'default', amount: 3 }, associate_with: [empresa.id] }));
  ok(await mcp('update_record', { id: d3.id, properties: { pdv_finnegans: `PDV ${N}` } }));
  const a3 = (await call('GET', `/records/deal/${d3.id}`)).data;
  assert.ok(a3.associations.order.some((x) => x.id === o3.id), 'asociado con su pedido');
  assert.equal(Number(a3.record.props.amount), 77000);
  const rep = await mcp('update_record', { id: d1.id, properties: { pdv_finnegans: String(N) } });
  assert.equal(rep.isError, true);
  assert.match(rep.content[0].text, /ya está cargado en el negocio/);
});

// Las etapas que piden datos valen igual por el conector: «Ajuste de Cotización» en Corporate pide el «Feedback del cliente».
test('conector: «Ajuste de Cotización» en Corporate pide el «Feedback del cliente»', async () => {
  const yo = (await call('GET', '/me')).data;
  const mcp = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const emp = ok(await mcp('create_record', { object_type: 'company', properties: { name: `Corp Conector Ajuste ${RUN}` } }));
  const d = ok(await mcp('create_record', { object_type: 'deal', properties: { dealname: `Conector ajuste ${RUN}`, pipeline: '674405796', dealstage: '989921333' }, associate_with: [emp.id] }));
  const sin = await mcp('update_record', { id: d.id, properties: { dealstage: '989921334' } });
  assert.equal(sin.isError, true);
  assert.match(sin.content[0].text, /Feedback del cliente/);
  ok(await mcp('update_record', { id: d.id, properties: { dealstage: '989921334', feedback_del_cliente: 'Stock de productos;Fecha de entrega' } }));
  const r = (await call('GET', `/records/deal/${d.id}`)).data.record.props;
  assert.deepEqual([r.dealstage, r.feedback_del_cliente], ['989921334', 'Stock de productos;Fecha de entrega']);
});

// PR 4 del plan: Producción por el conector (produccion.ts), con los perfiles de la pantalla.
test('conector: producción, con los perfiles de la pantalla', async () => {
  const sole = await usuario('sole-prod', { profile: 'produccion' });
  const lu = await usuario('lu-prod', { profile: 'logistica' });
  const vera = await usuario('vera-prod', { profile: 'comercial' });
  const deSole = herramienta(mcpDe(await tokenDe(sole)));
  const deLu = herramienta(mcpDe(await tokenDe(lu)));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const t = await deSole('produccion', { limite: 5 });
  assert.equal(t.isError, undefined, t.content?.[0]?.text);
  assert.equal(t.structuredContent.puede_editar, true);
  assert.ok(t.structuredContent.pdvs.length <= 5);
  // «Comercial» (dueño del pedido) y «Asignado» (quien produce), como los filtros de la pantalla (10/12/2026).
  const todos = (await deSole('produccion', { cerrados: true, limite: 200 })).structuredContent;
  const conDueno = todos.pdvs.find((p) => p.owner_id);
  if (conDueno) {
    const c = (await deSole('produccion', { cerrados: true, limite: 200, comercial: conDueno.owner_id })).structuredContent;
    assert.ok(c.pdvs.length > 0 && c.pdvs.every((p) => p.owner_id === conDueno.owner_id));
  }
  const nadie = (await deSole('produccion', { cerrados: true, asignado: sole.id })).structuredContent;
  assert.equal(nadie.total, 0, 'Sole no tiene nada asignado');
  // Logística la mira pero no la edita; Ventas no la tiene.
  assert.equal((await deLu('produccion', {})).structuredContent.puede_editar, false);
  await igual(await deLu('produccion_editar', { tarea: `no-existe-${RUN}`, campo: 'estado', valor: 'pdv' }), 'PATCH', `/produccion/no-existe-${RUN}`, { campo: 'estado', valor: 'pdv' }, lu);
  await igual(await deVera('produccion', {}), 'GET', '/produccion', undefined, vera);
  await igual(await deVera('produccion_agregar_pieza', { kit: `k-${RUN}`, nombre: 'Taza' }), 'POST', `/produccion/k-${RUN}/piezas`, { nombre: 'Taza' }, vera);
  await igual(await deVera('produccion_agregar_pieza', { kit: `k-${RUN}`, nombres: ['Taza', 'Caja'] }), 'POST', `/produccion/k-${RUN}/piezas`, { nombres: ['Taza', 'Caja'] }, vera);
  // Subartículos (17/12/2026): renombrar, borrar y la foto, con el mismo aviso que la pantalla (Ventas: 403; Producción: no está).
  await igual(await deVera('produccion_subarticulo', { tarea: `k-${RUN}`, accion: 'renombrar', nombre: 'Taza' }), 'PATCH', `/produccion/k-${RUN}/pieza`, { nombre: 'Taza' }, vera);
  await igual(await deLu('produccion_subarticulo', { tarea: `k-${RUN}`, accion: 'borrar' }), 'DELETE', `/produccion/k-${RUN}/pieza`, undefined, lu);
  await igual(await deSole('produccion_subarticulo', { tarea: `no-existe-${RUN}`, accion: 'renombrar', nombre: 'Taza' }), 'PATCH', `/produccion/no-existe-${RUN}/pieza`, { nombre: 'Taza' }, sole);
  await igual(await deSole('produccion_subarticulo', { tarea: `no-existe-${RUN}`, accion: 'sacar_foto' }), 'DELETE', `/produccion/no-existe-${RUN}/foto`, undefined, sole);
  // Producción: una tarea que no está da el mismo aviso que la pantalla.
  await igual(await deSole('produccion_editar', { tarea: `no-existe-${RUN}`, campo: 'estado', valor: 'pdv' }), 'PATCH', `/produccion/no-existe-${RUN}`, { campo: 'estado', valor: 'pdv' }, sole);
  // Editar en lote: Logística no edita (403, como la pantalla); Producción, lo mismo que la pantalla.
  await igual(await deLu('produccion_editar_lote', { tareas: [`no-existe-${RUN}`], campo: 'estado', valor: 'pdv' }), 'POST', '/produccion/lote', { tareas: [`no-existe-${RUN}`], campo: 'estado', valor: 'pdv' }, lu);
  await igual(await deSole('produccion_editar_lote', { tareas: [], campo: 'estado', valor: 'pdv' }), 'POST', '/produccion/lote', { tareas: [], campo: 'estado', valor: 'pdv' }, sole);
  // La configuración (y la réplica a ClickUp): Producción la mira. Desde el 18/12/2026 el conector ya no la cambia (se sacó
  // el botón «Qué se edita acá»): lo que se le pase se ignora y devuelve lo mismo que la pantalla.
  const cfg = await deSole('produccion_config', {});
  assert.equal(typeof cfg.structuredContent.replica_clickup, 'boolean');
  const antesCfg = (await call('GET', '/produccion/config')).data;
  const ignorado = await deSole('produccion_config', { replica_clickup: !antesCfg.replica_clickup, unidades: [] });
  assert.equal(ignorado.isError, undefined, ignorado.content?.[0]?.text);
  assert.deepEqual(ignorado.structuredContent, antesCfg);
  assert.deepEqual((await call('GET', '/produccion/config')).data, antesCfg, 'el conector no la cambia');
});

// PR 5 del plan: los tableros por el conector (Inicio, Dirección, Inicio de Producción, Rendimiento), con los mismos números y permisos.
test('conector: tableros, los mismos números y permisos que la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const vera = await usuario('vera-tab', { profile: 'comercial' });
  const admin = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  // Inicio de la vendedora: lo mismo que su pantalla, aunque pida los de todos.
  const v = await deVera('tablero', { cual: 'inicio', owner: 'all' });
  assert.equal(v.isError, undefined, v.content?.[0]?.text);
  assert.deepEqual(v.structuredContent, (await call('GET', '/dashboard?owner=all', undefined, { 'x-dev-user': vera.email })).data);
  const vv = await deVera('tablero', { cual: 'vendedora' });
  assert.equal(vv.isError, undefined, vv.content?.[0]?.text);
  // Dirección y Rendimiento: el mismo «no» que en la pantalla.
  for (const [cual, ruta] of [['direccion', '/dashboard/direccion'], ['rendimiento', '/rendimiento']]) {
    const r = await deVera('tablero', { cual });
    const p = await call('GET', ruta, undefined, { 'x-dev-user': vera.email });
    assert.equal(p.status, 403, ruta);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  }
  assert.equal((await admin('tablero', { cual: 'produccion', desde: '2026-11-01', hasta: '2026-11-30' })).isError, undefined);
  assert.equal((await admin('tablero', { cual: 'rendimiento' })).isError, undefined);
  // EOS - KPIs (17/12/2026): lo mismo que el Inicio comercial, con su mismo «no» para Marketing.
  const eos = await deVera('kpis_eos', { owner: 'all' });
  assert.equal(eos.isError, undefined, eos.content?.[0]?.text);
  assert.deepEqual(eos.structuredContent, (await call('GET', '/dashboard/eos?owner=all', undefined, { 'x-dev-user': vera.email })).data);
  const mkt = await usuario('mkt-eos-tab', { profile: 'comercial', perfiles: ['marketing'] });
  const deMkt = herramienta(mcpDe(await tokenDe(mkt)));
  const pm = await call('GET', '/dashboard/eos', undefined, { 'x-dev-user': mkt.email });
  assert.equal(pm.status, 403);
  assert.equal((await deMkt('kpis_eos', {})).content[0].text, `Error: ${pm.data.error}`);
  assert.equal((await admin('kpis_eos', { owner: 'all', unidades: 'shop' })).structuredContent.unidades.length, 1);
  // EOS - KPIs de Producción: lo mismo que la pantalla; Ventas, el mismo «no».
  const ep = await admin('kpis_eos_produccion', {});
  assert.equal(ep.isError, undefined, ep.content?.[0]?.text);
  assert.deepEqual(ep.structuredContent, (await call('GET', '/dashboard/eos-produccion')).data);
  const pv = await call('GET', '/dashboard/eos-produccion', undefined, { 'x-dev-user': vera.email });
  assert.equal(pv.status, 403);
  assert.equal((await deVera('kpis_eos_produccion', {})).content[0].text, `Error: ${pv.data.error}`);
});

// Recorridos y choferes por el conector: encargos (pedir, cambiar, estados), la libreta y las camionetas, con los permisos de la pantalla.
test('conector: recorridos y choferes, con los permisos de la pantalla', async () => {
  const lu = await usuario('lu-reco', { profile: 'logistica' });
  const vera = await usuario('vera-reco', { profile: 'comercial' });
  const ana = await usuario('ana-reco', { profile: 'comercial' });
  const deLu = herramienta(mcpDe(await tokenDe(lu)));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deAna = herramienta(mcpDe(await tokenDe(ana)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const dia = new Date(Date.now() + 9 * 86400_000).toISOString().slice(0, 10);
  // Pedir: queda a su nombre, igual que desde la pantalla.
  const e = ok(await deVera('recorridos_pedir', { fecha: dia, nombre: `Destino prueba ${RUN}`, direccion: 'Calle Falsa 123', notas: 'Retirar muestras' }));
  assert.equal(e.user_id, vera.id);
  assert.equal(e.estado, 'pendiente');
  // Las validaciones de la pantalla: sin nada para hacer no se carga.
  await igual(await deVera('recorridos_pedir', { fecha: dia, nombre: 'X', direccion: 'Y' }), 'POST', '/recorridos/encargos', { fecha: dia, nombre: 'X', direccion: 'Y' }, vera);
  // Otra vendedora no lo ve ni lo cambia.
  await igual(await deAna('recorridos_encargos', { id: e.id }), 'GET', `/recorridos/encargos/${e.id}`, undefined, ana);
  await igual(await deAna('recorridos_editar', { id: e.id, notas: 'otra' }), 'PATCH', `/recorridos/encargos/${e.id}`, { notas: 'otra' }, ana);
  // Marcarlo hecho es de Logística.
  await igual(await deVera('recorridos_editar', { id: e.id, estado: 'hecho' }), 'PATCH', `/recorridos/encargos/${e.id}`, { estado: 'hecho' }, vera);
  assert.equal(ok(await deVera('recorridos_editar', { id: e.id, horario: 'de 9 a 13' })).horario, 'de 9 a 13');
  assert.equal(ok(await deLu('recorridos_editar', { id: e.id, estado: 'hecho' })).estado, 'hecho');
  const lista = ok(await deVera('recorridos_encargos', { desde: dia, hasta: dia }));
  assert.ok(JSON.stringify(lista).includes(`Destino prueba ${RUN}`));
  ok(await deVera('recorridos_agenda', { dias: 3 }));
  // La libreta.
  const d = ok(await deVera('recorridos_guardar_destino', { nombre: `Libreta ${RUN}`, direccion: 'Av. Siempreviva 742' }));
  assert.ok(d.id);
  await igual(await deVera('recorridos_guardar_destino', { id: d.id, email: 'no-es-mail' }), 'PATCH', `/recorridos/libreta/${d.id}`, { email: 'no-es-mail' }, vera);
  assert.ok(JSON.stringify(ok(await deVera('recorridos_destinos', { q: `Libreta ${RUN}` }))).includes(`Libreta ${RUN}`));
  // A qué provincias y localidades lleva un expreso, del listado: lo mismo que la pantalla, también el error.
  const malos = { id: d.id, tipo: 'expreso', destinos: [{ provincia: 'Mendoza', localidad: 'Pueblo Inventado' }] };
  await igual(await deVera('recorridos_guardar_destino', malos), 'PATCH', `/recorridos/libreta/${d.id}`, malos, vera);
  ok(await deVera('recorridos_guardar_destino', { id: d.id, tipo: 'expreso', destinos: [{ provincia: 'Mendoza' }, { provincia: 'San Juan', localidad: 'Caucete' }] }));
  const libreta = (await call('GET', '/recorridos/libreta')).data.destinos.find((x) => x.id === d.id);
  assert.deepEqual(libreta.destinos, [{ provincia: 'Mendoza', localidad: null }, { provincia: 'San Juan', localidad: 'Caucete' }]);
  // Camionetas: las carga Logística; una vendedora recibe el mismo error que en la pantalla.
  const cam = { nombre: `Chofer ${RUN}`, modelo: 'Kangoo', cap_c40: 20 };
  await igual(await deVera('chofer_camioneta', cam), 'PUT', '/choferes/vehiculo', cam, vera);
  assert.equal(ok(await deLu('chofer_camioneta', cam)).modelo, 'Kangoo');
  assert.ok(JSON.stringify(ok(await deLu('choferes', { que: 'camionetas' }))).includes(`Chofer ${RUN}`));
  // Ventas no tiene Choferes en la pantalla: tampoco por Claude.
  await igual(await deVera('choferes', { que: 'camionetas' }), 'GET', '/choferes/vehiculos', undefined, vera);
  await igual(await deVera('choferes', { que: 'links' }), 'GET', '/choferes', undefined, vera);
  // Los links y códigos de los choferes no salen por Claude.
  assert.ok(!JSON.stringify(ok(await deLu('choferes', { que: 'links' }))).includes('chofer_token'));
});

// Calendario y Darwin por el conector, con los permisos de la pantalla.
test('conector: agendar reunión y Darwin, con los permisos de la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const vera = await usuario('vera-cal', { profile: 'comercial' });
  const mira = await usuario('mira-cal', { role: 'viewer' });
  const admin = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deMira = herramienta(mcpDe(await tokenDe(mira)));
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const reu = { subject: 'Prueba', start: '2026-12-10T15:00:00-03:00', end: '2026-12-10T14:00:00-03:00', attendees: ['alguien@example.com'] };
  // Con «Solo mira» no se agenda; con fin antes del comienzo, el mismo error que en la ficha.
  // («Solo mira» ni siquiera llega a la ruta: el conector no le deja usar herramientas que cambian cosas.)
  assert.equal((await deMira('agendar_reunion', reu)).isError, true);
  assert.equal((await call('POST', '/calendar/reunion', reu, { 'x-dev-user': mira.email })).status, 403);
  await igual(await deVera('agendar_reunion', reu), 'POST', '/calendar/reunion', reu, vera);
  // Darwin: el estado lo mira cualquiera; resumir a mano, solo administradores.
  assert.equal((await deVera('darwin_estado')).isError, undefined);
  await igual(await deVera('darwin_resumir'), 'POST', '/darwin/resumir', {}, vera);
  const r = await admin('darwin_resumir', { hasta: '2026-01-01' });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
});

// Ficha extendida por el conector: referidos, grupos, notas de producto, clonar, lote y archivar, con los permisos de la pantalla.
test('conector: ficha extendida, con los permisos de la pantalla', async () => {
  const yo = (await call('GET', '/me')).data;
  const vera = await usuario('vera-ficha', { profile: 'comercial' });
  const ana = await usuario('ana-ficha', { profile: 'comercial' });
  const prod = await usuario('pro-ficha', { profile: 'produccion' });
  const admin = herramienta(mcpDe(await tokenDe({ id: yo.id, name: 'admin' })));
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deAna = herramienta(mcpDe(await tokenDe(ana)));
  const deProd = herramienta(mcpDe(await tokenDe(prod)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const emp = (await call('POST', '/records/company', { props: { name: `Ficha conector ${RUN}`, owner_id: vera.id } })).data;
  const emp2 = (await call('POST', '/records/company', { props: { name: `Ficha conector B ${RUN}`, owner_id: vera.id } })).data;
  // Referidos: de su cliente sí; de un cliente de otra, el mismo error que en la pantalla.
  ok(await deVera('cargar_referido', { referidor_id: emp.id, nombre: `Recomendado ${RUN}`, empresa: `Empresa recomendada ${RUN}`, contacto: 'recomendado@example.com' }));
  assert.ok(JSON.stringify(ok(await deVera('referidos', { type: 'company', id: emp.id }))).includes(`Recomendado ${RUN}`));
  await igual(await deAna('referidos', { type: 'company', id: emp.id }), 'GET', `/records/company/${emp.id}/referidos`, undefined, ana);
  // Grupos de empresas.
  ok(await deVera('grupo_empresas_cambiar', { accion: 'junto', company_id: emp.id, con: emp2.id }));
  assert.ok(JSON.stringify(ok(await deVera('grupo_empresas', { company_id: emp.id }))).includes(`Ficha conector B ${RUN}`));
  await igual(await deAna('grupo_empresas_cambiar', { accion: 'aparte', company_id: emp.id, con: emp2.id }), 'PUT', `/grupos/empresa/${emp.id}`, { con: emp2.id, modo: 'aparte' }, ana);
  // La lista del tablero y su botón «cambiar grupo»: lo que ve Ana es lo mismo que le da la pantalla.
  assert.ok(Array.isArray(ok(await deVera('grupos_lista', { buscar: RUN })).razones));
  await igual(await deAna('grupo_razon_social', { razon: `NADIE ${RUN}`, op: 'sacar' }), 'POST', '/grupos/razon', { razon: `NADIE ${RUN}`, op: 'sacar' }, ana);
  // Notas de producto: las escribe Producción; Ventas las lee pero no las escribe.
  const sku = `TST${RUN}`.toUpperCase().slice(0, 12);
  const nota = { sku, texto: 'La tinta blanca no agarra', tipo: 'serigrafia', gravedad: 'ojo' };
  await igual(await deVera('nota_de_producto', nota), 'POST', `/productos/sku/${sku}/notas`, { texto: nota.texto, tipo: nota.tipo, gravedad: nota.gravedad }, vera);
  const n = ok(await deProd('nota_de_producto', nota));
  assert.ok(JSON.stringify(ok(await deVera('notas_de_producto', { sku }))).includes('La tinta blanca'));
  ok(await deProd('nota_de_producto', { id: n.id ?? n.nota?.id, archivada: true }));
  // Clonar y editar en lote, con el mismo alcance.
  const deal = (await call('POST', '/records/deal', { props: { dealname: `Ficha conector ${RUN}`, owner_id: vera.id } })).data;
  const copia = ok(await deVera('clonar_registro', { type: 'deal', id: deal.id }));
  assert.equal(copia.name, `Ficha conector ${RUN} (copia)`);
  const lote = ok(await deAna('editar_en_lote', { type: 'deal', ids: [deal.id], props: { description: 'de otra' } }));
  assert.equal(lote.updated, 0);
  assert.equal(lote.failed.length, 1);
  assert.equal(ok(await deVera('editar_en_lote', { type: 'deal', ids: [deal.id, copia.id], props: { description: 'lote' } })).updated, 2);
  // Archivar: administradores y managers, o quien lo creó (borrarPropios.ts): el negocio lo cargó el admin, aunque sea de Vera.
  await igual(await deVera('archivar_registro', { type: 'deal', id: deal.id }), 'DELETE', `/records/deal/${deal.id}`, undefined, vera);
  ok(await admin('archivar_registro', { type: 'deal', id: copia.id }));
  ok(await admin('archivar_registro', { type: 'deal', id: copia.id, restaurar: true }));
});

// Documentos por el conector: editar, enlaces, desactivar y quitar, con los permisos de la pantalla (subir queda en pantalla).
test('conector: documentos completo, con los permisos de la pantalla', async () => {
  const vera = await usuario('vera-docs', { profile: 'comercial' });
  const ana = await usuario('ana-docs', { profile: 'comercial' });
  const lu = await usuario('lu-docs', { profile: 'logistica' });
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const deAna = herramienta(mcpDe(await tokenDe(ana)));
  const deLu = herramienta(mcpDe(await tokenDe(lu)));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };
  const igual = async (r, metodo, ruta, body, u) => {
    const p = await call(metodo, ruta, body, { 'x-dev-user': u.email });
    assert.ok(p.status >= 400, `${ruta}: ${p.status}`);
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, `Error: ${p.data.error}`);
  };
  const fd = new FormData();
  fd.append('archivo', new File([Buffer.from(`%PDF-1.4\n% Conector ${RUN}\n%%EOF`)], `Conector ${RUN}.pdf`, { type: 'application/pdf' }));
  fd.append('nombre', `Doc conector ${RUN}`); fd.append('categoria', 'catalogo'); fd.append('paginas', '3');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd, headers: { 'x-dev-user': vera.email } })).json();
  assert.ok(doc.id, JSON.stringify(doc));
  // Logística no tiene Documentos: el mismo error que en la pantalla.
  await igual(await deLu('documento_visitantes'), 'GET', '/documentos/visitantes', undefined, lu);
  ok(await deVera('documento_visitantes'));
  assert.equal(ok(await deVera('documento_editar', { documento: doc.id, nombre: `Doc conector renombrado ${RUN}` })).nombre, `Doc conector renombrado ${RUN}`);
  const enl = ok(await deVera('crear_enlace_documento', { documento: doc.id, email: `cliente.${RUN}@example.com` }));
  const lista = ok(await deVera('documento_enlaces', { documento: doc.id }));
  const mio = lista.enlaces.find((l) => l.email === `cliente.${RUN}@example.com`);
  assert.ok(mio?.url?.includes('/d/'));
  // Otra vendedora no desactiva un enlace ajeno ni quita el documento.
  await igual(await deAna('desactivar_enlace_documento', { enlace_id: mio.id }), 'DELETE', `/documentos/enlaces/${mio.id}`, undefined, ana);
  await igual(await deAna('documento_editar', { documento: doc.id, quitar: true }), 'DELETE', `/documentos/${doc.id}`, undefined, ana);
  ok(await deVera('desactivar_enlace_documento', { enlace_id: mio.id }));
  ok(await deVera('documento_editar', { documento: doc.id, quitar: true }));
  assert.ok(enl);
});

// Configuración por el conector: solo para mirar y solo administradores.
test('conector: configuración, solo para mirar y solo administradores', async () => {
  const yo = (await call('GET', '/me')).data;
  const vera = await usuario('vera-conf', { profile: 'comercial' });
  const admin = mcpDe(await tokenDe({ id: yo.id, name: 'admin' }));
  const deVera = mcpDe(await tokenDe(vera));
  const nombres = async (m) => (await m('tools/list', {})).tools.map((t) => t.name);
  assert.ok((await nombres(admin)).includes('configuracion'));
  assert.ok(!(await nombres(deVera)).includes('configuracion'));
  assert.equal((await herramienta(deVera)('configuracion', { que: 'usuarios' })).isError, true);
  for (const que of ['integraciones', 'gmail', 'calendario', 'facturacion', 'recorridos', 'usuarios']) {
    const r = await herramienta(admin)('configuracion', { que });
    assert.equal(r.isError, undefined, `${que}: ${r.content?.[0]?.text}`);
  }
  assert.equal((await herramienta(admin)('configuracion', { usuario_id: vera.id })).isError, undefined);
});

// Producción por fechas del PDV en el conector (10/12/2026): creación y entrega, como los botones de la pantalla.
test('conector: producción por fecha de creación y de entrega', async () => {
  const sole = await usuario('sole-fechas', { profile: 'produccion' });
  const deSole = herramienta(mcpDe(await tokenDe(sole)));
  const todos = (await deSole('produccion', { cerrados: true, limite: 200 })).structuredContent;
  assert.equal((await deSole('produccion', { cerrados: true, creado_desde: '2999-01-01' })).structuredContent.total, 0);
  assert.equal((await deSole('produccion', { cerrados: true, entrega_desde: '2999-01-01' })).structuredContent.total, 0);
  const conEntrega = todos.pdvs.find((p) => p.entrega_real);
  if (conEntrega) {
    const dia = conEntrega.entrega_real;
    const r = (await deSole('produccion', { cerrados: true, limite: 200, entrega_desde: dia, entrega_hasta: dia })).structuredContent;
    assert.ok(r.pdvs.some((p) => p.task_id === conEntrega.task_id));
  }
});

// Listos para avanzar (16/12/2026): el filtro `para_avanzar` trae los mismos que marca la pantalla, y van primero.
test('conector: producción, listos para avanzar primero y con su filtro', async () => {
  const sole = await usuario('sole-nuevos', { profile: 'produccion' });
  const deSole = herramienta(mcpDe(await tokenDe(sole)));
  const todos = (await deSole('produccion', { limite: 200 })).structuredContent;
  const marcados = todos.pdvs.filter((p) => p.para_avanzar);
  assert.equal(todos.para_avanzar, marcados.length);
  assert.ok(todos.pdvs.slice(0, marcados.length).every((p) => p.para_avanzar), 'los listos para avanzar, primero');
  const solo = (await deSole('produccion', { para_avanzar: true, limite: 200 })).structuredContent;
  assert.equal(solo.total, marcados.length);
  assert.ok(solo.pdvs.every((p) => p.para_avanzar && p.listo_desde));
});

// El aviso de las próximas entregas (dos días hábiles antes, cronograma.ts): desde Claude, como en la pantalla, solo los
// administradores lo pueden mandar ya.
test('conector: entregas_proximas_avisar, solo administradores', async () => {
  const vera = await usuario('vera-prox', { profile: 'comercial' });
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const admin = herramienta(mcpDe(await tokenDe({ id: (await call('GET', '/me')).data.id, name: 'admin' })));
  const v = await deVera('entregas_proximas_avisar', { hoy: '2026-11-12' });
  assert.equal(v.isError, true);
  assert.equal((await call('POST', '/cronograma/entregas-manana/avisar?hoy=2026-11-12', undefined, { 'x-dev-user': vera.email })).status, 403);
  const a = await admin('entregas_proximas_avisar', { hoy: '2026-11-12' });
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.equal(a.structuredContent.dia, '2026-11-16', 'jueves: lo del lunes');
  // Mirarlo sin avisar, y lo que cambió después de las 16 (avisosEntrega.ts).
  assert.equal((await deVera('entregas_proximas_avisar', { hoy: '2026-11-12', solo_ver: true })).isError, true);
  const ver = await admin('entregas_proximas_avisar', { hoy: '2026-11-12', solo_ver: true });
  assert.equal(ver.structuredContent.avisos, 0);
  assert.ok(Array.isArray(ver.structuredContent.entregas));
  assert.equal((await deVera('entregas_cambios_avisar', {})).isError, true);
  assert.equal(typeof (await admin('entregas_cambios_avisar', {})).structuredContent.avisos, 'number');
});

// Las entregas colgadas (17/12/2026): desde Claude, como en la pantalla, solo los administradores revisan ya lo colgado.
test('conector: entregas_colgadas_avisar, solo administradores', async () => {
  const vera = await usuario('vera-colg', { profile: 'comercial' });
  const deVera = herramienta(mcpDe(await tokenDe(vera)));
  const admin = herramienta(mcpDe(await tokenDe({ id: (await call('GET', '/me')).data.id, name: 'admin' })));
  assert.equal((await deVera('entregas_colgadas_avisar', {})).isError, true);
  const a = await admin('entregas_colgadas_avisar', {});
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.deepEqual(Object.keys(a.structuredContent).sort(), ['listos', 'reavisos', 'recordatorios']);
});
