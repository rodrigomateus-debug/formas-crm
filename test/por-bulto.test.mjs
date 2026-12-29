// La cuenta de los bultos (web/src/porBulto.ts, docs/DEPOSITO.md), sin pantalla: cualquier orden de cambios deja algo que cierra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cadaBulto, conBultos, conCadaBulto, conEntran, llenar, modoDe, recalcular, resumenBultos, topesDe } from '../web/src/porBulto.ts';

const poner = (total, rs, k, c) => recalcular(total, rs.map((r, i) => (i === k ? { ...r, ...c } : r)));

test('por bulto: dos medidas, el resto va en la segunda y se recalcula al cambiar la primera', () => {
  let rs = [{ cantidad: null }];
  rs = poner(5000, rs, 0, conEntran(5000, rs, 0, 300));
  assert.equal(rs[0].cantidad, 17);
  rs = [...rs, { cantidad: null }];
  rs = poner(5000, rs, 0, conBultos(rs, 0, 10));
  assert.deepEqual([rs[0].cantidad, rs[0].por_caja], [10, 300]);
  assert.match(resumenBultos(5000, rs).texto, /Faltan 2\.000/);
  rs = poner(5000, rs, 1, conEntran(5000, rs, 1, 500));
  assert.equal(resumenBultos(5000, rs).texto, '10 bultos de 300 y 4 de 500');
  rs = poner(5000, rs, 0, conBultos(rs, 0, 5));
  assert.equal(rs[1].cantidad, 7);
  rs = poner(5000, rs, 0, conBultos(rs, 0, 17));
  assert.match(resumenBultos(5000, rs).texto, /Ya entra todo/);
});

test('por bulto: cualquier secuencia de cambios respeta lo último que se escribió y nunca dice que cierra si no suma', () => {
  let azar = 7; const n = (k) => { azar = (azar * 1103515245 + 12345) % 2147483648; return azar % k; };
  for (let v = 0; v < 400; v++) {
    const total = 1 + n(3000);
    let rs = [{ cantidad: null }];
    for (let paso = 0; paso < 12; paso++) {
      const k = n(rs.length), x = [null, 1, 2, 7, 50, total, total + 5, 12000][n(8)], hace = n(6);
      if (hace <= 1) { rs = poner(total, rs, k, conEntran(total, rs, k, x)); assert.equal(rs[k].por_caja ?? null, x); }
      else if (hace <= 3) { rs = poner(total, rs, k, conBultos(rs, k, x)); assert.equal(rs[k].cantidad, x); }
      else if (hace === 4 && rs.length < 3) rs = [...rs, { cantidad: null }];
      else if (hace === 5) {
        const hay = rs.reduce((a, r) => a + (r.cantidad ?? 0), 0);
        if (hay > 1 && hay <= 100 && hay <= total) {
          const xs = cadaBulto(total, rs); assert.equal(xs.length, hay);
          if (xs.every((y) => y > 0) && xs.reduce((a, b) => a + b, 0) === total) { rs = conCadaBulto(rs, xs); assert.deepEqual(rs.flatMap(topesDe), xs); assert.equal(modoDe(rs.at(-1)), 'bultos'); }
        } else if (rs.length > 1) rs = rs.slice(0, -1);
      }
      const r = resumenBultos(total, rs), ts = rs.flatMap(topesDe), xs = ts.length ? llenar(total, ts) : null;
      if (xs) assert.equal(Math.round(xs.reduce((a, b) => a + b, 0)), total);
      if (/ de /.test(r.texto) && !r.mal && ts.length) assert.ok(xs, `dice «${r.texto}» y no cierra: ${JSON.stringify(rs)} de ${total}`);
      assert.ok(r.texto);
    }
  }
});
