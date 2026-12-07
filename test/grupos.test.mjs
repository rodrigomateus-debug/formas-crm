// Grupos de empresas (pedido de Rodrigo del 30/11/2026, src/worker/grupos.ts, docs/GRUPOS.md): «Mismo grupo · se mide
// junto» o «Relacionada · se mide aparte», con un nombre principal que se elige.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const empresa = async (name, extra = {}) => {
  const r = await call('POST', '/records/company', { props: { name: `${name} ${RUN}`, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const props = async (id) => (await call('GET', `/records/company/${id}`)).data.record.props;
const vista = async (id) => (await call('GET', `/grupos/empresa/${id}`)).data;

test('juntar, nombre principal, separar y quitar', async () => {
  const gulf = await empresa('Gulf Oil');
  const delta = await empresa('DeltaPatagonia');
  const otra = await empresa('Estación');
  const lejos = await empresa('Holding');

  // Mismo grupo: quedan asociadas, en un grupo con el nombre de la primera.
  let r = await call('PUT', `/grupos/empresa/${gulf.id}`, { con: delta.id, modo: 'junto' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.grupo.nombre, gulf.name);
  assert.deepEqual(r.data.grupo.empresas.map((e) => e.id).sort(), [gulf.id, delta.id].sort());
  assert.deepEqual(r.data.relacionadas.map((e) => [e.id, e.modo]), [[delta.id, 'junto']]);
  assert.equal((await props(delta.id)).grupo, gulf.name, 'la propiedad Grupo, para la lista');

  // El nombre principal se elige.
  r = await call('PATCH', `/grupos/${r.data.grupo.id}`, { nombre: `Gulf ${RUN}` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await props(gulf.id)).grupo, `Gulf ${RUN}`);
  assert.equal((await props(delta.id)).grupo, `Gulf ${RUN}`);
  assert.equal((await call('PATCH', `/grupos/${r.data.id}`, { nombre: '  ' })).status, 400);

  // Relacionada · se mide aparte: asociada, sin grupo.
  r = await call('PUT', `/grupos/empresa/${gulf.id}`, { con: lejos.id, modo: 'aparte' });
  assert.deepEqual(r.data.relacionadas.map((e) => [e.id, e.modo]).sort(), [[delta.id, 'junto'], [lejos.id, 'aparte']].sort());
  assert.equal((await props(lejos.id)).grupo, undefined);

  // Una tercera entra por DeltaPatagonia: desde Gulf se ve, aunque no estén asociadas directamente.
  await call('PUT', `/grupos/empresa/${delta.id}`, { con: otra.id, modo: 'junto' });
  const v = await vista(gulf.id);
  assert.equal(v.grupo.empresas.length, 3);
  assert.equal(v.relacionadas.find((e) => e.id === otra.id)?.directa, false);
  assert.equal((await props(otra.id)).grupo, `Gulf ${RUN}`);

  // Separar: sale del grupo y queda relacionada. Con una sola empresa, el grupo deja de existir.
  await call('PUT', `/grupos/empresa/${delta.id}`, { con: otra.id, modo: 'aparte' });
  assert.equal((await props(otra.id)).grupo, undefined);
  r = await call('DELETE', `/grupos/empresa/${gulf.id}`, { con: delta.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.grupo, null);
  assert.deepEqual(r.data.relacionadas.map((e) => e.id), [lejos.id], 'DeltaPatagonia ya no está relacionada');
  assert.equal((await props(gulf.id)).grupo, undefined);
  assert.equal((await props(delta.id)).grupo, undefined);
});

test('«Del grupo»: negocios de todas las empresas; dos grupos se unen; combinar deja a la que queda en el grupo', async () => {
  const a = await empresa('Marca');
  const b = await empresa('Razón');
  const c = await empresa('Otra marca');
  const d = await empresa('Otra razón');
  const negocio = (await call('POST', '/records/deal', { props: { dealname: `Kit ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled' }, associations: [b.id] })).data;
  await call('PUT', `/grupos/empresa/${a.id}`, { con: b.id, modo: 'junto' });
  const del = (await call('GET', `/grupos/empresa/${a.id}/registros?tipo=deal`)).data;
  assert.deepEqual(del.map((x) => [x.id, x.empresa.id]), [[negocio.id, b.id]]);
  assert.equal((await call('GET', `/grupos/empresa/${a.id}/registros?tipo=contact`)).status, 400);

  // Dos grupos: al juntar una de cada uno, quedan las cuatro en el grupo de la primera.
  await call('PUT', `/grupos/empresa/${c.id}`, { con: d.id, modo: 'junto' });
  const g = (await vista(a.id)).grupo;
  await call('PUT', `/grupos/empresa/${a.id}`, { con: c.id, modo: 'junto' });
  const junto = (await vista(d.id)).grupo;
  assert.equal(junto.id, g.id);
  assert.equal(junto.empresas.length, 4);

  // Combinar d en una empresa nueva: la nueva toma su lugar en el grupo.
  const e = await empresa('Nueva');
  assert.equal((await call('POST', `/records/company/${e.id}/merge`, { other_id: d.id })).status, 200);
  const despues = (await vista(e.id)).grupo;
  assert.equal(despues?.id, g.id);
  assert.ok(despues.empresas.some((x) => x.id === e.id) && !despues.empresas.some((x) => x.id === d.id));
});

test('el cálculo de cada noche guarda los totales del grupo y la ficha los muestra', async () => {
  const tok = (await call('POST', '/tokens', { name: `Grupos ${RUN}`, source: 'api' })).data.token;
  const H = { authorization: `Bearer ${tok}` };
  const a = await empresa('Compra poco');
  const b = await empresa('Compra mucho');
  await call('PUT', `/grupos/empresa/${a.id}`, { con: b.id, modo: 'junto' });
  const empresas = (await call('GET', '/hooks/clientes/empresas', undefined, H)).data;
  const ea = empresas.find((x) => x.id === a.id);
  assert.ok(ea.grupo, 'el cruce sabe en qué grupo está');
  assert.ok(Array.isArray(ea.cuits));
  const r = await call('POST', '/hooks/clientes/aplicar', {
    updates: [{ id: a.id, props: { estado_cliente: 'Activo', estado_propio: 'En riesgo', compra_12m_usd: 100 } }],
    grupos: [{ id: ea.grupo, compras: { estado_cliente: 'Activo', compra_12m_usd: 900 } }],
  }, H);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = await props(a.id);
  assert.deepEqual([p.estado_cliente, p.estado_propio], ['Activo', 'En riesgo']);
  assert.equal((await vista(b.id)).grupo.compras.compra_12m_usd, 900);
});

// Una sola lista con el tablero (pedido de Rodrigo del 07/12/2026): la lista entera y el botón «cambiar grupo» del tablero,
// que habla en razones sociales de Finnegans y nombres de grupo.
test('el tablero baja la lista y cambia el grupo de una razón social', async () => {
  const cuit = () => '30' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const rsA = `IRSA INVERSIONES ${RUN} S.A.`, rsB = `ARCOS DEL GOURMET ${RUN} S A`;
  const irsa = await empresa('IRSA', { cuit: cuit(), razon_social: rsA });
  const arcos = await empresa('Arcos', { cuit: cuit(), razon_social: rsB });

  let l = (await call('GET', '/grupos/lista')).data;
  assert.equal(l.razones.find((z) => z.company_id === arcos.id)?.razon, rsB, 'el CUIT de la empresa ya figura');
  const sinCuit = await empresa('Nuevo Puerto', { razon_social: `NUEVO PUERTO STA FE ${RUN} S.A` });
  l = (await call('GET', '/grupos/lista')).data;
  assert.deepEqual(l.razones.filter((z) => z.company_id === sinCuit.id).map((z) => [z.cuit, z.razon]), [[null, `NUEVO PUERTO STA FE ${RUN} S.A`]], 'sin CUIT, por su razón social');
  assert.equal((await call('POST', '/grupos/razon', { razon: `Nuevo Puerto Sta. Fe ${RUN} S.A.`, op: 'asignar', grupo: irsa.name })).status, 200);

  // Asignar: Finnegans escribe distinto («S.A.» / «S A»), igual la encuentra; el grupo de destino se nombra con la empresa.
  let r = await call('POST', '/grupos/razon', { razon: `ARCOS DEL GOURMET ${RUN} S.A.`, op: 'asignar', grupo: irsa.name });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.empresa.id, arcos.id);
  assert.deepEqual(r.data.grupo.empresas.map((e) => e.id).sort(), [irsa.id, arcos.id, sinCuit.id].sort());
  l = (await call('GET', '/grupos/lista')).data;
  assert.equal(l.razones.find((z) => z.company_id === arcos.id)?.grupo, irsa.name);
  assert.ok(l.grupos.some((g) => g.empresas.length === 3 && g.empresas.some((e) => e.id === arcos.id)));

  // Otra vez lo mismo: sin cambios.
  r = await call('POST', '/grupos/razon', { razon: rsB, op: 'asignar', grupo: irsa.name });
  assert.equal(r.data.sin_cambios, true);

  // Errores que el tablero le muestra a quien apretó el botón.
  assert.equal((await call('POST', '/grupos/razon', { razon: `NADIE ${RUN}`, op: 'asignar', grupo: irsa.name })).status, 404);
  assert.equal((await call('POST', '/grupos/razon', { razon: rsB, op: 'asignar', grupo: `GRUPO QUE NO EXISTE ${RUN}` })).status, 404);
  assert.equal((await call('POST', '/grupos/razon', { razon: rsB, op: 'mover' })).status, 400);

  // Sacar: sale del grupo (queda relacionada) y la lista lo refleja.
  r = await call('POST', '/grupos/razon', { razon: rsB, op: 'sacar' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.grupo, null);
  l = (await call('GET', '/grupos/lista')).data;
  assert.equal(l.razones.find((z) => z.company_id === arcos.id)?.grupo, null);
});
