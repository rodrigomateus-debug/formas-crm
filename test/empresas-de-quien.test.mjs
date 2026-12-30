// De quién es cada empresa (30/12/2026, docs/PERFILES.md «De quién es cada empresa»): todos los usuarios ven el listado
// completo de Empresas con quién la tiene asignada; las que no son de su perfil, en resumen. La actividad y el historial,
// entre las comerciales, solo quien la tiene asignada. Gerencia, Back office y «Qué ve», como siempre.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, u) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(u ? { 'x-dev-user': u.email } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = t; try { data = t ? JSON.parse(t) : null; } catch { /* texto */ }
  return { status: res.status, data };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.dq${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const claude = async (u) => {
  const { token } = await ok('POST', '/tokens', { name: `dq ${u.name}`, source: 'mcp', user_id: u.id });
  return async (name, args) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
};
const CUIT = `30${String(Date.now()).slice(-9)}`;
const SECRETO = `5411${String(Date.now()).slice(-8)}`;
const u = {};
let deOlga, deVera, libre, notaOlga;
const listado = async (quien, extra = '') => (await ok('GET', `/records/company?listado=1&limit=50&q=${RUN}${extra}`, undefined, quien)).results;
const filtro = (f) => `&filters=${encodeURIComponent(JSON.stringify(f))}`;
const de = (lista, e) => lista.find((r) => r.id === e.id);

before(async () => {
  u.olga = await usuario('Olga'); u.vera = await usuario('Vera');
  u.back = await usuario('Bea', { perfiles: ['comercial', 'backoffice'], profile: undefined });
  u.prod = await usuario('Pepe', { profile: 'produccion' }); u.logi = await usuario('Lito', { profile: 'logistica' });
  u.mkt = await usuario('Eva', { profile: undefined, perfiles: ['marketing'] });
  u.mira = await usuario('Mira'); await ok('PATCH', `/users/${u.mira.id}`, { ve_usuarios: [u.olga.id] });
  u.afuera = await ok('POST', '/users', { email: `afuera.${RUN}@otra-firma.com`, name: `Afuera ${RUN}`, role: 'viewer', profile: 'comercial' });
  const emp = (name, owner_id, extra = {}) => ok('POST', '/records/company', { props: { name: `${name} ${RUN}`, owner_id, ...extra } });
  deOlga = await emp('Empresa de Olga', u.olga.id, { domain: `olga-${RUN}.com.ar`, city: 'Rosario', phone: SECRETO, cuit: CUIT });
  deVera = await emp('Empresa de Vera', u.vera.id);
  libre = await emp('Empresa libre', u.olga.id); await ok('PATCH', `/records/company/${libre.id}`, { props: { owner_id: null } });
  notaOlga = await ok('POST', '/activities', { type: 'note', body: `Nota reservada ${RUN}`, links: [deOlga.id], owner_id: u.olga.id }, u.olga);
});

test('el listado trae todas, con quién la tiene, y las ajenas en resumen', async () => {
  for (const q of ['vera', 'back', 'prod', 'logi']) {
    const l = await listado(u[q]);
    assert.deepEqual([deOlga, deVera, libre].map((e) => !!de(l, e)), [true, true, true], `${q} ve las tres`);
    const o = de(l, deOlga);
    assert.equal(Number(o.props.owner_id), u.olga.id, q);
    if (q === 'back') continue;
    assert.equal(o.ajeno, true, q);
    assert.equal(o.props.city, 'Rosario');
    assert.ok(!JSON.stringify(l).includes(SECRETO), `${q}: sin teléfono`);
  }
  const l = await listado(u.vera);
  assert.ok(!de(l, deVera).ajeno && !de(l, libre).ajeno, 'la suya y la libre, enteras');
  // Para quien ya las veía enteras no cambia nada.
  for (const q of ['olga', 'mkt', 'mira', undefined]) assert.equal(de(await listado(u[q]), deOlga).ajeno, undefined, String(q));
  assert.equal((await ok('GET', '/meta', undefined, u.vera)).listado_empresas, true);
});

test('los datos que no se muestran tampoco se pueden averiguar con filtros ni con el buscador de asociaciones', async () => {
  assert.ok(!de(await listado(u.vera, filtro([{ prop: 'phone', op: 'eq', value: SECRETO }])), deOlga));
  assert.ok(!de(await listado(u.vera, filtro([{ prop: 'phone', op: 'known' }])), deOlga));
  assert.ok(!de(await listado(u.vera, filtro([{ prop: 'phone', op: 'unknown' }])), deOlga));
  assert.ok(de(await listado(u.vera, filtro([{ prop: 'owner_id', op: 'eq', value: u.olga.id }])), deOlga), 'por propietaria sí');
  // Sin pedir el listado (elegir una empresa para asociar), lo de siempre.
  assert.ok(!de((await ok('GET', `/records/company?q=${RUN}`, undefined, u.vera)).results, deOlga));
  assert.ok(!(await ok('GET', `/records/company/ids?listado=1&q=${RUN}`, undefined, u.vera)).ids.includes(deOlga.id), 'no se selecciona para editar');
});

test('una ajena: resumen con de quién es; ficha, actividad, historial y edición, no', async () => {
  for (const q of ['vera', 'prod', 'logi']) {
    const f = await call('GET', `/records/company/${deOlga.id}`, undefined, u[q]);
    assert.equal(f.status, 403, q);
    const r = await ok('GET', `/empresas/${deOlga.id}/resumen`, undefined, u[q]);
    assert.deepEqual(r.propietario, { id: u.olga.id, nombre: u.olga.name, activo: true });
    assert.ok(!JSON.stringify(r).includes(SECRETO));
    for (const p of ['timeline', 'history', 'conversacion']) assert.equal((await call('GET', `/records/company/${deOlga.id}/${p}`, undefined, u[q])).status, 403, `${q} ${p}`);
  }
  assert.equal((await call('PATCH', `/records/company/${deOlga.id}`, { props: { owner_id: u.vera.id } }, u.vera)).status, 403);
  assert.equal((await ok('GET', `/empresas/${libre.id}/resumen`, undefined, u.vera)).propietario, null);
  assert.equal((await call('GET', `/records/company/${libre.id}/history`, undefined, u.vera)).status, 200, 'la libre, entera');
});

test('con un negocio propio en la empresa de otra: la ficha y lo suyo, no el historial de la otra', async () => {
  const e = await ok('POST', '/records/company', { props: { name: `Compartida ${RUN}`, owner_id: u.olga.id } });
  await ok('POST', '/activities', { type: 'note', body: `De Olga ${RUN}`, links: [e.id] }, u.olga);
  await ok('POST', '/records/deal', { props: { dealname: `Negocio Vera ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', owner_id: u.vera.id }, associations: [e.id] });
  await ok('POST', '/activities', { type: 'note', body: `De Vera ${RUN}`, links: [e.id] }, u.vera);
  assert.equal((await ok('GET', `/records/company/${e.id}`, undefined, u.vera)).sin_historial, true);
  const tl = await ok('GET', `/records/company/${e.id}/timeline`, undefined, u.vera);
  assert.equal(tl.limitada, true);
  assert.ok(JSON.stringify(tl).includes(`De Vera ${RUN}`) && !JSON.stringify(tl).includes(`De Olga ${RUN}`));
  for (const p of ['history', 'conversacion']) assert.equal((await call('GET', `/records/company/${e.id}/${p}`, undefined, u.vera)).status, 403, p);
  for (const q of ['olga', undefined]) {   // la dueña y gerencia, todo
    const t = await ok('GET', `/records/company/${e.id}/timeline`, undefined, u[q]);
    assert.ok(!t.limitada && JSON.stringify(t).includes(`De Olga ${RUN}`) && JSON.stringify(t).includes(`De Vera ${RUN}`), String(q));
  }
});

test('buscador, tablero y CUIT: también dicen de quién es', async () => {
  for (const q of [`Empresa de Olga ${RUN}`, CUIT]) {
    const r = de((await ok('GET', `/search?q=${encodeURIComponent(q)}`, undefined, u.vera)).company, deOlga);
    assert.deepEqual([r?.ajeno, Number(r?.props.owner_id)], [true, u.olga.id], q);
  }
  const t = JSON.stringify(await ok('GET', `/board-prop/company?listado=1&prop=owner_id&q=${RUN}`, undefined, u.vera));
  assert.ok(t.includes(`Empresa de Olga ${RUN}`) && !t.includes(SECRETO));
});

test('los invitados de afuera no ganan nada', async () => {
  assert.ok(!de(await listado(u.afuera), deOlga));
  assert.equal((await call('GET', `/empresas/${deOlga.id}/resumen`, undefined, u.afuera)).status, 403);
  assert.ok(!(await ok('GET', '/meta', undefined, u.afuera)).listado_empresas);
  assert.ok(!(await ok('GET', `/empresas/de-quien?q=${RUN}`, undefined, u.afuera)).empresas.some((e) => e.id === deOlga.id));
});

test('conector: empresa_de_quien, get_record e historial con los mismos permisos', async () => {
  const c = await claude(u.vera);
  const r = JSON.parse((await c('empresa_de_quien', { buscar: `Empresa de Olga ${RUN}` })).content[0].text);
  assert.deepEqual(r.empresas.map((e) => [e.id, e.asignada_a, e.es_tuya]), [[deOlga.id, u.olga.name, false]]);
  const f = JSON.parse((await c('get_record', { id: deOlga.id })).content[0].text);
  assert.deepEqual([f.solo_resumen, f.asignada_a], [true, u.olga.name]);
  assert.ok(!JSON.stringify(f).includes(SECRETO) && !JSON.stringify(f).includes('Nota reservada'));
  assert.equal((await c('property_history', { id: deOlga.id, property: 'city' })).isError, true);
  assert.equal((await c('get_activity', { id: notaOlga.id })).isError, true);
  assert.equal((await c('update_record', { id: deOlga.id, properties: { city: 'X' } })).isError, true);
});
