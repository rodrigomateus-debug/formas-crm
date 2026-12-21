// «Propietarios anteriores» de contactos y empresas (pedido de Rodrigo del 17/12/2026; src/worker/propietarios.ts y
// propietariosCalc.ts, docs/PROPIETARIOS_ANTERIORES.md). Las cuentas se prueban solas; lo demás, con el CRM corriendo
// (npm run dev): la propiedad, su filtro propio (que no se mezcla con «Propietario»), los permisos y el conector.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { MIN_DIAS, tramosPropietarios, valorPropiedad } from '../src/worker/propietariosCalc.ts';

const DIA = 86_400_000;
const hace = (dias) => new Date(Date.parse('2026-12-17T12:00:00Z') - dias * DIA).toISOString();
const cambio = (de, a, dias) => ({ old_value: de == null ? null : String(de), new_value: a == null ? null : String(a), changed_at: hace(dias) });

test('cuentas: entra quien lo tuvo un mes o más, sumando sus veces; el de hoy y los errores de tipeo no', () => {
  // Alta con Ana hace 200 días → Beto por error 1 hora → Ana otra vez → Caro hace 100 días → Dani hace 10 días.
  const r = tramosPropietarios(hace(200), 4, [
    cambio(null, 1, 200), cambio(1, 2, 150), { ...cambio(2, 1, 150), changed_at: new Date(Date.parse(hace(150)) + 3_600_000).toISOString() },
    cambio(1, 3, 100), cambio(3, 4, 10),
  ]);
  assert.deepEqual(r.anteriores.map((t) => t.user_id), [3, 1], 'del más reciente al más viejo, sin Beto (una hora) ni Dani (hoy)');
  assert.equal(r.anteriores.find((t) => t.user_id === 1).veces, 2);
  assert.ok(r.anteriores.find((t) => t.user_id === 1).dias >= 99, 'Ana suma sus dos veces');
  assert.deepEqual(r.todos.filter((t) => t.dias < MIN_DIAS).map((t) => t.user_id), [2], 'Beto queda de paso');
  assert.equal(valorPropiedad(r.anteriores), '3;1');
});

test('cuentas: lo que vino de HubSpot sin historial cuenta desde la creación', () => {
  // Creado en HubSpot hace 2 años, sin cambios anotados hasta que en el Hub pasó de Eli (7) a Fede (8) hace 5 días.
  const r = tramosPropietarios(hace(730), 8, [cambio(7, 8, 5)]);
  assert.deepEqual(r.anteriores.map((t) => [t.user_id, t.dias]), [[7, 725]]);
  // Sin cambios no hay anteriores; quitar el propietario deja al último como anterior si lo tuvo un mes.
  assert.deepEqual(tramosPropietarios(hace(730), 7, []).anteriores, []);
  assert.deepEqual(tramosPropietarios(hace(90), null, [cambio(null, 7, 90), cambio(7, null, 1)]).anteriores.map((t) => t.user_id), [7]);
  // Un cambio de menos de un mes y vuelta al mismo: nadie.
  assert.deepEqual(tramosPropietarios(hace(40), 7, [cambio(null, 7, 40), cambio(7, 9, 20), cambio(9, 7, 5)]).anteriores, []);
});

// ---------- Con el CRM corriendo ----------

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => {
  const r = await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const buscar = (type, filters, headers) => call('POST', `/records/${type}/search`, { filters, limit: 200 }, headers);

test('propiedad, filtro propio aparte de «Propietario», permisos y conector', async () => {
  const ana = await usuario('ana-ant');
  const beto = await usuario('beto-ant');
  const caro = await usuario('caro-ant');
  // Una empresa de Ana; pasa a Beto. Se corre la fecha del cambio dos meses atrás (como si Ana la hubiera tenido 2 meses).
  const emp = (await call('POST', '/records/company', { props: { name: `Empresa Anteriores ${RUN}`, owner_id: ana.id } })).data;
  assert.ok(emp?.id, JSON.stringify(emp));
  sql(`UPDATE records SET created_at = '${hace(90)}' WHERE id = ${emp.id}`);
  sql(`UPDATE changes SET changed_at = '${hace(90)}' WHERE record_id = ${emp.id} AND prop = 'owner_id'`);
  const r1 = await call('PATCH', `/records/company/${emp.id}`, { props: { owner_id: beto.id } });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal(r1.data.props.propietarios_anteriores, String(ana.id), 'Ana queda como propietaria anterior en el momento');

  // Beto la pasa a Caro por error y la vuelve a tomar enseguida: Caro no entra (menos de un mes).
  await call('PATCH', `/records/company/${emp.id}`, { props: { owner_id: caro.id } });
  const r2 = await call('PATCH', `/records/company/${emp.id}`, { props: { owner_id: beto.id } });
  assert.equal(r2.data.props.propietarios_anteriores, String(ana.id));

  // Filtro propio: con Ana, está; con «Propietario» = Ana, no (y con Propietario = Beto, sí).
  const ids = (r) => r.data.results.map((x) => x.id);
  assert.ok(ids(await buscar('company', [{ prop: 'propietarios_anteriores', op: 'in', values: [String(ana.id)] }])).includes(emp.id));
  assert.ok(!ids(await buscar('company', [{ prop: 'propietarios_anteriores', op: 'in', values: [String(caro.id)] }])).includes(emp.id));
  assert.ok(!ids(await buscar('company', [{ prop: 'owner_id', op: 'in', values: [String(ana.id)] }])).includes(emp.id), 'no sale en el filtro de Propietario');
  assert.ok(ids(await buscar('company', [{ prop: 'owner_id', op: 'in', values: [String(beto.id)] }])).includes(emp.id));
  assert.ok(!ids(await buscar('company', [{ prop: 'propietarios_anteriores', op: 'not_in', values: [String(ana.id)] }])).includes(emp.id));
  assert.ok(ids(await buscar('company', [{ prop: 'propietarios_anteriores', op: 'known' }])).includes(emp.id));
  // «Yo» = Ana mirando con su usuario: la ve en sus anteriores… si la puede ver. Una vendedora no ve lo de otra por haberlo tenido.
  const deAna = { 'x-dev-user': ana.email };
  assert.ok(!ids(await buscar('company', [{ prop: 'propietarios_anteriores', op: 'in', values: ['me'] }], deAna)).includes(emp.id), 'tenerlo antes no da permiso para verlo');
  assert.equal((await call('GET', `/records/company/${emp.id}/propietarios-anteriores`, undefined, deAna)).status, 403);
  // Se ordena por la columna sin error.
  const orden = await call('POST', '/records/company/search', { sort: 'propietarios_anteriores', dir: 'asc', limit: 5 });
  assert.equal(orden.status, 200, JSON.stringify(orden.data));

  // Detalle para la ficha y el conector: Ana ~90 días, Caro de paso.
  const det = await call('GET', `/records/company/${emp.id}/propietarios-anteriores`);
  assert.equal(det.status, 200, JSON.stringify(det.data));
  assert.deepEqual(det.data.anteriores.map((t) => t.user_id), [ana.id]);
  assert.ok(det.data.anteriores[0].dias >= 89);
  assert.deepEqual(det.data.de_paso.map((t) => t.user_id), [caro.id]);
  const admin = herramienta(await tokenDe({ id: (await call('GET', '/me')).data.id, name: 'admin' }));
  const porClaude = await admin('propietarios_anteriores', { type: 'company', id: emp.id });
  assert.equal(porClaude.isError, undefined, porClaude.content?.[0]?.text);
  assert.deepEqual(porClaude.structuredContent.anteriores.map((t) => t.user_id), [ana.id]);
  const deAnaClaude = herramienta(await tokenDe(ana));
  assert.equal((await deAnaClaude('propietarios_anteriores', { type: 'company', id: emp.id })).isError, true, 'por Claude, el mismo permiso que en la pantalla');
  const busq = await admin('search_records', { object_type: 'company', filters: [{ prop: 'propietarios_anteriores', op: 'in', values: [String(ana.id)] }], limit: 200 });
  assert.ok(busq.structuredContent.results.some((x) => x.id === emp.id));
  // Nadie la edita: un PATCH con la propiedad no la cambia.
  await call('PATCH', `/records/company/${emp.id}`, { props: { propietarios_anteriores: String(caro.id) } });
  assert.equal((await call('GET', `/records/company/${emp.id}`)).data.record.props.propietarios_anteriores, String(ana.id));
});

test('eliminar un usuario y pasar sus registros: queda como propietario anterior', async () => {
  const eli = await usuario('eli-ant');
  const fede = await usuario('fede-ant');
  const c = (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Contacto', lastname: `Anterior ${RUN}`, email: `ant.${RUN}@ejemplo.com`, owner_id: eli.id } })).data;
  assert.ok(c?.id, JSON.stringify(c));
  sql(`UPDATE records SET created_at = '${hace(60)}' WHERE id = ${c.id}`);
  sql(`UPDATE changes SET changed_at = '${hace(60)}' WHERE record_id = ${c.id} AND prop = 'owner_id'`);
  const del = await call('DELETE', `/users/${eli.id}`, { reasignar_a: fede.id });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  // La primera tanda de la cola se calcula al eliminar (el resto, si tenía muchos, lo sigue el cron).
  const props = (await call('GET', `/records/contact/${c.id}`)).data.record.props;
  assert.equal(props.owner_id, fede.id);
  assert.equal(props.propietarios_anteriores, String(eli.id));
});
