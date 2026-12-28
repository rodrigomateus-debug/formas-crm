// Las fotos de los mails (src/worker/fotosMail.ts): la que ya no está no se usa, y una tienda lenta o caída no las descarta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bajarFotos, elegirFoto, revisarFoto, revisarFotos } from '../src/worker/fotosMail.ts';

const r = (status, tipo, cuerpo = 'x') => new Response(cuerpo, { status, headers: { 'content-type': tipo } });
const traer = async (u) => {
  if (u.includes('404')) return r(404, 'text/html');
  if (u.includes('portada')) return r(200, 'text/html');   // algunas tiendas mandan a la portada en vez de contestar 404
  if (u.includes('caida')) return r(503, 'text/html');
  if (u.includes('sinred')) throw new TypeError('sin red');
  if (u.includes('pesada')) return r(200, 'image/jpeg', new Uint8Array(500 * 1024));
  if (u.includes('mediana')) return r(200, 'image/jpeg', new Uint8Array(390 * 1024));
  return r(200, 'image/jpeg', 'foto');
};

test('revisar: solo se descarta la que seguro no está', async () => {
  const como = await Promise.all(['viva', '404', 'portada', 'caida', 'sinred'].map((x) => revisarFoto(`https://t.ejemplo/${x}`, traer)));
  assert.deepEqual(como, ['va', 'no', 'no', 'duda', 'duda']);
  assert.equal(await revisarFoto('/api/produccion/1/foto?v=2', traer), 'va');
});

test('elegir: la primera que anda y, si no se sabe, la primera dudosa', async () => {
  const elegir = async (...xs) => { const us = xs.map((x) => `https://t.ejemplo/${x}`); return elegirFoto(us, await revisarFotos(us, traer))?.split('/').pop() ?? null; };
  assert.equal(await elegir('404', 'caida', 'viva'), 'viva');
  assert.equal(await elegir('404', 'caida'), 'caida');
  assert.equal(await elegir('404', 'portada'), null);
  assert.equal(await elegir(), null);
});

test('bajar: adentro del mail, con tope por foto y en total', async () => {
  const f = await bajarFotos({}, ['https://t.ejemplo/viva', 'https://t.ejemplo/viva', null, 'https://t.ejemplo/404', 'https://t.ejemplo/pesada'], traer);
  assert.deepEqual([...f.keys()], ['https://t.ejemplo/viva']);
  assert.equal(new TextDecoder().decode(f.get('https://t.ejemplo/viva').bytes), 'foto');
  assert.equal((await bajarFotos({}, [1, 2, 3, 4].map((n) => `https://t.ejemplo/mediana${n}`), traer)).size, 2);
});
