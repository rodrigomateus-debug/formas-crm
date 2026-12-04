// Puente del conector de Claude a la API de la pantalla (src/worker/mcpPuente.ts): las herramientas que pasan por las
// rutas de api.ts heredan los permisos de perfil y las validaciones, igual que en el Hub (regla del 04/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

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

// PR 1 del plan: pedidos y facturación por el conector, con los permisos de la pantalla (facturacion.ts, direcciones.ts).
test('conector: detalle del pedido, pedir factura y direcciones, como en la pantalla', async () => {
  const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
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

    // La vendedora no pide facturas (como en la pantalla); el back office sí.
    const noMili = await deMili('facturar_pedido', { accion: 'pedir', pedido: pedido.id });
    const noMiliPantalla = await call('POST', `/records/order/${pedido.id}/facturacion`, {}, { 'x-dev-user': mili.email });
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
