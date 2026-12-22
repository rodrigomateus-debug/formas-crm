// Salud del Hub, parte 2: chequeos de datos (src/worker/chequeos.ts, saludMcp.ts; pedido de Rodrigo del 17/12/2026).
// Los arreglos de datos nunca son automáticos: solo con «Arreglar» de un administrador.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString())[0].results;
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const empresa = async (nombre, props = {}) => (await call('POST', '/records/company', { props: { name: nombre, ...props } })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const chequeo = (lista, clave) => lista.find((c) => c.clave === clave);
const PEDIDO_FALSO = 900_000_000 + Math.floor(Math.random() * 1_000_000);

after(() => {
  // Lo que se cargó a mano en Producción no queda para las otras pruebas.
  sql(`DELETE FROM produccion WHERE task_id LIKE 'salud-${RUN}-%'`);
});

test('chequeos de datos: encuentran lo que quedó mal y solo se arregla con «Arreglar» de un administrador', async () => {
  // Una empresa combinada en otra, con una opción de impresor y un contacto que siguen apuntando a la vieja.
  const queda = await empresa(`IMPRENTA QUEDA ${RUN}`);
  const sale = await empresa(`IMPRENTA SALE ${RUN}`);
  const contacto = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Salud', lastname: RUN, email: `salud.${RUN}@ejemplo.com` } })).data;
  sql(`UPDATE records SET archived = 1, merged_into = ${queda.id} WHERE id = ${sale.id}`);
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada, company_id) VALUES ('impresor', 'salud-comb-${RUN}', 'IMPRENTA SALE ${RUN}', 960, 1, ${sale.id})`);
  sql(`INSERT INTO associations (from_type, from_id, to_type, to_id) VALUES ('contact', ${contacto.id}, 'company', ${sale.id}), ('company', ${sale.id}, 'contact', ${contacto.id})`);
  // Una empresa archivada (sin combinar) con su opción de proveedor.
  const archivada = await empresa(`PROVEEDOR ARCHIVADO ${RUN}`);
  sql(`UPDATE records SET archived = 1 WHERE id = ${archivada.id}`);
  sql(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden, vinculada, company_id) VALUES ('proveedor', 'salud-arch-${RUN}', 'PROVEEDOR ARCHIVADO ${RUN}', 961, 1, ${archivada.id})`);
  // Un subartículo sin su artículo y un PDV dos veces.
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, npdv, kit_task) VALUES
    ('salud-${RUN}-pieza', 'salud-${RUN}-pdv1', 0, ${PEDIDO_FALSO}, 'Pieza suelta ${RUN}', '77001', 'salud-${RUN}-no-existe'),
    ('salud-${RUN}-pdv1', 'salud-${RUN}-pdv1', 1, ${PEDIDO_FALSO}, 'PDV', '77001', NULL),
    ('salud-${RUN}-pdv2', 'salud-${RUN}-pdv2', 1, ${PEDIDO_FALSO}, 'PDV', '77001', NULL)`);
  // Dos empresas activas con el mismo CUIT (escrito distinto).
  const cuit = String(Date.now()).slice(-11).padStart(11, '3');
  const c1 = await empresa(`MISMO CUIT A ${RUN}`, { cuit });
  const c2 = await empresa(`MISMO CUIT B ${RUN}`, { cuit: `${cuit.slice(0, 2)}-${cuit.slice(2, 10)}-${cuit.slice(10)}` });

  const vera = await usuario('vera-chequeos', { profile: 'comercial' });
  assert.equal((await call('GET', '/salud/chequeos', undefined, como(vera))).status, 403);
  assert.equal((await call('POST', '/salud/chequeos/correr', undefined, como(vera))).status, 403);

  const r = await call('POST', '/salud/chequeos/correr');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const l = r.data.chequeos;
  const tiene = (clave, texto) => {
    const c = chequeo(l, clave);
    assert.ok(c.cantidad >= 1, `${clave}: ${JSON.stringify(c)}`);
    assert.ok(c.desde, `${clave} dice desde cuándo`);
    // Los ejemplos son hasta 10: si hay muchos de otras pruebas, puede no estar el nuestro.
    if (c.cantidad <= 10) assert.ok(c.muestra.some((m) => m.texto.includes(texto)), `${clave} muestra ${texto}`);
  };
  tiene('opciones_empresa_combinada', `IMPRENTA SALE ${RUN}`);
  tiene('opciones_empresa_archivada', `PROVEEDOR ARCHIVADO ${RUN}`);
  tiene('subarticulos_sin_articulo', `Pieza suelta ${RUN}`);
  tiene('pdv_repetido', 'PDV 77001');
  tiene('cuit_repetido', `MISMO CUIT A ${RUN}`);
  tiene('asociaciones_a_combinados', `IMPRENTA SALE ${RUN}`);
  assert.equal(chequeo(l, 'opciones_empresa_archivada').arreglo, null, 'lo dudoso no tiene arreglo automático');
  assert.ok(chequeo(l, 'opciones_empresa_combinada').arreglo);

  // Correr otra vez enseguida, no (no cargar la base).
  assert.equal((await call('POST', '/salud/chequeos/correr', undefined, { 'x-probar-pausa': '1' })).status, 429);

  // Nada se arregló solo.
  assert.equal(sql(`SELECT company_id FROM produccion_opciones WHERE option_id = 'salud-comb-${RUN}'`)[0].company_id, sale.id);

  // Arreglar: la comercial no; lo dudoso tampoco; el administrador sí.
  assert.equal((await call('POST', '/salud/chequeos/opciones_empresa_combinada/arreglar', undefined, como(vera))).status, 403);
  assert.equal((await call('POST', '/salud/chequeos/opciones_empresa_archivada/arreglar')).status, 400);
  assert.equal((await call('POST', '/salud/chequeos/no_existe/arreglar')).status, 404);
  const a = await call('POST', '/salud/chequeos/opciones_empresa_combinada/arreglar');
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.ok(a.data.arreglados >= 1);
  assert.equal(a.data.quedan, 0);
  assert.equal(sql(`SELECT company_id FROM produccion_opciones WHERE option_id = 'salud-comb-${RUN}'`)[0].company_id, queda.id);
  const despues = chequeo(a.data.chequeos, 'opciones_empresa_combinada');
  assert.equal(despues.cantidad, 0);
  assert.equal(despues.desde, null);
  assert.ok(despues.arreglado_at);

  // Las asociaciones pasan a la empresa que quedó.
  const b = await call('POST', '/salud/chequeos/asociaciones_a_combinados/arreglar');
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.equal(b.data.quedan, 0);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM associations WHERE from_id = ${contacto.id} AND to_id = ${queda.id}`)[0].n, 1);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM associations WHERE from_id = ${sale.id} OR to_id = ${sale.id}`)[0].n, 0);

  // Lo de esta prueba no queda para las otras.
  sql(`UPDATE records SET archived = 1 WHERE id IN (${c1.id}, ${c2.id})`);
  sql(`DELETE FROM produccion_opciones WHERE option_id IN ('salud-comb-${RUN}', 'salud-arch-${RUN}')`);
});

test('chequeos desde Claude: salud_chequeos y salud_chequeo_arreglar, solo administradores', async () => {
  const admin = await usuario('admin-chequeos', { role: 'admin' });
  const vera = await usuario('vera-chequeos-mcp', { profile: 'comercial' });
  const deAdmin = mcpDe(await tokenDe(admin));
  const l = await deAdmin('tools/call', { name: 'salud_chequeos', arguments: {} });
  assert.equal(l.isError, undefined, l.content?.[0]?.text);
  assert.ok(chequeo(l.structuredContent.chequeos, 'pdv_repetido'), 'lo mismo que la pantalla');
  const a = await deAdmin('tools/call', { name: 'salud_chequeo_arreglar', arguments: { clave: 'opciones_empresa_combinada' } });
  assert.equal(a.isError, undefined, a.content?.[0]?.text);
  assert.equal(a.structuredContent.quedan, 0);
  const no = await deAdmin('tools/call', { name: 'salud_chequeo_arreglar', arguments: { clave: 'cuit_repetido' } });
  assert.equal(no.isError, true, 'lo dudoso tampoco desde Claude');

  const deVera = mcpDe(await tokenDe(vera));
  const tools = (await deVera('tools/list', {})).tools.map((t) => t.name);
  assert.ok(!tools.includes('salud_chequeos') && !tools.includes('salud_chequeo_arreglar'));
});
