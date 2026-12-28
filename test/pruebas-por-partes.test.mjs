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

// Todas las pruebas de una parte comparten la base. Si dos sortean su número de PDV (o de remito, NC, tarea) en el mismo
// rango, cada tanto les toca el mismo y falla una, sin que nadie haya roto nada. Cada archivo sortea en un rango solo suyo.
const RANGO = /([\d_]+) \+ Math\.floor\(Math\.random\(\) \* ([\d_e]+)\)(?: \* (\d+))?/g;
const num = (x) => Number(x.replaceAll('_', ''));
const rangosDe = (archivo, texto) => [...texto.matchAll(RANGO)]
  .map(([, desde, ancho, paso]) => ({ archivo, desde: num(desde), hasta: num(desde) + num(ancho) * Number(paso ?? 1) - 1 }))
  .filter((r) => r.desde >= 10000);   // más chicos son alturas de calles, no identifican nada
const choques = (rangos) => rangos.flatMap((a, i) => rangos.slice(i + 1)
  .filter((b) => a.archivo !== b.archivo && a.desde <= b.hasta && b.desde <= a.hasta)
  .map((b) => `${a.archivo} (${a.desde} a ${a.hasta}) y ${b.archivo} (${b.desde} a ${b.hasta})`));

test('cada prueba sortea sus números en un rango propio (docs/BUGS.md, 16)', () => {
  const sorteo = (n) => `${n} + Math.floor(Math.random() * 9000)`;
  assert.equal(choques([...rangosDe('a', sorteo(70000)), ...rangosDe('b', sorteo('78_000'))]).length, 1, 'se da cuenta si se pisan');
  assert.equal(choques([...rangosDe('a', sorteo(70000)), ...rangosDe('b', sorteo(80000))]).length, 0);

  const rangos = archivosDePrueba().flatMap((f) => rangosDe(f, readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')));
  assert.ok(rangos.length > 40, 'encuentra los sorteos');
  const libre = Math.ceil((Math.max(...rangos.filter((r) => r.desde < 7_000_000).map((r) => r.hasta)) + 1) / 10000) * 10000;
  assert.deepEqual(choques(rangos), [], `Dos pruebas sortean en el mismo rango. El próximo libre arranca en ${libre}.`);
});
