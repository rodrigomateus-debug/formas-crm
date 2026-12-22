import { test } from 'node:test';
import assert from 'node:assert/strict';

const crm = process.env.CRM_URL ?? 'http://localhost:8787';
const run = Date.now().toString(36);
async function api(metodo, ruta, datos, headers = {}) {
  const r = await fetch(crm + '/api' + ruta, { method: metodo, headers: { 'content-type': 'application/json', ...headers },
    body: datos ? JSON.stringify(datos) : undefined });
  assert.ok(r.ok, metodo + ' ' + ruta + ' ' + r.status);
  return { datos: await r.json(), cache: r.headers.get('server-timing') };
}

test('al reutilizar el catálogo siguen vigentes los permisos, el menú y la configuración de cada uno', async () => {
  const { datos: u } = await api('POST', '/users', { email: 'prueba.' + run + '@example.test', name: 'Prueba ' + run, role: 'member', profile: 'comercial' });
  const otro = { 'x-dev-user': u.email };
  const { datos: admin } = await api('GET', '/meta');
  assert.ok(admin.pipelines.length >= 2);
  const [a, b] = admin.pipelines;
  await api('PATCH', '/users/' + u.id, { pipelines: [a.id] });
  const uno = await api('GET', '/meta', undefined, otro);
  assert.equal(uno.datos.me.id, u.id);
  assert.deepEqual(uno.datos.pipelines.map(p => p.id), [a.id]);
  assert.equal(uno.cache, 'catalogo;desc="hit"');
  await api('PATCH', '/users/' + u.id, { pipelines: [b.id] });
  const dos = await api('GET', '/meta', undefined, { 'x-ver-como': String(u.id) });
  assert.equal(dos.datos.me.id, u.id);
  assert.equal(dos.datos.real_user.id, admin.me.id);
  assert.deepEqual(dos.datos.pipelines.map(p => p.id), [b.id]);
  const nombre = 'columna_' + run;
  await api('POST', '/properties/company', { name: nombre, label: 'Prueba', type: 'string' });
  const tres = await api('GET', '/meta', undefined, otro);
  assert.equal(tres.cache, 'catalogo;desc="miss"');
  assert.ok(tres.datos.properties.some(p => p.name === nombre));
  await api('PATCH', '/properties/company/' + nombre, { archived: true });
  const cuatro = await api('GET', '/meta');
  assert.deepEqual(cuatro.datos.pipelines, admin.pipelines);
  assert.equal(cuatro.datos.properties.some(p => p.name === nombre), false);
  assert.equal(cuatro.datos.real_user, undefined);
  assert.deepEqual(cuatro.datos.menu, admin.menu);
});
