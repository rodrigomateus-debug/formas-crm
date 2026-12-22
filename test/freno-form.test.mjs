// Freno del formulario web público (src/worker/frenoForm.ts): corta por IP sin tocar la base y sin esperar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formPermitido, FORM_POR_MINUTO, MENSAJE_FRENO_FORM } from '../src/worker/frenoForm.ts';

const freno = (respuestas) => {
  const claves = [];
  return { claves, limit: async ({ key }) => { claves.push(key); return { success: respuestas.length ? respuestas.shift() : false }; } };
};

test('sin el binding deja pasar (no perder leads)', async () => {
  assert.equal(await formPermitido(undefined, '1.2.3.4'), true);
});

test('con cupo pasa, por IP', async () => {
  const f = freno([true]);
  assert.equal(await formPermitido(f, '1.2.3.4'), true);
  assert.deepEqual(f.claves, ['form:1.2.3.4']);
});

test('varios envíos de una misma IP de oficina pasan mientras haya cupo', async () => {
  const f = freno([true, true, true, true, true]);
  for (let i = 0; i < 5; i++) assert.equal(await formPermitido(f, '200.100.50.10'), true);
  assert.equal(f.claves.length, 5);
  assert.ok(f.claves.every((k) => k === 'form:200.100.50.10'));
});

test('pasado el límite, corta al toque (sin esperar)', async () => {
  const f = freno([false]);
  assert.equal(await formPermitido(f, '1.2.3.4'), false);
  assert.equal(f.claves.length, 1); // una sola llamada, no reintenta
});

test('si el freno falla, deja pasar', async () => {
  assert.equal(await formPermitido({ limit: async () => { throw new Error('caído'); } }, '1.2.3.4'), true);
  assert.ok(FORM_POR_MINUTO > 0 && MENSAJE_FRENO_FORM.length > 0);
});
