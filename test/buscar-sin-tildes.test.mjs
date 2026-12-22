// Buscador sin tildes ni mayúsculas, y empresas por razón social. Contra `npm run dev` (ver api.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const api = async (method, path, body) => {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const ids = async (type, q) => (await api('GET', `/records/${type}?q=${encodeURIComponent(q)}`)).data.results.map((r) => r.id);

test('encuentra «Laboratorio Ficticio Peñaló» escribiendo sin tildes, en mayúsculas o por la razón social', async () => {
  const c = await api('POST', '/records/company', { props: { name: `Laboratorio Ficticio Peñaló ${RUN}`, razon_social: `LABFIC ${RUN} S R L` } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  for (const q of [`ficticio penalo ${RUN}`, `FICTICIO PEÑALO ${RUN}`, `Peñaló ${RUN}`, `labfic ${RUN}`]) {
    assert.ok((await ids('company', q)).includes(c.data.id), `no la encontró con «${q}»`);
  }
  assert.ok(!(await ids('company', `ficticio pinalo ${RUN}`)).includes(c.data.id), 'una letra distinta no tiene que coincidir');
  // Al cambiarle el nombre se recalcula.
  assert.equal((await api('PATCH', `/records/company/${c.data.id}`, { props: { name: `Laboratorio Ficticio Ñandú ${RUN}` } })).status, 200);
  assert.ok((await ids('company', `ficticio nandu ${RUN}`)).includes(c.data.id), 'no se recalculó al cambiar el nombre');
  const ct = await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Íñigo', lastname: `Ávila ${RUN}` } });
  assert.equal(ct.status, 201, JSON.stringify(ct.data));
  assert.ok((await ids('contact', `inigo avila ${RUN}`)).includes(ct.data.id));
  const lupa = await api("GET", `/search?q=${encodeURIComponent(`FICTICIO ÑANDU ${RUN}`)}`);
  assert.equal(lupa.status, 200);
  assert.ok(JSON.stringify(lupa.data).includes(String(c.data.id)), 'la lupa de arriba también la encuentra');
});
