// Perfil Marketing (src/worker/alcance.ts, esMarketing; pedido de Rodrigo del 01/12/2026): contactos, empresas y negocios de
// todos; edita solo los contactos y empresas suyos o sin propietario; los negocios los mira; sin pedidos ni operaciones.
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

test('perfil Marketing: ve la base comercial, edita lo suyo, mira los negocios y no ve pedidos', async () => {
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
  assert.equal((await call('PATCH', `/records/contact/${suyo.id}`, { props: { owner_id: olga.id } }, E)).status, 403, 'no se lo asigna a otra');

  // Negocios y pedidos: ni crea ni cambia.
  assert.equal((await call('PATCH', `/records/deal/${neg.id}`, { props: { dealname: 'otro' } }, E)).status, 403);
  assert.equal((await call('POST', '/records/deal', { props: { dealname: `X ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled' } }, E)).status, 403);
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
