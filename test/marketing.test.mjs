// Perfil Marketing (src/worker/alcance.ts, esMarketing; pedido de Rodrigo del 01/12/2026): contactos, empresas y negocios de
// todos; edita solo los suyos o sin propietario; sin pedidos ni operaciones. Desde el 23/12/2026 crea leads (contacto, empresa,
// negocio y tarea) y se los asigna a cualquier comercial, desde la pantalla y desde Claude.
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
const crear = async (type, props, associations, headers) => {
  const r = await call('POST', `/records/${type}`, { props: type === 'contact' ? { origen_del_contacto: 'Linkedin', ...props } : props, associations }, headers);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const ids = (list) => list.map((r) => r.id);

test('perfil Marketing: ve la base comercial, edita lo suyo, no toca lo de una vendedora y no ve pedidos', async () => {
  // Marketing va solo: pedirlo con otro perfil deja solo Marketing.
  const eva = (await call('POST', '/users', { email: `eva.${RUN}@formas.ar`, name: `Eva ${RUN}`, perfiles: ['marketing', 'comercial'], role: 'member' })).data;
  assert.equal(eva.perfiles, '["marketing"]', JSON.stringify(eva));
  const olga = (await call('POST', '/users', { email: `olga.mk.${RUN}@formas.ar`, name: `Olga Mk ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const E = { 'x-dev-user': eva.email };

  // De una vendedora: empresa, contacto, negocio y pedido.
  const emp = await crear('company', { name: `Empresa Mk ${RUN}`, owner_id: olga.id });
  const cont = await crear('contact', { firstname: 'Carla', lastname: `Mk ${RUN}`, email: `carla.mk.${RUN}@cliente.com`, owner_id: olga.id }, [emp.id]);
  const neg = await crear('deal', { dealname: `Negocio Mk ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', owner_id: olga.id }, [emp.id]);
  const ped = await crear('order', { hs_order_name: `Pedido Mk ${RUN}`, owner_id: olga.id }, [neg.id]);

  // Ve todo lo comercial, aunque sea de otra persona.
  assert.ok(ids((await call('GET', `/records/company?q=${RUN}`, undefined, E)).data.results).includes(emp.id));
  assert.ok(ids((await call('GET', `/records/contact?q=${RUN}`, undefined, E)).data.results).includes(cont.id));
  assert.ok(ids((await call('GET', `/records/deal?q=${RUN}`, undefined, E)).data.results).includes(neg.id));
  const fichaNeg = await call('GET', `/records/deal/${neg.id}`, undefined, E);
  assert.equal(fichaNeg.status, 200);
  assert.ok(fichaNeg.data.solo_ver, 'el negocio, solo para ver');
  const fichaEmp = (await call('GET', `/records/company/${emp.id}`, undefined, E)).data;
  assert.ok(fichaEmp.solo_ver, 'la empresa de la vendedora, solo para ver');
  assert.deepEqual(ids(fichaEmp.associations.order ?? []), [], 'sin los pedidos en la ficha');

  // Pedidos: no los ve.
  assert.deepEqual(ids((await call('GET', `/records/order?q=${RUN}`, undefined, E)).data.results), []);
  assert.equal((await call('GET', `/records/order/${ped.id}`, undefined, E)).status, 403);

  // Edita lo suyo y lo sin dueño; lo de la vendedora no.
  const suyo = await crear('contact', { firstname: 'Lead', lastname: `Mk ${RUN}`, email: `lead.mk.${RUN}@gmail.com` }, undefined, E);
  assert.equal(suyo.props.owner_id, eva.id, 'lo que crea queda a su nombre');
  assert.equal((await call('PATCH', `/records/contact/${suyo.id}`, { props: { jobtitle: 'Gerente' } }, E)).status, 200);
  assert.equal((await call('PATCH', `/records/contact/${cont.id}`, { props: { jobtitle: 'Gerente' } }, E)).status, 403);

  // El negocio de la vendedora no lo cambia, y pedidos no crea.
  assert.equal((await call('PATCH', `/records/deal/${neg.id}`, { props: { dealname: 'otro' } }, E)).status, 403);
  assert.equal((await call('POST', '/records/order', { props: { hs_order_name: `X ${RUN}` } }, E)).status, 403);
  assert.equal((await call('POST', '/associations', { from_id: suyo.id, to_id: neg.id }, E)).status, 403);

  // Importa contactos (sin tocar los de otra persona) y no negocios.
  const imp = (await call('POST', '/import/contact', { rows: [{ firstname: 'Nuevo', lastname: `Imp ${RUN}`, email: `nuevo.${RUN}@gmail.com` },
    { email: `carla.mk.${RUN}@cliente.com`, jobtitle: 'Pisado' }] }, E)).data;
  assert.equal(imp.created, 1);
  assert.equal(imp.errors.length, 1, JSON.stringify(imp));
  assert.notEqual((await call('GET', `/records/contact/${cont.id}`)).data.record.props.jobtitle, 'Pisado');
  assert.equal((await call('POST', '/import/deal', { rows: [] }, E)).status, 403);

  // Operaciones: no.
  for (const p of ['/produccion', '/cronograma', '/recorridos', '/remitos/revisar/cuantos', '/dashboard/pedidos']) {
    assert.equal((await call('GET', p, undefined, E)).status, 403, p);
  }
  // Documentos e Inicio con los números de todo el equipo, sí.
  assert.equal((await call('GET', '/documentos', undefined, E)).status, 200);
  assert.equal((await call('GET', '/dashboard?owner=all', undefined, E)).status, 200);
});

const tokens = new Map();
async function mcp(u, name, args = {}) {
  if (!tokens.has(u.id)) tokens.set(u.id, (await call('POST', '/tokens', { name: `mk ${RUN}`, source: 'mcp', user_id: u.id })).data.token);
  const res = await fetch(`${CRM}/mcp/${tokens.get(u.id)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const { result } = await res.json();
  return { error: result.isError ? result.content[0].text : null, data: result.isError ? null : JSON.parse(result.content[0].text) };
}

test('perfil Marketing: crea leads y los asigna a cualquier comercial, sin tocar lo que ya es de otra (23/12/2026)', async () => {
  const R = `${RUN}l`;
  const usuario = async (n, extra) => {
    const r = await call('POST', '/users', { email: `${n}.${R}@formas.ar`, name: `${n} ${R}`, role: 'member', ...extra });
    assert.ok(r.status < 300, JSON.stringify(r.data));
    return r.data;
  };
  const eva = await usuario('eva', { perfiles: ['marketing'] });
  const lucia = await usuario('lucia', { perfiles: ['comercial'] });
  const carmen = await usuario('carmen', { perfiles: ['backoffice'] });
  const pedro = await usuario('pedro', { perfiles: ['produccion'] });
  const mira = await usuario('mira', { perfiles: ['comercial'], role: 'viewer' });
  const baja = await usuario('baja', { perfiles: ['comercial'] });
  await call('PATCH', `/users/${baja.id}`, { active: false });
  const E = { 'x-dev-user': eva.email }, L = { 'x-dev-user': lucia.email };

  // El lead completo a nombre de la comercial, asociado entre sí. La empresa que se arma sola por el mail también es de ella.
  const emp = await crear('company', { name: `Lead SA ${R}`, owner_id: lucia.id }, undefined, E);
  const cont = await crear('contact', { firstname: 'Ana', lastname: R, email: `ana@lead${R}.com`, owner_id: lucia.id }, [emp.id], E);
  const neg = await crear('deal', { dealname: `Lead ${R}`, owner_id: lucia.id }, [emp.id, cont.id], E);
  assert.deepEqual([emp, cont, neg].map((r) => r.props.owner_id), [lucia.id, lucia.id, lucia.id]);
  const sola = await crear('contact', { firstname: 'Beto', lastname: R, email: `beto@otra${R}.com`, owner_id: lucia.id }, undefined, E);
  const suEmpresa = (await call('GET', `/records/contact/${sola.id}`)).data.associations.company[0];
  assert.equal(suEmpresa.props.owner_id, lucia.id);
  assert.equal((await call('POST', '/activities', { type: 'task', subject: `Contactar ${R}`, owner_id: lucia.id, links: [cont.id] }, E)).status, 201);
  const fichaL = await call('GET', `/records/deal/${neg.id}`, undefined, L);
  assert.equal(fichaL.status, 200);
  assert.ok(!fichaL.data.solo_ver, 'la comercial lo trabaja como suyo');

  // Una vez asignado es de ella: ni lo cambia, ni lo reasigna, ni lo borra (de a uno, en lote, clonado o restaurado).
  assert.ok((await call('GET', `/records/deal/${neg.id}`, undefined, E)).data.solo_ver);
  for (const [t, r, p] of [['contact', cont, 'jobtitle'], ['company', emp, 'city'], ['deal', neg, 'dealname']]) {
    assert.equal((await call('PATCH', `/records/${t}/${r.id}`, { props: { [p]: 'x' } }, E)).status, 403, t);
    assert.equal((await call('PATCH', `/records/${t}/${r.id}`, { props: { owner_id: eva.id } }, E)).status, 403, t);
  }
  assert.equal((await call('DELETE', `/records/deal/${neg.id}`, undefined, E)).status, 403);
  assert.equal((await call('POST', '/records/deal/batch', { ids: [neg.id], archive: true }, E)).data.failed.length, 1);
  assert.equal((await call('POST', '/records/deal/batch', { ids: [neg.id], props: { owner_id: eva.id } }, E)).data.failed.length, 1);
  assert.equal((await call('POST', `/records/deal/${neg.id}/clone`, {}, E)).status, 403);
  assert.equal((await call('POST', `/records/deal/${neg.id}/merge`, { other_id: neg.id }, E)).status, 403);
  await call('DELETE', `/records/deal/${neg.id}`);
  assert.equal((await call('POST', `/records/deal/${neg.id}/restore`, {}, E)).status, 403);
  await call('POST', `/records/deal/${neg.id}/restore`, {});
  // Ni le suma un contacto al crearlo.
  assert.equal((await call('POST', '/records/contact', { props: { firstname: 'Z', lastname: R, origen_del_contacto: 'Linkedin' }, associations: [neg.id] }, E)).status, 403);

  // Lo suyo y lo sin propietario sí lo edita y lo asigna, también en lote.
  const mio = await crear('deal', { dealname: `Mio ${R}` }, undefined, E);
  assert.equal(mio.props.owner_id, eva.id, 'sin elegir, queda suyo');
  assert.equal((await call('PATCH', `/records/deal/${mio.id}`, { props: { dealname: `Mio 2 ${R}` } }, E)).status, 200);
  assert.equal((await call('POST', '/associations', { from_id: mio.id, to_id: cont.id }, E)).status, 200);
  assert.equal((await call('PATCH', `/records/deal/${mio.id}`, { props: { pdv_finnegans: '99999999' } }, E)).status, 403, 'el PDV ata con un pedido');
  assert.equal((await call('PATCH', `/records/deal/${mio.id}`, { props: { owner_id: lucia.id } }, E)).status, 200);
  const libre = await crear('contact', { firstname: 'Libre', lastname: R, email: `libre.${R}@gmail.com` });
  assert.equal((await call('PATCH', `/records/contact/${libre.id}`, { props: { owner_id: null } })).status, 200);
  assert.equal((await call('POST', '/records/contact/batch', { ids: [libre.id], props: { owner_id: lucia.id } }, E)).data.updated, 1);
  const borrable = await crear('deal', { dealname: `Borrable ${R}` }, undefined, E);
  assert.equal((await call('DELETE', `/records/deal/${borrable.id}`, undefined, E)).status, 200);

  // Solo a comerciales activos, tampoco con el nombre de campo de HubSpot. Y si no ve el pipeline, avisa.
  for (const u of [carmen, pedro, mira, baja, { id: 1 }]) {
    for (const campo of ['owner_id', 'hubspot_owner_id']) {
      assert.equal((await call('POST', '/records/contact', { props: { firstname: 'N', lastname: R, origen_del_contacto: 'Linkedin', [campo]: u.id } }, E)).status, 403, `${u.name ?? u.id} ${campo}`);
    }
  }
  const corto = await usuario('corto', { perfiles: ['comercial'] });
  const otroPipe = (await call('GET', '/meta')).data.pipelines.find((p) => p.id !== 'default');
  assert.equal((await call('PATCH', `/users/${corto.id}`, { pipelines: [otroPipe.id] })).status, 200);
  const ciego = await call('POST', '/records/deal', { props: { dealname: `N ${R}`, pipeline: 'default', owner_id: corto.id } }, E);
  assert.equal(ciego.status, 400, JSON.stringify(ciego.data));
  assert.match(ciego.data.error, /no ve el pipeline/);
  assert.equal((await call('POST', '/records/order', { props: { hs_order_name: `X ${R}` } }, E)).status, 403);
  // Una comercial sigue sin asignarle a otra.
  for (const campo of ['owner_id', 'hubspot_owner_id']) {
    assert.equal((await call('POST', '/records/company', { props: { name: `N ${R}`, [campo]: eva.id } }, L)).status, 403, campo);
  }

  // Al importar, contacto y empresa nueva quedan de la misma comercial.
  const imp = (await call('POST', '/import/contact', { rows: [{ firstname: 'Imp', lastname: R, email: `imp.${R}@gmail.com`, owner_id: lucia.id, __company: `Importada ${R}` }] }, E)).data;
  assert.equal(imp.created, 1, JSON.stringify(imp));
  assert.equal((await call('GET', `/records/company?q=${encodeURIComponent(`Importada ${R}`)}`)).data.results[0].props.owner_id, lucia.id);
});

test('perfil Marketing desde Claude: el lead completo a nombre de una comercial y una tarea sobre lo que ya es de ella (23/12/2026)', async () => {
  const R = `${RUN}c`;
  const nuevo = async (n, perfil) => (await call('POST', '/users', { email: `${n}.${R}@formas.ar`, name: `${n} ${R}`, perfiles: [perfil], role: 'member' })).data;
  const eva = await nuevo('eva', 'marketing'), lucia = await nuevo('lucia', 'comercial'), jor = await nuevo('jor', 'comercial'), pedro = await nuevo('pedro', 'produccion');
  const bien = async (quien, t, a) => { const r = await mcp(quien, t, a); assert.equal(r.error, null, `${t}: ${r.error}`); return r.data; };
  const mal = async (quien, t, a, re) => { const r = await mcp(quien, t, a); assert.match(r.error ?? 'sin error', re, t); };

  const emp = await bien(eva, 'create_record', { object_type: 'company', properties: { name: `Claude SA ${R}`, owner_id: lucia.id } });
  const cont = await bien(eva, 'create_record', { object_type: 'contact', properties: { firstname: 'Caro', lastname: R, email: `caro.${R}@gmail.com`, origen_del_contacto: 'Linkedin', owner_id: lucia.id }, associate_with: [emp.id] });
  const neg = await bien(eva, 'create_record', { object_type: 'deal', properties: { dealname: `Claude ${R}`, owner_id: lucia.id }, associate_with: [emp.id, cont.id] });
  const tarea = await bien(eva, 'create_task', { subject: `Llamar ${R}`, owner_id: lucia.id, record_ids: [cont.id] });
  assert.equal(tarea.owner_id, lucia.id);
  assert.equal((await call('GET', `/records/deal/${neg.id}`)).data.record.props.owner_id, lucia.id);

  // El contacto ya existe: avisa de quién es, y lo de la comercial no se toca.
  await mal(eva, 'create_record', { object_type: 'contact', properties: { firstname: 'Caro', lastname: R, email: `caro.${R}@gmail.com`, origen_del_contacto: 'Linkedin', owner_id: jor.id } }, new RegExp(`Ya existe un contacto.*de lucia ${R}`));
  for (const id of [emp.id, cont.id, neg.id]) await mal(eva, 'update_record', { id, properties: { owner_id: jor.id } }, /es de lucia/);
  await mal(eva, 'create_task', { subject: 'x', owner_id: pedro.id }, /comercial activo/);
  await mal(eva, 'create_record', { object_type: 'order', properties: { hs_order_name: 'x' } }, /pedidos/i);
  // Lo suyo lo reasigna.
  const mio = await bien(eva, 'create_record', { object_type: 'deal', properties: { dealname: `Mio ${R}` } });
  await bien(eva, 'update_record', { id: mio.id, properties: { owner_id: jor.id } });
  // La regla de las comerciales no cambió: no asignan a otra desde Claude.
  await mal(jor, 'create_record', { object_type: 'company', properties: { name: `No ${R}`, owner_id: lucia.id } }, /Desde Claude/);
  await mal(jor, 'create_task', { subject: 'x', owner_id: lucia.id }, /Desde Claude/);
});
