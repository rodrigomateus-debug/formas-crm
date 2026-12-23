// Desde la raíz, con Node 24. Solo datos sintéticos. Ver docs/ARQUITECTURA.md.
// SQLite corre en memoria. La prueba opcional de portabilidad usa tablas temporales de PostgreSQL local.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const fuente = readFileSync('src/worker/productos.ts', 'utf8');
const consulta = /export async function reatarPendientes[\s\S]*?prepare\(`([\s\S]*?)`\)/.exec(fuente)[1];
const anterior = `SELECT DISTINCT li.record_id FROM line_items li WHERE li.clickup_task IS NULL
  AND EXISTS (SELECT 1 FROM produccion pr WHERE pr.record_id = li.record_id AND pr.es_pdv = 0
    AND pr.task_id NOT IN (SELECT x.clickup_task FROM line_items x WHERE x.record_id = li.record_id AND x.clickup_task IS NOT NULL))
  ORDER BY RANDOM() LIMIT 60`;

// Hay dos renglones sueltos por pedido impar. Un artículo siempre está usado, otro está
// disponible cada cinco pedidos. Un PDV nunca cuenta como artículo.
const datos = `
  CREATE TEMP TABLE pedidos_prueba AS WITH RECURSIVE n(i) AS (
    SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 20000
  ) SELECT i FROM n;
  INSERT INTO line_items(record_id, clickup_task)
    SELECT i, 'usado-' || i FROM pedidos_prueba
    UNION ALL SELECT i, CASE WHEN i%2 = 0 THEN 'b-' || i END FROM pedidos_prueba
    UNION ALL SELECT i, CASE WHEN i%2 = 0 THEN 'c-' || i END FROM pedidos_prueba;
  INSERT INTO produccion(record_id, task_id, pdv_task, es_pdv)
    SELECT i, 'pdv-' || i, 'pdv-' || i, 1 FROM pedidos_prueba
    UNION ALL SELECT i, 'usado-' || i, 'pdv-' || i, 0 FROM pedidos_prueba
    UNION ALL SELECT i, 'libre-' || i, 'pdv-' || i, 0 FROM pedidos_prueba WHERE i%5 = 0;
  INSERT INTO settings(key, value) VALUES ('reatar_cursor', '0');`;

function medir(fn) {
  fn();
  const tiempos = [];
  for (let i = 0; i < 15; i++) {
    const t = performance.now();
    fn();
    tiempos.push(performance.now() - t);
  }
  return tiempos.sort((a, b) => a - b)[7].toFixed(2);
}

const db = new DatabaseSync(':memory:');
const migraciones = readdirSync('migrations').filter(x => x.endsWith('.sql')).sort();
for (const f of migraciones.filter(f => f < '0209')) db.exec(readFileSync('migrations/' + f, 'utf8'));
db.exec(datos);
const azar = db.prepare(anterior);
const antes = medir(() => azar.all());
db.exec(readFileSync('migrations/0209_mantenimiento.sql', 'utf8'));
const tramo = db.prepare(consulta);
const candidatos = filas => filas.filter(r => r.pendiente).map(r => r.record_id);
const cursor = db.prepare("UPDATE settings SET value = ? WHERE key = 'reatar_cursor'");
const esperado = [];
for (let desde = 0; desde < 20000; desde += 200) {
  cursor.run(String(desde));
  esperado.push(...candidatos(tramo.all(100)));
}
assert.deepEqual(esperado, Array.from({ length: 2000 }, (_, i) => 10 * i + 5));
cursor.run('0');
console.log('SQLite · mediana de 15 pruebas del selector, sin vincular artículos');
console.log('Una selección al azar de 60 pedidos (ms)', antes);
console.log('Un tramo de hasta 100 pedidos (ms)', medir(() => tramo.all(100)));
console.log('30 tramos de 2 candidatos con avance del cursor (ms)', medir(() => {
  cursor.run('0');
  for (let i = 0; i < 30; i++) {
    const segundo = candidatos(tramo.all(100))[1];
    assert.equal(segundo, 20 * i + 15);
    cursor.run(String(segundo));
  }
}));
db.close();

if (process.argv.includes('--postgres-local')) {
  const host = process.env.PGHOST;
  assert.ok(host && isAbsolute(host), 'Indicá en PGHOST el directorio del socket de PostgreSQL local.');
  const { Client } = createRequire(import.meta.url)('pg');
  const pg = new Client({ host, database: 'postgres', connectionTimeoutMillis: 3000 });
  await pg.connect();
  try {
    await pg.query(`BEGIN;
      SET LOCAL search_path = pg_temp;
      SET LOCAL statement_timeout = '10s';
      CREATE TEMP TABLE settings (key text PRIMARY KEY, value text);
      CREATE TEMP TABLE line_items (record_id integer NOT NULL, clickup_task text);
      CREATE TEMP TABLE produccion (record_id integer, task_id text PRIMARY KEY, pdv_task text, es_pdv integer);
      CREATE INDEX line_items_pedido ON line_items(record_id);
      CREATE INDEX line_items_sin_articulo ON line_items(record_id) WHERE clickup_task IS NULL;
      CREATE INDEX produccion_pedido_es_pdv ON produccion(record_id, es_pdv);
      ${datos}
      ANALYZE line_items;
      ANALYZE produccion;`);
    const sql = consulta.replace(' INDEXED BY line_items_sin_articulo', '').replace('?', '$1');
    const obtenidos = [];
    for (let desde = 0; desde < 20000; desde += 200) {
      await pg.query("UPDATE settings SET value = $1 WHERE key = 'reatar_cursor'", [String(desde)]);
      obtenidos.push(...candidatos((await pg.query(sql, [100])).rows));
    }
    assert.deepEqual(obtenidos, esperado);
    console.log('PostgreSQL local · coinciden los', obtenidos.length, 'pedidos y su orden');
    const plan = await pg.query('EXPLAIN (ANALYZE, BUFFERS) ' + sql, [100]);
    console.log(plan.rows.map(r => r['QUERY PLAN']).join('\n'));
  } finally {
    try { await pg.query('ROLLBACK'); } finally { await pg.end(); }
  }
}
