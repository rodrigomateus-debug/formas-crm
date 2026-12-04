// Puente del conector de Claude a la API de la pantalla (src/worker/mcpPuente.ts): las herramientas que pasan por las
// rutas de api.ts heredan los permisos de perfil y las validaciones, igual que en el Hub (regla del 04/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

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
  // Logística la mira pero no la edita; Ventas no la tiene.
  assert.equal((await deLu('produccion', {})).structuredContent.puede_editar, false);
  await igual(await deLu('produccion_editar', { tarea: `no-existe-${RUN}`, campo: 'estado', valor: 'pdv' }), 'PATCH', `/produccion/no-existe-${RUN}`, { campo: 'estado', valor: 'pdv' }, lu);
  await igual(await deVera('produccion', {}), 'GET', '/produccion', undefined, vera);
  await igual(await deVera('produccion_agregar_pieza', { kit: `k-${RUN}`, nombre: 'Taza' }), 'POST', `/produccion/k-${RUN}/piezas`, { nombre: 'Taza' }, vera);
  // Producción: una tarea que no está da el mismo aviso que la pantalla.
  await igual(await deSole('produccion_editar', { tarea: `no-existe-${RUN}`, campo: 'estado', valor: 'pdv' }), 'PATCH', `/produccion/no-existe-${RUN}`, { campo: 'estado', valor: 'pdv' }, sole);
});
