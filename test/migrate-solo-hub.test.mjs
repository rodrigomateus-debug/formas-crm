// La carga desde HubSpot no toca lo de quien trabaja solo en el Hub, y al combinar un negocio del Hub con su gemelo de
// HubSpot queda la etapa del Hub (15/12/2026: los negocios cerrados en el Hub volvían a abrirse).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const seed = Date.now() % 1e6;
const hsId = (n) => String(71_000_000_000 + seed * 100 + n);
const PROT = String(1_600_000_000 + seed);
const LIBRE = String(1_700_000_000 + seed);
const json = { 'content-type': 'application/json' };

const ficha = async (type, id) => { const r = await api('GET', `/records/${type}/${id}`); return r.status === 200 ? { ...r.data.record, associations: r.data.associations } : null; };
const api = async (method, path, body) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: json, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
let token;
const hook = async (body) => {
  const res = await fetch(`${CRM}/hooks/migrate`, { method: 'POST', headers: { ...json, authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const rec = (n, type, props) => ({ type, hs_id: hsId(n), props, created_at: '2026-01-01T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' });

let antes = null;
after(async () => { if (antes) await api('PUT', '/integrations/hubspot-solo-hub', { usuarios: antes }); });

test('lo de quien trabaja solo en el Hub no se pisa, no se archiva ni pierde asociaciones; el negocio combinado queda con la etapa del Hub', async () => {
  token = (await api('POST', '/tokens', { name: `solo hub ${seed}`, source: 'hubspot' })).data.token;
  assert.equal((await hook({ kind: 'users', items: [
    { hs_owner_id: PROT, email: `prot${seed}@formas.ar`, name: `Protegida ${seed}`, active: true },
    { hs_owner_id: LIBRE, email: `libre${seed}@formas.ar`, name: `Libre ${seed}`, active: true },
  ] })).status, 200);

  // Antes de pasarla al Hub: una empresa suya, otra de la vendedora que se migra, asociadas, y una tarea suya.
  assert.equal((await hook({ kind: 'records', force: true, items: [
    rec(1, 'companies', { name: `Suya ${seed}`, hubspot_owner_id: PROT }),
    rec(2, 'companies', { name: `De la otra ${seed}`, hubspot_owner_id: LIBRE }),
  ] })).status, 200);
  await hook({ kind: 'associations', items: [{ from: hsId(2), to: hsId(1) }] });
  await hook({ kind: 'activities', force: true, items: [{ hs_id: hsId(5), type: 'task', subject: `Llamar ${seed}`, status: 'NOT_STARTED', owner_hs: PROT, created_at: '2026-01-01T10:00:00Z', links: [hsId(1)] }] });

  antes = (await api('GET', '/integrations/hubspot-solo-hub')).data.usuarios.map((u) => u.id);
  const r = await api('PUT', '/integrations/hubspot-solo-hub', { usuarios: [...antes, Number(PROT)] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.usuarios.some((u) => u.id === Number(PROT)));
  assert.equal((await api('PUT', '/integrations/hubspot-solo-hub', { usuarios: [987654321012] })).status, 400, 'un id que no es usuario no se guarda');

  // El 1 a 1 de la otra: HubSpot trae las dos empresas cambiadas, una nueva de la protegida y la tarea reabierta.
  const up = await hook({ kind: 'records', force: true, items: [
    rec(1, 'companies', { name: `Pisada ${seed}`, hubspot_owner_id: PROT }),
    rec(2, 'companies', { name: `Actualizada ${seed}`, hubspot_owner_id: LIBRE }),
    rec(3, 'companies', { name: `Nueva de ella ${seed}`, hubspot_owner_id: PROT }),
  ] });
  assert.equal(up.data.salteados, 2, JSON.stringify(up.data));
  assert.equal((await ficha('company', hsId(1))).name, `Suya ${seed}`, 'la suya no se pisa');
  assert.equal((await ficha('company', hsId(2))).name, `Actualizada ${seed}`, 'la de la otra sí');
  assert.equal(await ficha('company', hsId(3)), null, 'no se crea lo nuevo de ella');

  await hook({ kind: 'activities', force: true, replace_links: true, items: [{ hs_id: hsId(5), type: 'task', subject: 'Reabierta', status: 'NOT_STARTED', owner_hs: LIBRE, created_at: '2026-01-01T10:00:00Z', links: [] }] });
  const tarea = (await api('GET', `/tasks/${hsId(5)}`)).data;
  assert.equal(tarea.subject, `Llamar ${seed}`, 'su tarea no se pisa');

  // Las asociaciones de la otra se reemplazan (HubSpot ya no tiene ninguna), salvo la que la une con lo de ella.
  await hook({ kind: 'associations', replace: [hsId(2)], items: [] });
  const otra = await ficha('company', hsId(2));
  assert.ok(JSON.stringify(otra.associations ?? {}).includes(hsId(1)), 'sigue asociada a la de ella');

  // Lo que HubSpot ya no tiene se archiva, pero lo de ella no.
  await hook({ kind: 'archive', items: [{ kind: 'record', id: hsId(1) }, { kind: 'record', id: hsId(2) }] });
  assert.ok(!(await ficha('company', hsId(1))).archived, 'la de ella no se archiva');
  assert.ok((await ficha('company', hsId(2)))?.archived ?? true, 'la de la otra sí');

  // A ella no se le corre el 1 a 1.
  assert.equal((await hook({ kind: 'owned', owner_hs: PROT })).status, 409);

  // Negocio de Darwin creado en el Hub y ganado ahí; su gemelo de HubSpot sigue abierto: queda ganado.
  const pipe = (await api('GET', '/meta')).data.pipelines.find((p) => p.id === 'default');
  const won = pipe.stages.find((s) => s.is_won);
  const open = pipe.stages.find((s) => !s.is_closed);
  const link = `https://app.getdarwin.ai/agent/1/conversations/all/solo-hub-${seed}`;
  const nativo = (await api('POST', '/records/deal', { props: { dealname: `Darwin ${seed}`, pipeline: 'default', dealstage: open.id, link_a_darwin: link, amount: 5000, owner_id: Number(LIBRE) } })).data;
  assert.equal((await api('PATCH', `/records/deal/${nativo.id}`, { props: { dealstage: won.id } })).status, 200);
  const m = await hook({ kind: 'records', force: true, items: [rec(4, 'deals', { dealname: `Darwin ${seed}`, pipeline: 'default', dealstage: open.id, link_a_darwin: link, amount: '100', hubspot_owner_id: LIBRE })] });
  assert.equal(m.data.merged, 1, JSON.stringify(m.data));
  const gemelo = await ficha('deal', hsId(4));
  assert.equal(gemelo.props.dealstage, won.id, 'queda la etapa del Hub');
  assert.equal(Number(gemelo.props.amount), 5000, 'y el monto del Hub');
});
