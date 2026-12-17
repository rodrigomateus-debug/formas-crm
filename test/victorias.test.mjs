import test from 'node:test';
import assert from 'node:assert/strict';
import { conEscenario, victoriaPorMonto } from '../web/src/victorias.ts';
import { TRAVESIAS } from '../web/src/travesias.ts';

const cortes = [
  [293_000, 200], [439_500, 300], [732_500, 500], [1_465_000, 1000],
  [2_197_500, 1500], [2_930_000, 2000], [4_395_000, 3000], [8_790_000, 6000],
  [14_650_000, 10000], [43_950_000, 30000], [87_900_000, 60000],
];

test('Cada ticket cambia de festejo al alcanzar el corte, en ARS y USD', () => {
  let anterior = victoriaPorMonto(0);
  for (const [pesos, dolares] of cortes) {
    const actual = victoriaPorMonto(pesos, 'ARS');
    assert.equal(actual.desde, pesos);
    assert.equal(victoriaPorMonto(String(pesos)), actual);
    assert.equal(victoriaPorMonto(pesos - .01), anterior);
    assert.equal(victoriaPorMonto(dolares, 'USD'), actual);
    assert.equal(victoriaPorMonto(dolares - .01, 'USD'), anterior);
    assert.ok(actual.ms > anterior.ms);
    assert.ok(actual.lluvia >= anterior.lluvia);
    assert.equal(conEscenario(actual), pesos >= 2_930_000);
    anterior = actual;
  }
});

test('La escala tiene un mínimo seguro y un único máximo desde 87,9 millones', () => {
  for (const monto of [null, undefined, '', 'sin monto', NaN, Infinity, -50, 0, 292_999]) {
    assert.equal(victoriaPorMonto(monto).desde, 0);
  }
  assert.equal(victoriaPorMonto(87_899_999).escena, 'ovni');
  assert.equal(victoriaPorMonto(87_900_000).escena, 'cohete');
  assert.equal(victoriaPorMonto(500_000_000), victoriaPorMonto(87_900_000));
});

test('Cada uno de los once cortes tiene su propio gesto o viaje', () => {
  assert.deepEqual(cortes.map(([pesos]) => victoriaPorMonto(pesos).escena),
    ['doble', 'giro', 'estrella', 'facha', 'foto', 'baile', 'disco', 'regalo', 'globo', 'ovni', 'cohete']);
});

test('La película de Mili cambia en los mismos once cortes y conserva el final de los silbatos', () => {
  const funcion = (importe, moneda) => TRAVESIAS[victoriaPorMonto(importe, moneda).escena];
  const peliculas = [funcion(null)];
  for (const [pesos, dolares] of cortes) {
    const actual = funcion(pesos);
    assert.equal(actual, funcion(dolares, 'USD'));
    assert.equal(funcion(pesos - 1), peliculas.at(-1));
    assert.ok(actual.ms > peliculas.at(-1).ms);
    if (pesos < 14_650_000) assert.ok(actual.ms <= 7719);
    else assert.ok(actual.ms >= 7719 + 4150 + 500);
    peliculas.push(actual);
  }
  assert.equal(new Set(peliculas.map(v => v.escena)).size, 12);
  assert.equal(funcion(0).escena, 'silbido');
  assert.equal(funcion(87_900_000).escena, 'luna');
});
