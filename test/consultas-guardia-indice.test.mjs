// Solidez de la base (guardia del 23/12/2026, migración 0218): cinco consultas que se repiten todo el día arrancaban por la
// tabla equivocada o no podían usar su índice. Arma la base con las migraciones, sin el servidor, y mira el plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const db = new DatabaseSync(':memory:');
for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) {
  db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
}
const fuente = (f) => readFileSync(RAIZ + 'src/worker/' + f, 'utf8');
const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((p) => p.detail);
const sacar = (f, re) => { const m = re.exec(fuente(f)); assert.ok(m, `no encontré la consulta en ${f}: ¿cambió?`); return m[1]; };
const empieza = (p, re) => { const i = p.findIndex((d) => /^(SEARCH|SCAN)/.test(d)); assert.match(p[i] ?? '', re, p.join('\n')); };

test('los pedidos con chat interno arrancan por los mensajes internos, con lista o sin ella', () => {
  const sql = sacar('conversacion.ts', /export async function internos[\s\S]*?prepare\(`([\s\S]*?)`\)\.bind\(ctx/);
  const visible = "(r.object_type = 'order' OR (r.object_type IN ('contact', 'deal') AND EXISTS (SELECT 1 FROM associations pa WHERE pa.to_id = r.id AND pa.from_type = 'order')))";
  for (const lista of ['', 'AND m.record_id IN (SELECT value FROM json_each(?2))']) {
    const armada = sql.replace(/\$\{lista \?[^}]*\}/, lista).replace(/\$\{visibleSql\([^}]*\}/, visible);
    assert.ok(!armada.includes('${'), armada);
    const p = plan(armada);
    empieza(p, /^(SCAN|SEARCH) m USING (COVERING )?INDEX mensajes_interno/);
    assert.ok(p.some((d) => /SEARCH r USING INTEGER PRIMARY KEY/.test(d)), p.join('\n'));
  }
});

test('el negocio que espera un pedido se busca por lo asociado a la empresa', () => {
  const p = plan(sacar('vinculos.ts', /prepare\(`(SELECT d\.id, d\.pipeline_id FROM associations a[\s\S]*?)`\)/));
  empieza(p, /^SEARCH a USING .*\(from_id=\?/);
  assert.ok(p.some((d) => /SEARCH d USING INTEGER PRIMARY KEY/.test(d)), p.join('\n'));
});

test('el contacto por mail (sin mayúsculas) y la empresa por dominio van por su índice', () => {
  const contacto = sacar('documentosSeguimiento.ts', /sel \+ "(INDEXED BY[^"]*)"/);
  empieza(plan('SELECT id FROM records ' + contacto), /records_contacto_email \(email=\?\)/);
  empieza(plan(sacar('upsert.ts', /"(SELECT \* FROM records[^"]*domain = \?[^"]*)"/)), /records_domain \(domain=\?\)/);
});

test('las tareas de datos para facturar van por el rango de su clave', () => {
  empieza(plan(sacar('tareasAuto.ts', /revisarDatosFacturar[\s\S]*?prepare\(`([\s\S]*?)`\)/)), /activities_external \(type=\? AND external_id>\? AND external_id<\?\)/);
});

test('el rango trae lo mismo que LIKE «facturar:%»', () => {
  const m = new DatabaseSync(':memory:');
  m.exec("CREATE TABLE t (e TEXT); INSERT INTO t VALUES ('facturar:1'), ('facturar:99'), ('facturar:'), ('facturar'), ('facturar;'), ('facturas:1'), ('postentrega:1'), (NULL)");
  const con = (w) => m.prepare(`SELECT e FROM t WHERE ${w} ORDER BY e`).all().map((r) => r.e);
  assert.deepEqual(con("e >= 'facturar:' AND e < 'facturar;'"), con("e LIKE 'facturar:%'"));
});

test('sin distinguir mayúsculas, como antes; con dos iguales, el último que cambió', () => {
  const ins = db.prepare("INSERT INTO records (id, object_type, name, props, email, archived, created_at, updated_at) VALUES (?, ?, 'x', '{}', ?, ?, ?, ?)");
  ins.run(1, 'contact', 'Ana@Ejemplo.com', 0, '2026-01-01', '2026-01-01');
  ins.run(2, 'contact', 'ana@ejemplo.com', 0, '2026-01-01', '2026-02-01');
  ins.run(3, 'contact', 'ana@ejemplo.com', 1, '2026-01-01', '2026-03-01');
  const contacto = sacar('documentosSeguimiento.ts', /sel \+ "(INDEXED BY[^"]*)"/);
  assert.equal(db.prepare('SELECT id FROM records ' + contacto).get('ANA@ejemplo.com').id, 2);
});
