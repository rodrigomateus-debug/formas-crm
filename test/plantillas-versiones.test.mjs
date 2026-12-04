// Email marketing, parte 4.6: mostrar bloques según los datos del contacto, ver el mail como un contacto real y el
// historial de versiones de las plantillas (también desde Claude).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;

test('condiciones: se validan y cada contacto ve lo suyo', async () => {
  const eva = await usuario('eva-cond', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const base = { asunto: 'Hola', preheader: 'x' };
  const mal = async (si) => (await call('POST', '/marketing/plantillas/vista-previa', { ...base, bloques: [{ tipo: 'texto', texto: 'Hola', si }] }, E)).data.errores.join(' ');
  assert.match(await mal({ campo: 'edad', op: 'tiene' }), /condición/);
  assert.match(await mal({ campo: 'empresa', op: 'es', valor: 'x' }), /tiene/);
  assert.match(await mal({ campo: 'base', op: 'tiene' }), /«es» o «no es»/);
  assert.match(await mal({ campo: 'base', op: 'es', valor: 'vip' }), /no existe/);

  const bloques = [
    { tipo: 'titulo', texto: 'Para todos' },
    { tipo: 'texto', texto: `Con empresa ${RUN}`, si: { campo: 'empresa', op: 'tiene' } },
    { tipo: 'seccion', si: { campo: 'base', op: 'es', valor: 'cliente' }, columnas: [{ bloques: [{ tipo: 'texto', texto: `Solo clientes ${RUN}` }] }] },
    { tipo: 'seccion', columnas: [{ bloques: [{ tipo: 'texto', texto: `Sin empresa ${RUN}`, si: { campo: 'empresa', op: 'no_tiene' } }] }] },
  ];
  // Con ejemplo se ve todo (para revisarlo) y dice qué tiene condición.
  let v = (await call('POST', '/marketing/plantillas/vista-previa', { ...base, bloques }, E)).data;
  assert.deepEqual(v.errores, []);
  for (const t of ['Con empresa', 'Solo clientes', 'Sin empresa']) assert.match(v.html, new RegExp(`${t} ${RUN}`));
  assert.equal(v.condiciones.length, 3);
  assert.equal(v.condiciones[0].condicion, 'Solo si tiene empresa');
  assert.equal(v.condiciones[1].condicion, 'Solo si la base del permiso es «Es cliente»');
  // Sin datos: no tiene empresa ni base.
  v = (await call('POST', '/marketing/plantillas/vista-previa', { ...base, bloques, ver: 'vacio' }, E)).data;
  assert.doesNotMatch(v.html, /Con empresa|Solo clientes/);
  assert.match(v.html, new RegExp(`Sin empresa ${RUN}`));
  assert.doesNotMatch(v.texto, /Con empresa/, 'tampoco en el texto plano');
  assert.equal(v.ocultos, 2);

  // Un contacto real con empresa.
  const emp = (await call('POST', '/records/company', { props: { name: `Empresa ${RUN}`, domain: `empresa-${RUN}.com.ar` } })).data;
  const ct = (await call('POST', '/records/contact', { props: { firstname: 'Ana', lastname: 'Test', email: `ana.${RUN}@empresa-${RUN}.com.ar`, origen_del_contacto: 'Contacto por Whatsapp' } })).data;
  await call('POST', '/associations', { from_id: ct.id, to_id: emp.id });
  v = (await call('POST', '/marketing/plantillas/vista-previa', { ...base, bloques, contact_id: ct.id }, E)).data;
  assert.equal(v.datos.empresa, `Empresa ${RUN}`);
  assert.match(v.html, new RegExp(`Con empresa ${RUN}`));
  assert.doesNotMatch(v.html, /Sin empresa|Solo clientes/);
  assert.equal(v.ocultos, 2);
});

test('historial: cada guardado deja una versión y se puede volver', async () => {
  const eva = await usuario('eva-vers', { perfiles: ['marketing'] });
  const E = { 'x-dev-user': eva.email };
  const sol = await usuario('sol-vers', { perfiles: ['marketing'], role: 'viewer' });
  const pepe = await usuario('pepe-vers', { perfiles: ['comercial'] });
  const p = { nombre: `Vers ${RUN}`, asunto: 'Primer asunto', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Uno' }] };
  const pl = (await call('POST', '/marketing/plantillas', p, E)).data;
  await call('PUT', `/marketing/plantillas/${pl.id}`, { ...p, asunto: 'Segundo asunto' }, E);
  await call('PUT', `/marketing/plantillas/${pl.id}`, { ...p, asunto: 'Segundo asunto' }, E); // igual: no suma versión
  await call('PUT', `/marketing/plantillas/${pl.id}`, { ...p, asunto: 'Segundo asunto', bloques: [...p.bloques, { tipo: 'texto', texto: 'Dos' }] }, E);
  let r = await call('GET', `/marketing/plantillas/${pl.id}/versiones`, undefined, E);
  assert.equal(r.status, 200);
  const vs = r.data.versiones;
  assert.equal(vs.length, 3);
  assert.equal(vs[0].actual, true);
  assert.equal(vs[0].numero, 3);
  assert.match(vs[0].cambios, /contenido \(sumó 1 fila\)/);
  assert.equal(vs[1].cambios, 'Cambió asunto');
  assert.equal(vs[2].cambios, 'Primera versión');
  assert.equal(vs[0].quien, eva.name);

  const primera = (await call('GET', `/marketing/plantillas/${pl.id}/versiones/${vs[2].id}`, undefined, E)).data;
  assert.equal(primera.asunto, 'Primer asunto');
  assert.equal(primera.bloques.length, 1);

  assert.equal((await call('GET', `/marketing/plantillas/${pl.id}/versiones`, undefined, { 'x-dev-user': sol.email })).status, 200, 'Solo mira lo ve');
  assert.equal((await call('POST', `/marketing/plantillas/${pl.id}/versiones/${vs[2].id}/restaurar`, undefined, { 'x-dev-user': sol.email })).status, 403);
  assert.equal((await call('GET', `/marketing/plantillas/${pl.id}/versiones`, undefined, { 'x-dev-user': pepe.email })).status, 403);
  assert.equal((await call('GET', `/marketing/plantillas/${pl.id}/versiones/999999`, undefined, E)).status, 404);

  r = await call('POST', `/marketing/plantillas/${pl.id}/versiones/${vs[2].id}/restaurar`, undefined, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.asunto, 'Primer asunto');
  const despues = (await call('GET', `/marketing/plantillas/${pl.id}/versiones`, undefined, E)).data.versiones;
  assert.equal(despues.length, 4, 'volver no borra: suma una versión');
  assert.match(despues[0].nota, /^Vuelta a la versión del/);
});

test('historial desde Claude (conector MCP)', async () => {
  const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const rpc = async (tok, method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const clienteDe = async (u) => {
    const tok = await tokenDe(u);
    const fn = async (name, args = {}) => { const r = await rpc(tok, 'tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : r.structuredContent; };
    fn.herramientas = async () => (await rpc(tok, 'tools/list', {})).tools.map((t) => t.name);
    return fn;
  };
  const ok = (r) => { assert.ok(!r?.error, r?.error); return r; };
  const eva = await usuario('eva-mcp-vers', { perfiles: ['marketing'] });
  const sol = await usuario('sol-mcp-vers', { perfiles: ['marketing'], role: 'viewer' });
  const [E, S] = await Promise.all([eva, sol].map(clienteDe));
  assert.ok((await E.herramientas()).includes('marketing_restaurar_version'));
  const pl = ok(await E('marketing_guardar_plantilla', { nombre: `MCP vers ${RUN}`, asunto: 'Antes', preheader: 'x', bloques: [{ tipo: 'titulo', texto: 'Hola', si: { campo: 'nombre', op: 'tiene' } }] }));
  ok(await E('marketing_guardar_plantilla', { id: pl.id, asunto: 'Después' }));
  const vs = ok(await S('marketing_versiones', { id: pl.id })).versiones;
  assert.equal(vs.length, 2);
  assert.equal(ok(await S('marketing_versiones', { id: pl.id, version_id: vs[1].id })).asunto, 'Antes');
  assert.match((await S('marketing_restaurar_version', { id: pl.id, version_id: vs[1].id })).error, /solo lectura/);
  assert.equal(ok(await E('marketing_restaurar_version', { id: pl.id, version_id: vs[1].id })).asunto, 'Antes');
});
