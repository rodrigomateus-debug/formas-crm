// Guardar aunque la base esté ocupada (pedido de Rodrigo del 17/12/2026: «que guarde algo y me dice que la base está
// ocupada… debería quedar en un queue y hacerse»). La pantalla deja el cambio en una fila y lo vuelve a mandar con la misma
// clave (x-clave-cambio) hasta que entra; el servidor (cambiosUnicos.ts) no lo hace dos veces.
// Necesita `npm run dev` corriendo, como el resto. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null, repetido: res.headers.get('x-cambio-repetido') };
}

test('un cambio mandado dos veces con la misma clave se hace una sola vez', async () => {
  const contacto = await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Fila', lastname: RUN } });
  assert.equal(contacto.status, 201, JSON.stringify(contacto.data));
  const clave = `prueba-${RUN}-nota`;
  const nota = { type: 'note', body: `Nota única ${RUN}`, links: [contacto.data.id] };
  const primera = await api('POST', '/activities', nota, { 'x-clave-cambio': clave });
  assert.ok(primera.status >= 200 && primera.status < 300, JSON.stringify(primera.data));
  assert.equal(primera.repetido, null);
  const segunda = await api('POST', '/activities', nota, { 'x-clave-cambio': clave });
  assert.equal(segunda.status, primera.status);
  assert.equal(segunda.repetido, '1', 'la segunda no corre la ruta: contesta lo de la primera');
  assert.deepEqual(segunda.data, primera.data);
  const lista = (await api('GET', `/records/contact/${contacto.data.id}/timeline?rollup=0`)).data.activities;
  assert.equal(lista.filter((a) => String(a.body ?? '').includes(`Nota única ${RUN}`)).length, 1, 'quedó una sola nota');

  // Otra clave es otro cambio; sin clave, como siempre.
  const otra = await api('POST', '/activities', nota, { 'x-clave-cambio': `prueba-${RUN}-otra` });
  assert.equal(otra.repetido, null);
  assert.notEqual(otra.data.id, primera.data.id);
});

test('un cambio que falla no queda anotado: con la misma clave se puede volver a mandar', async () => {
  const clave = `prueba-${RUN}-falla`;
  const mal = await api('PATCH', '/records/contact/999999999', { props: { firstname: 'x' } }, { 'x-clave-cambio': clave });
  assert.ok(mal.status >= 400, `${mal.status}`);
  const otra = await api('PATCH', '/records/contact/999999999', { props: { firstname: 'x' } }, { 'x-clave-cambio': clave });
  assert.equal(otra.repetido, null);
});
