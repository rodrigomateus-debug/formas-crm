// Publicaciones seguras (Salud del Hub, PR D del plan unificado; pedido de Rodrigo del 17/12/2026: «nunca debería dejar de
// funcionar»; docs/SALUD.md).
//
// Al publicar, las migraciones se aplican ANTES de subir el código nuevo (package.json «deploy»). Si la publicación falla
// después de migrar (como el error 10013 de Cloudflare del 15/12), queda andando el código VIEJO con la base NUEVA. Por eso
// toda migración tiene que ser compatible con el código anterior: solo agregar (tablas, columnas, índices), nunca borrar ni
// renombrar algo que el código viejo todavía usa.
//
// Esta prueba no necesita el servidor: lee migrations/ y falla si una migración nueva borra o renombra una tabla o una
// columna. Si de verdad hace falta (por ejemplo, borrar una columna que ningún código usa desde hace una publicación), la
// migración lleva un comentario `-- seguro: <por qué el código anterior no la usa>`, que queda a la vista en el PR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../migrations/', import.meta.url).pathname;
// Las que ya estaban publicadas antes de esta regla (17/12/2026) y no se pueden cambiar.
const ANTERIORES = new Set(['0074_ordenes_compra_por_informe.sql', '0097_cronograma_horario_notas_demasia.sql', '0097_ingreso_impresor.sql', '0099_entregas_por_lugar.sql']);
const PELIGROSO = [
  [/\bDROP\s+TABLE\b/i, 'borra una tabla'],
  [/\bDROP\s+COLUMN\b/i, 'borra una columna'],
  [/\bRENAME\s+(?:COLUMN\b|TO\b)/i, 'renombra una tabla o una columna'],
];
// Sin comentarios, para no confundir un «-- drop table» explicado con la sentencia.
const sinComentarios = (sql) => sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('las migraciones nuevas no borran ni renombran (o explican por qué es seguro)', () => {
  const malas = [];
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql')).sort()) {
    if (ANTERIORES.has(f)) continue;
    const sql = readFileSync(DIR + f, 'utf8');
    if (/--\s*seguro:\s*\S/.test(sql)) continue;
    for (const [re, que] of PELIGROSO) if (re.test(sinComentarios(sql))) malas.push(`${f}: ${que}`);
  }
  assert.deepEqual(malas, [], 'Una migración nueva borra o renombra algo que el código anterior puede estar usando. Hacelo en dos '
    + 'publicaciones (primero el código deja de usarlo, después se borra) y agregá «-- seguro: <motivo>» en la segunda.');
});

test('la regla detecta lo que tiene que detectar', () => {
  const peligro = (sql) => PELIGROSO.some(([re]) => re.test(sinComentarios(sql)));
  assert.ok(peligro('ALTER TABLE records DROP COLUMN props;'));
  assert.ok(peligro('DROP TABLE IF EXISTS viejas;'));
  assert.ok(peligro('ALTER TABLE a RENAME TO b;'));
  assert.ok(peligro('ALTER TABLE a RENAME COLUMN x TO y;'));
  assert.ok(!peligro('CREATE TABLE t (id INTEGER); -- después se podría hacer DROP TABLE'));
  assert.ok(!peligro('ALTER TABLE a ADD COLUMN b TEXT; CREATE INDEX i ON a (b); DROP INDEX IF EXISTS viejo;'));
});

test('las migraciones nuevas no repiten número', () => {
  const nums = readdirSync(DIR).filter((x) => x.endsWith('.sql')).map((x) => x.slice(0, 4));
  // Puede haber huecos (PRs que no salieron) y hay números repetidos de antes de esta regla (hasta 0169; la 0168 está dos veces y ya corrió en producción, no se renombra): solo se controla
  // que las nuevas no repitan número. Wrangler las aplica por nombre completo, así que un repetido no rompe, pero confunde.
  const repetidos = nums.filter((n, i) => nums.indexOf(n) !== i && n > '0169');
  assert.deepEqual(repetidos, [], 'Dos migraciones con el mismo número: renumerá la tuya.');
});
