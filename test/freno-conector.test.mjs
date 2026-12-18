// Freno de escrituras del conector (src/worker/frenoConector.ts, docs/SALUD.md): espera un poco y después se rinde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hayCupo, FRENO_POR_MINUTO, MENSAJE_FRENO } from '../src/worker/frenoConector.ts';

const freno = (respuestas) => {
  const claves = [];
  return { claves, limit: async ({ key }) => { claves.push(key); return { success: respuestas.length ? respuestas.shift() : false }; } };
};
const sinDormir = async () => {};

test('sin el binding no frena', async () => {
  assert.equal(await hayCupo(undefined, 1, sinDormir), true);
});

test('con cupo pasa de una, por usuario', async () => {
  const f = freno([true]);
  assert.equal(await hayCupo(f, 7, sinDormir), true);
  assert.deepEqual(f.claves, ['u:7']);
});

test('pasado, espera y entra cuando se libera', async () => {
  const f = freno([false, false, true]);
  let esperas = 0;
  assert.equal(await hayCupo(f, 7, async () => { esperas++; }), true);
  assert.equal(esperas, 2);
});

test('si sigue pasado, se rinde después de esperar', async () => {
  const f = freno([]);
  assert.equal(await hayCupo(f, 7, sinDormir), false);
  assert.equal(f.claves.length, 5);
  assert.match(MENSAJE_FRENO, new RegExp(`${FRENO_POR_MINUTO} cambios por minuto`));
});

test('si el freno falla, no traba el conector', async () => {
  assert.equal(await hayCupo({ limit: async () => { throw new Error('caído'); } }, 7, sinDormir), true);
});
