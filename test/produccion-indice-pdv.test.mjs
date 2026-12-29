// Tabla de Producción más rápida (Rodrigo 18/12/2026: «a veces tarda mucho»). Las consultas que miran los artículos de
// cada PDV iban por el índice de es_pdv y recorrían todos los artículos por cada PDV (la lista leía unas 840.000 filas por
// carga, Salud del Hub). Con produccion_pdv_estado (migración 0172) van directo a los del PDV. Esta prueba no necesita el
// CRM: arma la base en memoria con todas las migraciones y mira el plan de SQLite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const RAIZ = new URL('../', import.meta.url).pathname;
const db = new DatabaseSync(':memory:');
for (const f of readdirSync(`${RAIZ}migrations`).filter((x) => x.endsWith('.sql')).sort()) {
  try { db.exec(readFileSync(`${RAIZ}migrations/${f}`, 'utf8')); } catch { /* las que dependen de algo de D1 */ }
}
const leer = (archivo) => readFileSync(`${RAIZ}src/worker/${archivo}`, 'utf8');
const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array((sql.match(/\?\d*/g) ?? []).length ? 1 : 0).fill(null)).map((p) => p.detail);
// Los artículos de un PDV (alias a o h en las subconsultas) tienen que ir por produccion_pdv_estado.
function vaPorElPdv(sql, alias) {
  const p = plan(sql);
  const suyos = p.filter((d) => new RegExp(`^SEARCH ${alias} `).test(d) && /pdv_task=/.test(d));
  assert.ok(suyos.length >= 1, p.join('\n'));
  for (const d of p.filter((x) => new RegExp(`^(SCAN|SEARCH) ${alias} `).test(x))) assert.match(d, /produccion_pdv_estado \(pdv_task=\? AND es_pdv=\?/, p.join('\n'));
}

test('la lista de Producción busca los artículos de cada PDV por su índice', () => {
  const src = leer('produccion.ts');
  const sql = /const pdvs = \(await db\.prepare\(`([\s\S]*?)`\)\s*\.bind/.exec(src)[1]
    .replace('${SELECT_PDV}', 'SELECT p.* FROM produccion p LEFT JOIN records r ON r.id = p.record_id AND r.archived = 0')
    .replaceAll('${CREADO_PDV}', 'p.creado');
  vaPorElPdv(sql, 'a');
  // Y los artículos de los PDV de la lista, también.
  assert.ok(plan("SELECT * FROM produccion WHERE es_pdv = 0 AND pdv_task IN (SELECT value FROM json_each('[]'))").some((d) => /produccion_pdv_estado/.test(d)));
});

test('«Listos para avanzar» y el Cronograma también', async () => {
  const avisos = /export async function pdvsParaAvanzar[\s\S]*?db\.prepare\(`([\s\S]*?)`\)\.bind/.exec(leer('produccionAvisos.ts'))[1];
  vaPorElPdv(avisos, 'a');
  // Las piezas de un artículo desglosado (kits.ts) van en la misma consulta, por el índice de su artículo.
  const kits = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(leer('kits.ts')).replace(/^import .*$/m, ''))}`);
  const mov = /const SELECT_MOV = `([\s\S]*?)`;/.exec(leer('cronograma.ts'))[1]
    .replaceAll("${PIEZAS_SQL('a')}", kits.PIEZAS_SQL('a')).replaceAll("${SIN_PIEZAS_SQL('a')}", kits.SIN_PIEZAS_SQL('a'));
  vaPorElPdv(mov, 'h');
  const p = plan(mov);
  assert.ok(p.some((d) => /^SEARCH pz .*kit_task=/.test(d)), p.join('\n'));
  assert.ok(p.some((d) => /^SEARCH kk .*task_id=/.test(d)), p.join('\n'));
});
