// Salud del Hub (21/12/2026): la lista de Proveedores (GET /produccion/opciones, listaOpciones) tardaba 20-30 s y dejaba al
// Hub entero sin contestar mientras tanto (la prueba de humo fallaba en Recorridos, que se abre después). La culpa era el
// mail de cada proveedor (mailDeEmpresaSql en src/worker/produccion.ts): recorría todos los contactos por cada uno. Esta
// prueba arma la base con las migraciones (sin el servidor), controla el plan y que el mail elegido sea el mismo. Datos
// inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const src = readFileSync(RAIZ + 'src/worker/produccion.ts', 'utf8');
const MAIL = /export const mailDeEmpresaSql = \(al: string\) => `([\s\S]*?)`;/.exec(src)[1].replaceAll('${al}', 'e');
const SQL = `SELECT e.id, ${MAIL} AS mail FROM records e WHERE e.object_type = 'company' ORDER BY e.id`;

function base() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
  }
  db.exec('PRAGMA foreign_keys = OFF');
  return db;
}

test('arranca por las asociaciones de la empresa y no recorre todos los contactos', () => {
  const plan = base().prepare('EXPLAIN QUERY PLAN ' + SQL).all().map((p) => p.detail);
  assert.ok(plan.some((d) => /SEARCH x USING INDEX associations_from \(from_id=\? AND to_type=\?\)/.test(d)), plan.join('\n'));
  assert.ok(plan.some((d) => /SEARCH x USING INDEX associations_to \(to_id=\? AND from_type=\?\)/.test(d)), plan.join('\n'));
  assert.ok(!plan.some((d) => /SEARCH c USING INDEX records_type_updated|SCAN c\b|SCAN x\b/.test(d)), plan.join('\n'));
});

test('elige el mismo mail que antes: Mail para Producción, contacto principal, primer contacto, mail de la empresa', () => {
  const db = base();
  const rec = db.prepare(`INSERT INTO records (id, object_type, name, props, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '2026-01-01', '2026-01-01')`);
  const aso = db.prepare(`INSERT INTO associations (from_type, from_id, to_type, to_id, is_primary, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const empresa = (id, props = {}) => rec.run(id, 'company', `Empresa ${id}`, JSON.stringify(props), 0);
  const contacto = (id, email, archivado = 0) => rec.run(id, 'contact', `Contacto ${id}`, JSON.stringify(email ? { email } : {}), archivado);
  // 1: tiene «Mail para Producción» → ese, aunque tenga contactos.
  empresa(1, { mail_produccion: ' compras@uno.test ', email: 'info@uno.test' }); contacto(101, 'ana@uno.test');
  aso.run('company', 1, 'contact', 101, 1, '2026-01-01');
  // 2: dos contactos; el principal gana aunque sea más nuevo, y el que va de contacto → empresa también cuenta.
  empresa(2, { email: 'info@dos.test' }); contacto(201, 'viejo@dos.test'); contacto(202, 'principal@dos.test');
  aso.run('company', 2, 'contact', 201, 0, '2026-01-01');
  aso.run('contact', 202, 'company', 2, 1, '2026-03-01');
  // 3: sin principal → el más viejo; el archivado y el sin mail no cuentan.
  empresa(3, { email: 'info@tres.test' }); contacto(301, 'nuevo@tres.test'); contacto(302, 'primero@tres.test'); contacto(303, 'archivado@tres.test', 1); contacto(304, null);
  aso.run('company', 3, 'contact', 301, 0, '2026-02-01');
  aso.run('contact', 302, 'company', 3, 0, '2026-01-15');
  aso.run('company', 3, 'contact', 303, 1, '2026-01-01');
  aso.run('contact', 304, 'company', 3, 1, '2026-01-01');
  // 4: sin contactos con mail → el mail de la empresa; 5: nada → null.
  empresa(4, { email: 'info@cuatro.test' }); empresa(5);
  // Una asociación con otra empresa (no un contacto) no da mail.
  empresa(6, { email: 'otra@seis.test' }); aso.run('company', 5, 'company', 6, 1, '2026-01-01');
  const r = Object.fromEntries(db.prepare(SQL).all().map((x) => [x.id, x.mail]));
  assert.deepEqual(r, { 1: 'compras@uno.test', 2: 'principal@dos.test', 3: 'primero@tres.test', 4: 'info@cuatro.test', 5: null, 6: 'otra@seis.test' });
});
