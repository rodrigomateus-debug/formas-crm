// Segmentos de marketing: la exclusión «con negocio abierto» (21/12/2026). La consulta tenía un OR que hacía recorrer todos
// los negocios abiertos por cada contacto: con la base real leía ~1,4 M filas y Cloudflare frenaba la base, así que la
// campaña 1 no arrancaba. Ahora son dos búsquedas por índice. Esta prueba fija que excluye lo mismo que antes: el negocio
// abierto del contacto y el de su empresa, y no los cerrados.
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
const crear = async (tipo, props, associations) => {
  const r = await call('POST', `/records/${tipo}`, { props, ...(associations ? { associations } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};

test('segmentos: «con negocio abierto» excluye el del contacto y el de su empresa, no los cerrados', async () => {
  const eva = (await call('POST', '/users', { email: `eva-neg.${RUN}@formas.ar`, name: `Eva ${RUN}`, role: 'member', perfiles: ['marketing'] })).data;
  const E = { 'x-dev-user': eva.email };
  const marca = `Neg${RUN}`;
  const contacto = async (nombre) => {
    const c = await crear('contact', { firstname: nombre, lastname: marca, email: `hola@${nombre.toLowerCase()}-${RUN}.com.ar`, origen_del_contacto: 'Linkedin' });
    const r = await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'puede_recibir', base: 'cliente', temas: ['catalogos'], motivo: 'cliente de hace años' }, E);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return c;
  };
  const negocio = (nombre, etapa, asociado) => crear('deal', { dealname: `${nombre} ${RUN}`, pipeline: 'default', dealstage: etapa }, [asociado]);

  const propio = await contacto('Propio');      // negocio abierto a su nombre
  const deEmpresa = await contacto('Empresa');  // su empresa tiene un negocio abierto
  const cerrado = await contacto('Cerrado');    // su empresa solo tiene un negocio ganado
  const libre = await contacto('Libre');        // sin negocios
  const empAbierta = await crear('company', { name: `Con negocio ${RUN}`, domain: `con-negocio-${RUN}.com.ar` });
  const empCerrada = await crear('company', { name: `Ya compró ${RUN}`, domain: `ya-compro-${RUN}.com.ar` });
  for (const [c, emp] of [[deEmpresa, empAbierta], [cerrado, empCerrada]])
    assert.ok([200, 201].includes((await call('POST', '/associations', { from_id: c.id, to_id: emp.id })).status));
  await negocio('Propio', 'appointmentscheduled', propio.id);
  await negocio('De la empresa', 'qualifiedtobuy', empAbierta.id);
  await negocio('Ganado', 'closedwon', empCerrada.id);

  const regla = { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] };
  let k = (await call('POST', '/marketing/segmentos/contar', { tipo: 'dinamico', regla, exclusiones: { negocio_abierto: true }, limite: 10 }, E)).data;
  assert.equal(k.total, 4, JSON.stringify(k));
  assert.equal(k.entran, 2, JSON.stringify(k));
  assert.deepEqual(k.muestra.map((m) => m.id).sort(), [cerrado.id, libre.id].sort());
  assert.equal(k.excluidos.negocio_abierto, 2);
  k = (await call('POST', '/marketing/segmentos/contar', { tipo: 'dinamico', regla, exclusiones: { negocio_abierto: true }, ver: 'negocio_abierto', limite: 10 }, E)).data;
  assert.deepEqual(k.muestra.map((m) => m.id).sort(), [propio.id, deEmpresa.id].sort());
  // Sin la exclusión entran los cuatro.
  k = (await call('POST', '/marketing/segmentos/contar', { tipo: 'dinamico', regla, exclusiones: {} }, E)).data;
  assert.equal(k.entran, 4);
});
