// Filtros «es alguno de» con muchos valores (guardia del 23/12/2026): D1 acepta hasta 100 parámetros por consulta y cada
// valor iba en el suyo, así que una búsqueda de Claude con una lista larga daba «too many SQL variables».
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
};

test('una lista de 300 valores encuentra lo mismo que una corta, por Claude y por la pantalla', async () => {
  const mail = (n) => `lista${n}.${RUN}@ejemplo.com`;
  const ids = [];
  for (const n of [1, 2, 3]) {
    const r = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: `Lista ${n}`, lastname: RUN, email: mail(n) } });
    assert.ok(r.data?.id, JSON.stringify(r));
    ids.push(r.data.id);
  }
  const relleno = Array.from({ length: 298 }, (_, i) => `nadie${i}.${RUN}@ejemplo.com`);
  const token = (await call('POST', '/tokens', { name: `MCP lista ${RUN}`, source: 'mcp' })).data.token;
  const buscar = async (filters) => {
    const res = await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_records', arguments: { object_type: 'contact', query: RUN, filters } } }) });
    const { result } = await res.json();
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
    return result.structuredContent.results.map((r) => r.id).sort();
  };
  const dos = [ids[0], ids[1]].sort();
  assert.deepEqual(await buscar([{ prop: 'email', op: 'in', values: [mail(1), mail(2)] }]), dos, 'lista corta');
  assert.deepEqual(await buscar([{ prop: 'email', op: 'in', values: [mail(1), mail(2), ...relleno] }]), dos, 'lista larga');
  assert.deepEqual(await buscar([{ prop: 'email', op: 'not_in', values: [mail(1), mail(2), ...relleno] }]), [ids[2]], 'no es ninguno de');

  // Los números siguen comparándose como números (propietario), con «Sin asignar» incluido.
  const yo = (await call('GET', '/me')).data;
  const yoId = yo.id ?? yo.user?.id;
  assert.equal((await call('PATCH', `/records/contact/${ids[0]}`, { props: { owner_id: yoId } })).status, 200);
  assert.equal((await call('PATCH', `/records/contact/${ids[1]}`, { props: { owner_id: null } })).status, 200);
  const otros = Array.from({ length: 150 }, (_, i) => 880_000_000 + i);
  const deMi = await buscar([{ prop: 'owner_id', op: 'in', values: ['me', ...otros] }]);
  assert.ok(deMi.includes(ids[0]) && !deMi.includes(ids[1]), JSON.stringify(deMi));
  const conNadie = await buscar([{ prop: 'owner_id', op: 'in', values: ['me', 'none', ...otros.map(String)] }]);
  assert.ok(conNadie.includes(ids[0]) && conNadie.includes(ids[1]), JSON.stringify(conNadie));
});
