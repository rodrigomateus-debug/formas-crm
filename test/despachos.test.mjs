// Despachos en un expreso (src/worker/despachos.ts, pedido de Rodrigo del 21/12/2026): las entregas del día al mismo
// expreso van seguidas en el recorrido y, en la app del chofer, son una sola parada «v:» con la lista de envíos. No
// necesita el CRM corriendo. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { despachos, juntarExpresos } from '../src/worker/despachos.ts';

const porClave = new Map([
  ['p:a', { expreso: { nombre: 'Expreso Sierras' } }],
  ['e:1', { expreso: null }],
  ['p:b', { expreso: null }],
  ['p:c', { expreso: { nombre: 'EXPRESO  SIERRAS' } }],
  ['p:d', { expreso: { nombre: 'Vía Andina' } }],
]);

test('las entregas al mismo expreso quedan seguidas, donde iba la primera', () => {
  assert.deepEqual(juntarExpresos(['p:a', 'e:1', 'p:b', 'p:c', 'p:d'], porClave), ['p:a', 'p:c', 'e:1', 'p:b', 'p:d']);
  assert.deepEqual(juntarExpresos(['e:1', 'p:c', 'p:b', 'p:a'], porClave), ['e:1', 'p:c', 'p:a', 'p:b']);
  assert.deepEqual(juntarExpresos([], porClave), []);
});

const envio = (clave, nombre, cliente, extra = {}) => ({ clave, nombre, expreso: { guia: null, cliente }, fotos: 0, movimientos: [{ id: clave }], visita: null,
  envios: [{ clave, cliente, pdvs: [], guia: null, fotos: 0 }], ...extra });

test('para el chofer, las seguidas al mismo expreso son una parada con sus envíos', () => {
  const a = envio('p:a', 'Expreso Sierras', 'Cooperativa del Sur', { fotos: 1, envios: [{ clave: 'p:a', cliente: 'Cooperativa del Sur', pdvs: ['90022'], guia: 'G-1', fotos: 1 }] });
  const c = envio('p:c', 'EXPRESO SIERRAS', 'Librería Ombú');
  const otra = { clave: 'e:1', nombre: 'Imprenta', expreso: null, fotos: 0, movimientos: [], visita: null };
  const [x, y] = despachos([a, c, otra]);
  assert.equal(x.clave, 'v:p:a|p:c');
  assert.deepEqual(x.envios.map((e) => [e.clave, e.guia]), [['p:a', 'G-1'], ['p:c', null]]);
  assert.equal(x.movimientos.length, 2);
  assert.equal(x.fotos, 1);
  assert.equal(x.expreso.cliente, 'Cooperativa del Sur, Librería Ombú');
  assert.equal(y.clave, 'e:1');
  // Una sola entrega a un expreso queda como estaba (con su envío).
  assert.equal(despachos([a])[0].clave, 'p:a');
  // No se juntan si hay otra parada en el medio.
  assert.equal(despachos([a, otra, c]).length, 3);
});

test('el despacho está hecho cuando lo están todas sus entregas', () => {
  const hecho = { resultado: 'hecho', motivo: null, nota: null };
  const a = envio('p:a', 'X', 'A', { visita: hecho }), c = envio('p:c', 'X', 'C');
  assert.equal(despachos([a, c])[0].visita, null);
  assert.deepEqual(despachos([a, envio('p:c', 'X', 'C', { visita: hecho })])[0].visita, hecho);
  const fallo = { resultado: 'no_se_pudo', motivo: 'cerrado', nota: null };
  assert.deepEqual(despachos([a, envio('p:c', 'X', 'C', { visita: fallo })])[0].visita, fallo);
});
