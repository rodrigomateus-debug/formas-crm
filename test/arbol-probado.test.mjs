// Main no repite la suite si el árbol exacto ya la pasó en el PR (scripts/arbol-probado.mjs, .github/workflows/deploy.yml).
// Lo que se cuida acá: ante cualquier duda, la suite se corre. No necesita el servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buscarProbado, nombreMarca } from '../scripts/arbol-probado.mjs';

const REPO = 'formas/hub', ARBOL = 'a'.repeat(40);
const marca = (x = {}) => ({ name: nombreMarca(ARBOL), expired: false, workflow_run: { id: 7, repository_id: 1, head_repository_id: 1 }, ...x });
const corrida = (x = {}) => ({ id: 7, status: 'completed', conclusion: 'success', path: '.github/workflows/deploy.yml', repository: { full_name: REPO }, head_repository: { full_name: REPO }, ...x });
const buscar = (m, r) => buscarProbado(ARBOL, REPO, async (ruta) => (ruta.includes('/artifacts?') ? { artifacts: m } : r));

test('el árbol que pasó la suite en una rama propia vale', async () => {
  assert.equal((await buscar([marca()], corrida()))?.id, 7);
});

test('sin marca, vencida, de otro árbol, de un fork o de una corrida que no terminó en verde: no vale', async () => {
  assert.equal(await buscar([], corrida()), null);
  assert.equal(await buscar([marca({ expired: true })], corrida()), null);
  assert.equal(await buscar([marca({ name: nombreMarca('b'.repeat(40)) })], corrida()), null);
  assert.equal(await buscar([marca({ workflow_run: { id: 7, repository_id: 1, head_repository_id: 2 } })], corrida()), null);
  assert.equal(await buscar([marca({ workflow_run: { id: 7 } })], corrida()), null);
  for (const mal of [{ conclusion: 'failure' }, { conclusion: 'cancelled' }, { status: 'in_progress', conclusion: null }, { path: '.github/workflows/otro.yml' }, { head_repository: { full_name: 'otro/hub' } }, { head_repository: null }]) {
    assert.equal(await buscar([marca()], corrida(mal)), null, JSON.stringify(mal));
  }
});

test('el workflow publica solo con la suite en verde o con el árbol ya probado', () => {
  const yml = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.ok(yml.includes("((needs.test.result == 'success' && needs.tipos.result == 'success') || (needs.test.result == 'skipped' && needs.tipos.result == 'skipped' && needs.ya-probado.result == 'success' && needs.ya-probado.outputs.probado == 'si'))"));
  assert.ok(yml.includes("if: ${{ !cancelled() && needs.ya-probado.outputs.probado != 'si' }}"));
});
