// Proveedores e impresores (17/12/2026): un solo nombre, el de la empresa, y el «Mail para Producción» de la empresa, que
// es a donde va el mail al impresor. Por la pantalla y por el conector, con los mismos perfiles. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const opcion = async (id) => (await call('GET', '/produccion/opciones')).data.opciones.find((o) => o.option_id === id);

test('proveedor o impresor: se llama como su empresa y el mail al impresor va a su «Mail para Producción»', async (t) => {
  const cfgAntes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await call('PUT', '/produccion/config', { replica_clickup: false });

  // Nuevo desde Producción con un nombre corto: queda con el de la empresa que ya estaba.
  const empresa = (await call('POST', '/records/company', { props: { name: `Serigrafía Ejemplo ${RUN} (Mad)`, tipo_de_relacion: 'impresor' } })).data;
  const OP = `imp-nm-${RUN}`;
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada, company_id) VALUES ('impresor', '${OP}', 'MAD ${RUN}', 990, 1, ${empresa.id})`);
  sql(`UPDATE produccion_opciones SET nombre_origen = nombre WHERE option_id = '${OP}'`);
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, nombre, estado, impresor) VALUES ('pdv-nm-${RUN}', 'pdv-nm-${RUN}', 1, 'PDV', 'pdv', NULL), ('art-nm-${RUN}', 'pdv-nm-${RUN}', 0, 'Remera', 'en el impresor', '${OP}')`);

  // Al cambiarle el nombre a la empresa, la opción pasa a llamarse igual.
  await call('PATCH', `/records/company/${empresa.id}`, { props: { name: `Mad Serigrafía ${RUN}` } });
  assert.equal((await opcion(OP)).nombre, `Mad Serigrafía ${RUN}`);

  // Si alguien lo vuelve a escribir con el nombre de antes, es el mismo (no se crea otro).
  const otraVez = await call('POST', '/produccion/opciones', { campo: 'impresor', nombre: `MAD ${RUN}` });
  assert.equal(otraVez.data.nueva, false, JSON.stringify(otraVez.data));
  assert.equal(otraVez.data.opcion.option_id, OP);
  // Sin «Mail para Producción»: va a su contacto (como antes).
  const contacto = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Ana', lastname: RUN, email: `ana.${RUN}@ejemplo.com` }, associations: [empresa.id] })).data;
  assert.ok(contacto.id);
  assert.equal((await opcion(OP)).mail, `ana.${RUN}@ejemplo.com`);
  assert.equal((await call('GET', `/produccion/art-nm-${RUN}/borrador-impresor`)).data.para, `ana.${RUN}@ejemplo.com`);

  // Perfiles: Ventas no lo cambia; Producción sí (aunque la empresa no sea suya), y el mail al impresor va ahí.
  const vera = await usuario('vera-mail', { profile: 'comercial' });
  const sole = await usuario('sole-mail', { profile: 'produccion' });
  assert.equal((await call('PUT', '/produccion/opciones/mail', { company_id: empresa.id, mail: 'x@y.com' }, { 'x-dev-user': vera.email })).status, 403);
  assert.equal((await call('PUT', '/produccion/opciones/mail', { company_id: empresa.id, mail: 'no es un mail' }, { 'x-dev-user': sole.email })).status, 400);
  const r = await call('PUT', '/produccion/opciones/mail', { company_id: empresa.id, mail: ` Pedidos.${RUN}@Ejemplo.com ` }, { 'x-dev-user': sole.email });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await opcion(OP)).mail_produccion, `pedidos.${RUN}@ejemplo.com`);
  assert.equal((await call('GET', `/produccion/art-nm-${RUN}/borrador-impresor`)).data.para, `pedidos.${RUN}@ejemplo.com`);
  const ficha = (await call('GET', `/records/company/${empresa.id}`)).data;
  assert.equal((ficha.record ?? ficha).props.mail_produccion, `pedidos.${RUN}@ejemplo.com`, 'queda en la empresa');
  // Una empresa que no es proveedor ni impresor de Producción: no.
  const otra = (await call('POST', '/records/company', { props: { name: `Cliente ${RUN}` } })).data;
  assert.equal((await call('PUT', '/produccion/opciones/mail', { company_id: otra.id, mail: 'a@b.com' }, { 'x-dev-user': sole.email })).status, 404);

  // Conector: lo mismo, con el mismo perfil; vacío lo saca y vuelve al contacto.
  const mcp = mcpDe(await tokenDe(sole));
  const m = await mcp('produccion_mail_proveedor', { company_id: empresa.id, mail: '' });
  assert.ok(!m.isError, m.content?.[0]?.text);
  assert.equal((await opcion(OP)).mail_produccion, null);
  assert.equal((await opcion(OP)).mail, `ana.${RUN}@ejemplo.com`);
  const noVera = await mcpDe(await tokenDe(vera))('produccion_mail_proveedor', { company_id: empresa.id, mail: 'x@y.com' });
  assert.ok(noVera.isError);
});
