// Solidez de la base (guardia del 22/12/2026, migración 0206): buscar los artículos de Producción de un pedido tiene que
// ir por el pedido. Antes SQLite elegía el índice de es_pdv y recorría todos los artículos cada vez (en el tablero de
// Pedidos, tres veces por tarjeta). Arma la base con las migraciones, sin el servidor, y mira el plan de las consultas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const db = new DatabaseSync(':memory:');
for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) {
  db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
}
const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((p) => p.detail);
const POR_PEDIDO = /produccion_pedido_es_pdv \(record_id=\? AND es_pdv=\?\)/;

test('la tarea que ata renglones con artículos busca por el pedido', () => {
  const src = readFileSync(RAIZ + 'src/worker/productos.ts', 'utf8');
  const sql = /export async function reatarPendientes[\s\S]*?prepare\(`([\s\S]*?)`\)/.exec(src)[1];
  const p = plan(sql);
  assert.ok(p.some((d) => POR_PEDIDO.test(d)), p.join('\n'));
});

test('las cuentas de productos de cada tarjeta de Pedidos buscan por el pedido', () => {
  const src = readFileSync(RAIZ + 'src/worker/produccion.ts', 'utf8');
  const tarjeta = /export const PRODUCCION_TARJETA_SQL = `([\s\S]*?)`;/.exec(src)[1];
  // El filtro tal cual está en el código, sin los servicios ni los kits (van por su propio índice).
  const filtros = [...tarjeta.matchAll(/FROM produccion pr WHERE (pr\.record_id = r\.id AND pr\.es_pdv = 0 AND pr\.estado NOT IN \([^)]*\))/g)].map((m) => m[1]);
  assert.equal(filtros.length, 3);
  for (const f of filtros) {
    const p = plan(`SELECT r.id, (SELECT COUNT(DISTINCT pr.task_id) FROM produccion pr WHERE ${f}) FROM records r WHERE r.id IN (1, 2)`);
    assert.ok(p.some((d) => POR_PEDIDO.test(d)), p.join('\n'));
  }
});

test('ninguna consulta escrita tal cual busca por pedido y es_pdv recorriendo todos los artículos', () => {
  const malas = [];
  let vistas = 0;
  for (const f of readdirSync(RAIZ + 'src/worker').filter((x) => x.endsWith('.ts'))) {
    const src = readFileSync(RAIZ + 'src/worker/' + f, 'utf8');
    for (const m of src.matchAll(/(['`])(SELECT (?:(?!\1)[\s\S])*?FROM produccion WHERE (?:record_id = \? AND es_pdv = [01]|es_pdv = [01] AND record_id = \?)(?:(?!\1)[\s\S])*?)\1/g)) {
      if (m[2].includes('${')) continue;
      vistas++;
      const p = plan(m[2]);
      if (p.some((d) => /idx_produccion_talles_v/.test(d))) malas.push(`${f}: ${m[2].slice(0, 120)}\n${p.join('\n')}`);
    }
  }
  assert.ok(vistas >= 5, `se esperaban varias consultas y se vieron ${vistas}`);
  assert.deepEqual(malas, []);
});
