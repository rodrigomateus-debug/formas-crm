// Lista de proveedores e impresores (listaOpciones en src/worker/produccion.ts): contaba los productos de cada opción
// recorriendo Producción entera por cada una (13 s por vez, Salud del Hub del 18/12/2026). Ahora cada conteo va por su
// índice (migración 0170). Esta prueba no necesita el CRM: arma la base en memoria con todas las migraciones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const db = new DatabaseSync(':memory:');
for (const f of readdirSync(`${RAIZ}migrations`).filter((x) => x.endsWith('.sql')).sort()) {
  try { db.exec(readFileSync(`${RAIZ}migrations/${f}`, 'utf8')); } catch { /* las que dependen de algo de D1 */ }
}
const src = readFileSync(`${RAIZ}src/worker/produccion.ts`, 'utf8');
const sql = /export async function listaOpciones[\s\S]*?const ops = \(await db\.prepare\(`([\s\S]*?)`\)\.all/.exec(src)[1]
  .replace(/\$\{mailDeEmpresaSql\('r'\)\}/, 'r.email');

test('cada conteo de usos va por el índice de proveedor o impresor', () => {
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((p) => p.detail);
  const deProduccion = plan.filter((d) => /\b(SCAN|SEARCH) a\b/.test(d));
  assert.ok(deProduccion.length >= 2, plan.join('\n'));
  for (const d of deProduccion) assert.match(d, /idx_produccion_(proveedor|impresor) \((proveedor|impresor)=\?/, plan.join('\n'));
});

test('los usos y los abiertos dan lo mismo que antes', () => {
  db.exec(`INSERT INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('proveedor', 'p1', 'Proveedor Uno', 1), ('impresor', 'p1', 'Impresor Uno', 2), ('impresor', 'i2', 'Impresor Dos', 3)`);
  const fila = db.prepare(`INSERT INTO produccion (task_id, pdv_task, es_pdv, estado, proveedor, impresor) VALUES (?, 'pdv', ?, ?, ?, ?)`);
  fila.run('a', 0, 'en el impresor', 'p1', 'i2');
  fila.run('b', 0, 'entregados', 'p1', 'p1');
  fila.run('c', 1, 'en el impresor', 'p1', null); // fila del PDV: no cuenta
  fila.run('d', 0, 'anulado', null, 'i2');
  const r = Object.fromEntries(db.prepare(sql).all().map((o) => [`${o.campo}:${o.option_id}`, [o.usos, o.abiertos]]));
  assert.deepEqual(r['proveedor:p1'], [2, 1]);
  assert.deepEqual(r['impresor:p1'], [1, 0]);
  assert.deepEqual(r['impresor:i2'], [2, 1]);
});
