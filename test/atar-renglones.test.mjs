// Dos productos distintos con el mismo SKU genérico y la misma cantidad (22/12/2026): cada renglón conserva su artículo al
// releer el pedido, y los que lo habían perdido lo recuperan en el orden del pedido. Funciones puras (atarRenglones.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atarPorOrden, conservarAtados } from '../src/worker/atarRenglones.ts';

const r = (description, quantity = 200, clickup_task = null, code = 'PICPS_GE_1') => ({ code, description, quantity, clickup_task });
const art = (task_id, nombre = 'PRODUCCION SIMPLE GENERICO', cantidad = 200, estado = 'pdv') => ({ task_id, codigo: 'PICPS_GE_1', cantidad, nombre, estado });

test('releer conserva el artículo de cada renglón', () => {
  const viejos = [r('Mazo A', 200, 'hub-1'), r('Mazo B', 200, 'hub-2')];
  assert.deepEqual(conservarAtados(viejos, [r('Mazo A'), r('Mazo B')]), ['hub-1', 'hub-2']);
  assert.deepEqual(conservarAtados(viejos, [r('Mazo B'), r('Mazo A')]), ['hub-2', 'hub-1'], 'aunque cambie el orden');
  assert.deepEqual(conservarAtados(viejos, [r('Mazo A', 300), r('Mazo B')]), ['hub-1', 'hub-2'], 'cambió una cantidad');
  assert.deepEqual(conservarAtados(viejos, [r('Mazo A'), r('Mazo C')]), ['hub-1', 'hub-2'], 'cambió una descripción');
  assert.deepEqual(conservarAtados([r('.', 200, 'hub-1'), r('.', 200, 'hub-2')], [r('Mazo A'), r('Mazo B')]), ['hub-1', 'hub-2'], 'se completaron las dos');
});

test('si se sacó o se sumó uno, no se adivina', () => {
  const viejos = [r('Mazo A', 200, 'hub-1'), r('Mazo B', 200, 'hub-2')];
  assert.deepEqual(conservarAtados(viejos, [r('Mazo B')]), ['hub-2']);
  assert.deepEqual(conservarAtados(viejos, [r('Mazo C')]), [null]);
  assert.deepEqual(conservarAtados(viejos, [r('Mazo A'), r('Mazo B'), r('Mazo C')]), ['hub-1', 'hub-2', null]);
  assert.deepEqual(conservarAtados(viejos, [r('Mazo A'), r('Mazo B')], [null, 'hub-1']), ['hub-2', 'hub-1'], 'un artículo no va en dos renglones');
});

test('los que perdieron su artículo se atan en orden solo si son iguales entre sí', () => {
  const sueltos = [r('Mazo A'), r('Mazo B')];
  assert.deepEqual(atarPorOrden(sueltos, [art('hub-1'), art('hub-2')]), [[0, 'hub-1'], [1, 'hub-2']]);
  assert.deepEqual(atarPorOrden(sueltos, [art('hub-1'), art('hub-2', 'Otro nombre')]), [], 'uno ya tiene otro nombre');
  assert.deepEqual(atarPorOrden(sueltos, [art('hub-1')]), [], 'falta un artículo');
  assert.deepEqual(atarPorOrden(sueltos, [art('86abc'), art('86abd')]), [], 'los de ClickUp no');
  assert.deepEqual(atarPorOrden([r('Mazo A', 200, 'hub-1'), r('Mazo B')], [art('hub-1'), art('hub-2')]), [[1, 'hub-2']]);
});
