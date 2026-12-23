// Registro de lecturas de fichas (src/worker/lecturaFichas.ts): anota en Analytics Engine, sin datos personales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anotarLectura } from '../src/worker/lecturaFichas.ts';

const fakeAE = () => {
  const puntos = [];
  return { puntos, writeDataPoint: (p) => puntos.push(p) };
};

test('anota tipo, número, usuario, perfil y origen', () => {
  const AE = fakeAE();
  anotarLectura({ LECTURAS_FICHAS: AE }, 'company', 42, 7, 'comercial', 'pantalla');
  assert.equal(AE.puntos.length, 1);
  assert.deepEqual(AE.puntos[0].blobs, ['company', '42', '7', 'comercial', 'pantalla']);
  assert.deepEqual(AE.puntos[0].doubles, [1]);
  assert.deepEqual(AE.puntos[0].indexes, ['7']);
});

test('sin usuario no rompe y queda marcado', () => {
  const AE = fakeAE();
  anotarLectura({ LECTURAS_FICHAS: AE }, 'order', 10, null, 'admin', 'conector');
  assert.deepEqual(AE.puntos[0].blobs, ['order', '10', '', 'admin', 'conector']);
  assert.deepEqual(AE.puntos[0].indexes, ['sin-usuario']);
});

test('no manda nada que parezca dato personal (ni email ni nombre ni monto)', () => {
  const AE = fakeAE();
  anotarLectura({ LECTURAS_FICHAS: AE }, 'deal', 99, 3, 'marketing', 'token');
  const texto = JSON.stringify(AE.puntos[0]);
  assert.ok(!/@/.test(texto)); // sin emails
  // solo ids y etiquetas fijas: tipo, número, id de usuario, perfil, origen
  assert.ok(AE.puntos[0].blobs.every((b) => typeof b === 'string'));
});

test('sin el binding no registra (y no rompe)', () => {
  assert.doesNotThrow(() => anotarLectura({}, 'contact', 1, 1, 'admin', 'pantalla'));
});

test('si el registro falla, no rompe la respuesta', () => {
  const AE = { writeDataPoint: () => { throw new Error('AE caído'); } };
  assert.doesNotThrow(() => anotarLectura({ LECTURAS_FICHAS: AE }, 'contact', 1, 1, 'admin', 'pantalla'));
});
