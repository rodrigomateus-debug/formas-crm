// La suite repartida en partes (scripts/pruebas-por-partes.mjs) no puede dejar una prueba afuera. No necesita el servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archivosDePrueba, repartir } from '../scripts/pruebas-por-partes.mjs';

const YML = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

test('entre todas las partes corren todos los archivos, cada uno una vez', () => {
  const todos = archivosDePrueba();
  assert.ok(todos.length > 200);
  for (const n of [1, 2, 6, 9]) assert.deepEqual(repartir(todos, n).flat().sort(), todos);
});

test('un archivo nuevo, sin tiempo medido, también entra', () => {
  assert.deepEqual(repartir(['nueva.test.mjs', 'otra.test.mjs'], 2, {}).flat().sort(), ['nueva.test.mjs', 'otra.test.mjs']);
});

test('el workflow corre todas las partes que dice', () => {
  const partes = JSON.parse(YML.match(/^\s+parte: (\[[^\]]+\])/m)[1]);
  const total = Number(YML.match(/pruebas-por-partes\.mjs \$\{\{ matrix\.parte \}\} (\d+)/)[1]);
  assert.deepEqual(partes, Array.from({ length: total }, (_, i) => i + 1));
  // Si falla una parte, no se publica: el resultado de `test` es el de todas juntas.
  assert.ok(!/continue-on-error[^\n]*\n[^\n]*pruebas-por-partes/.test(YML));
});

test('ninguna prueba abre la base con otro proceso mientras el servidor la usa (docs/BUGS.md, 16)', () => {
  const abre = new RegExp(["wrangler', *'", "d1'"].join(''));
  const malas = archivosDePrueba().filter((f) => abre.test(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')));
  assert.deepEqual(malas, [], 'Usá enLaBase(sql) de test/enLaBase.mjs.');
});
