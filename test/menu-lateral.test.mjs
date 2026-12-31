// Menú lateral a gusto de cada uno (src/worker/menu.ts, MenuLateral.tsx, menuMcp.ts; pedido de Rodrigo del 15/12/2026).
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
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const claves = (grupos, g) => grupos.find((x) => x.clave === g)?.secciones.map((s) => s.clave);

test('menú lateral: cada uno ordena y oculta lo suyo, solo lo que su perfil ve', async () => {
  const vera = await usuario('vera-menu', { profile: 'comercial' });
  const lu = await usuario('lu-menu', { profile: 'logistica' });

  // Como viene: Ventas no tiene Producción ni Entregas; Logística no tiene la parte comercial ni Pedidos.
  const v0 = (await call('GET', '/menu', undefined, como(vera))).data.grupos;
  assert.deepEqual(claves(v0, 'crm'), ['contacts', 'companies', 'deals', 'orders']);
  assert.ok(!claves(v0, 'operaciones').includes('produccion'));
  const l0 = (await call('GET', '/menu', undefined, como(lu))).data.grupos;
  // 17/12/2026: Logística entra a Empresas (solo proveedores e impresores); el resto del grupo CRM, no.
  assert.deepEqual(claves(l0, 'crm'), ['companies'], 'Logística ve Empresas y nada más del grupo CRM');
  assert.ok(claves(l0, 'operaciones').includes('choferes'));
  // 18/12/2026: la pantalla «Proveedores e impresores» en el menú dice solo «Proveedores» (un renglón, como las demás).
  assert.equal(l0.find((g) => g.clave === 'operaciones').secciones.find((s) => s.clave === 'proveedores').nombre, 'Proveedores');

  // Vera ordena y oculta.
  const r = await call('PUT', '/menu/crm', { orden: ['orders', 'deals', 'contacts', 'companies'], ocultos: ['companies'] }, como(vera));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const v1 = (await call('GET', '/menu', undefined, como(vera))).data.grupos;
  assert.deepEqual(claves(v1, 'crm'), ['orders', 'deals', 'contacts', 'companies']);
  assert.equal(v1.find((g) => g.clave === 'crm').secciones.find((s) => s.clave === 'companies').oculta, true);
  assert.deepEqual((await call('GET', '/meta', undefined, como(vera))).data.menu.crm.ocultos, ['companies'], 'viene en /meta para la pantalla');
  // Es solo de ella.
  assert.equal((await call('GET', '/meta', undefined, como(lu))).data.menu.crm, undefined);

  // No puede ordenar ni ocultar lo que su perfil no ve, ni inventar grupos.
  assert.equal((await call('PUT', '/menu/operaciones', { orden: ['produccion', 'cronograma'] }, como(vera))).status, 400);
  assert.equal((await call('PUT', '/menu/crm', { orden: ['orders'] }, como(lu))).status, 400);
  assert.equal((await call('PUT', '/menu/otra', { orden: [] }, como(vera))).status, 400);

  // Volver a como viene.
  assert.equal((await call('DELETE', '/menu/crm', undefined, como(vera))).status, 200);
  const v2 = (await call('GET', '/menu', undefined, como(vera))).data.grupos;
  assert.deepEqual(claves(v2, 'crm'), ['contacts', 'companies', 'deals', 'orders']);
  assert.ok(v2.every((g) => !g.personalizado && g.secciones.every((s) => !s.oculta)));
});

test('menú lateral desde Claude: menu_lateral y menu_lateral_guardar, con los permisos de la pantalla', async () => {
  const vera = await usuario('vera-menu-mcp', { profile: 'comercial' });
  const deVera = mcpDe(await tokenDe(vera));
  const ok = (r) => { assert.equal(r.isError, undefined, r.content?.[0]?.text); return r.structuredContent; };

  assert.deepEqual(claves(ok(await deVera('menu_lateral')).grupos, 'crm'), ['contacts', 'companies', 'deals', 'orders']);
  // Solo ocultos: el orden queda como estaba.
  const g = ok(await deVera('menu_lateral_guardar', { grupo: 'marketing', ocultos: ['documentos'] })).grupos;
  assert.equal(g.find((x) => x.clave === 'marketing').secciones.find((s) => s.clave === 'documentos').oculta, true);
  assert.equal((await call('GET', '/meta', undefined, como(vera))).data.menu.marketing.ocultos[0], 'documentos', 'lo mismo que ve la pantalla');
  // Lo que la pantalla no deja, Claude tampoco (mismo mensaje).
  const no = await deVera('menu_lateral_guardar', { grupo: 'operaciones', ocultos: ['produccion'] });
  const p = await call('PUT', '/menu/operaciones', { ocultos: ['produccion'] }, como(vera));
  assert.equal(no.isError, true);
  assert.equal(no.content[0].text, `Error: ${p.data.error}`);
  // Volver todo a como viene.
  const t = ok(await deVera('menu_lateral_guardar', { volver_a_como_viene: true })).grupos;
  assert.ok(t.every((x) => !x.personalizado));
  assert.deepEqual((await call('GET', '/meta', undefined, como(vera))).data.menu, {});
});

// 21/12/2026: Email marketing (antes «Marketing», en CRM) y Documentos (antes en Recursos) pasan al grupo Marketing.
test('grupo Marketing: Email marketing y Documentos, cada perfil ve lo mismo que antes', async () => {
  const grupos = async (nombre, extra) => (await call('GET', '/menu', undefined, como(await usuario(nombre, extra)))).data.grupos;
  const admin = await grupos('ada-mk', { role: 'admin' });
  assert.deepEqual(admin.map((g) => g.nombre), ['CRM', 'Marketing', 'Operaciones', 'Recursos', 'Reportes']);
  assert.deepEqual(admin.find((g) => g.clave === 'marketing').secciones.map((s) => [s.nombre, s.ruta]), [['Email marketing', '/marketing'], ['Secuencias', '/secuencias'], ['Documentos', '/documentos']]);
  assert.deepEqual(claves(admin, 'recursos'), ['productos']);
  assert.deepEqual(claves(await grupos('eva-mk', { profile: 'marketing' }), 'marketing'), ['marketing', 'secuencias', 'documentos']);
  // Ventas y Back office: el grupo con Secuencias y Documentos. Producción y Logística: ni el título.
  for (const profile of ['comercial', 'backoffice']) assert.deepEqual(claves(await grupos(`${profile}-mk`, { profile }), 'marketing'), ['secuencias', 'documentos'], profile);
  for (const profile of ['produccion', 'logistica']) assert.equal(claves(await grupos(`${profile}-mk`, { profile }), 'marketing'), undefined, profile);
});

test('lo que cada uno guardó antes del grupo Marketing sigue valiendo', async () => {
  const u = await usuario('ana-mk', { role: 'admin' });
  const o = await usuario('oli-mk', { profile: 'comercial' });
  // Como quedaba guardado antes del cambio: directo en la base, porque la API ya no deja guardar una sección en el grupo viejo.
  const viejo = JSON.stringify({ crm: { orden: ['marketing', 'orders', 'deals', 'contacts', 'companies'], ocultos: ['marketing', 'companies'] }, recursos: { orden: ['documentos', 'productos'], ocultos: ['documentos'] } });
  const viejoO = JSON.stringify({ recursos: { orden: ['documentos', 'productos'], ocultos: [] } });
  const sql = `INSERT INTO menu_usuario (user_id, config, updated_at) VALUES (${u.id}, '${viejo}', '2026-12-20'), (${o.id}, '${viejoO}', '2026-12-20')`;
  enLaBase(sql);

  const esperado = { crm: { orden: ['orders', 'deals', 'contacts', 'companies'], ocultos: ['companies'] }, marketing: { orden: [], ocultos: ['marketing', 'documentos'] } };
  assert.deepEqual((await call('GET', '/meta', undefined, como(u))).data.menu, esperado, 'lo que lee la pantalla');
  const g = (await call('GET', '/menu', undefined, como(u))).data.grupos;
  assert.deepEqual(claves(g, 'crm'), ['orders', 'deals', 'contacts', 'companies']);
  // Secuencias llegó después (22/12/2026): nadie la había ocultado, así que se ve.
  assert.deepEqual(g.find((x) => x.clave === 'marketing').secciones.filter((s) => s.oculta).map((s) => s.clave).sort(), ['documentos', 'marketing'], 'lo oculto sigue oculto');
  // Solo había cambiado el orden de Recursos, que ahora tiene una sola sección: queda como viene.
  assert.deepEqual((await call('GET', '/meta', undefined, como(o))).data.menu, {});

  // Mostrar Documentos otra vez: lo guardado viejo no lo vuelve a esconder.
  assert.equal((await call('PUT', '/menu/marketing', { orden: ['documentos', 'marketing'], ocultos: ['marketing'] }, como(u))).status, 200);
  assert.deepEqual((await call('GET', '/meta', undefined, como(u))).data.menu, { crm: esperado.crm, marketing: { orden: ['documentos', 'marketing'], ocultos: ['marketing'] } });
  assert.equal((await call('DELETE', '/menu/marketing', undefined, como(u))).status, 200);
  assert.deepEqual((await call('GET', '/meta', undefined, como(u))).data.menu, { crm: esperado.crm });
});

// 31/12/2026: la barra achicada a solo los íconos, guardada por usuario al lado del orden y lo oculto (menu.ts, menuIconos.css).
test('solo íconos: lo elige cada uno, desde la pantalla o Claude, y no se pisa con el orden de los grupos', async () => {
  const vera = await usuario('vera-iconos', { profile: 'comercial', role: 'viewer' });   // «Solo mira» también: no toca datos
  const lu = await usuario('lu-iconos', { profile: 'logistica' });
  const meta = async (u) => { const { menu, menu_solo_iconos } = (await call('GET', '/meta', undefined, como(u))).data; return { menu, menu_solo_iconos }; };
  assert.deepEqual(await meta(vera), { menu: {}, menu_solo_iconos: false }, 'como viene, con los nombres');

  assert.equal((await call('PUT', '/menu', { solo_iconos: true }, como(vera))).status, 200);
  assert.deepEqual(await meta(vera), { menu: {}, menu_solo_iconos: true }, 'no aparece como un grupo más');
  assert.equal((await meta(lu)).menu_solo_iconos, false, 'es solo de ella');
  for (const b of [{}, { solo_iconos: 'si' }, null]) assert.equal((await call('PUT', '/menu', b, como(vera))).status, 400, JSON.stringify(b));

  // Ordenar, ocultar y volver a como viene no la agrandan; achicarla no toca el orden.
  const crm = { orden: ['orders', 'contacts'], ocultos: ['companies'] };
  assert.equal((await call('PUT', '/menu/crm', crm, como(vera))).status, 200);
  assert.deepEqual(await meta(vera), { menu: { crm }, menu_solo_iconos: true });
  assert.equal((await call('PUT', '/menu', { solo_iconos: false }, como(vera))).status, 200);
  assert.deepEqual(await meta(vera), { menu: { crm }, menu_solo_iconos: false });

  // «Solo mira» no cambia nada desde Claude, tampoco esto: lo prueba alguien que sí carga.
  assert.equal((await call('PATCH', `/users/${vera.id}`, { role: 'member' })).status, 200);
  const deVera = mcpDe(await tokenDe(vera));
  const r = (await deVera('menu_lateral_guardar', { solo_iconos: true })).structuredContent;
  assert.equal(r.solo_iconos, true);
  assert.deepEqual(await meta(vera), { menu: { crm }, menu_solo_iconos: true }, 'desde Claude, lo mismo');
  const todo = (await deVera('menu_lateral_guardar', { volver_a_como_viene: true })).structuredContent;
  assert.equal(todo.solo_iconos, true);
  assert.deepEqual(await meta(vera), { menu: {}, menu_solo_iconos: true });
  // Las dos cosas juntas.
  const j = (await deVera('menu_lateral_guardar', { solo_iconos: false, grupo: 'crm', ocultos: ['deals'] })).structuredContent;
  assert.equal(j.solo_iconos, false);
  assert.deepEqual((await meta(vera)).menu.crm.ocultos, ['deals']);
  assert.equal((await deVera('menu_lateral')).structuredContent.solo_iconos, false);
});
