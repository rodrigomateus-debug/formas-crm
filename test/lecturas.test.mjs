import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coordinarLecturas } from '../web/src/lecturas.ts';

const ocupada = new Error('ocupada');
const turno = () => new Promise(r => setImmediate(r));

test('el Hub comparte solo GET idénticos en curso y limita cuántos salen juntos', async () => {
  let activas = 0, pico = 0, n = 0;
  const c = coordinarLecturas(e => e === ocupada, () => {}, turno);
  const pedir = async () => {
    n++;
    pico = Math.max(pico, ++activas);
    await turno();
    activas--;
    return { filas: [1] };
  };
  const [a, b] = await Promise.all(['igual', 'igual', ...Array.from({ length: 16 }, (_, i) => String(i))].map(k => c.leer(k, pedir)));
  a.filas.push(2);
  assert.deepEqual(b.filas, [1]);
  assert.equal(n, 17);
  assert.equal(pico, 4);
  await c.leer('igual', pedir);
  assert.equal(n, 18);
});

test('cuatro lecturas con D1 ocupada comparten una recuperación, sin perder respuestas', async () => {
  const avisos = [], llamadas = [], esperas = [];
  const c = coordinarLecturas(e => e === ocupada, v => avisos.push(v), async ms => { esperas.push(ms); await turno(); });
  const leer = k => c.leer(k, async () => {
    llamadas.push(k);
    if (llamadas.length <= 6) throw ocupada;
    return k;
  });
  assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd', 'e'].map(leer)), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(llamadas.slice(0, 7), ['a','b','c','d','a','a','a']);
  assert.deepEqual(esperas, [1500, 3000, 6000]);
  assert.deepEqual(avisos, [true, false]);
  assert.equal(c.esperando(), false);
});

test('si D1 sigue ocupada el reintento tiene un límite y los demás errores se entregan al momento', async () => {
  let intentos = 0;
  const c = coordinarLecturas(e => e === ocupada, () => {}, turno);
  const lecturas = [1, 2, 3, 4, 5, 6].map(i => c.leer(String(i), async () => { intentos++; throw ocupada; }));
  for (const r of await Promise.allSettled(lecturas)) assert.equal(r.reason, ocupada);
  assert.equal(intentos, 8);
  await assert.rejects(c.leer('perfil', async () => { throw Error('Sin permiso'); }), /Sin permiso/);
  assert.equal(await c.leer('otra', async () => 4), 4);
});
