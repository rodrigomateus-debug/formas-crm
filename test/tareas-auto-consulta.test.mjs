// Salud del Hub (21/12/2026): «cerrar post-entrega ya contactadas» (src/worker/tareasAuto.ts) era la consulta más pesada del
// Hub: arrancaba por todas las llamadas, notas y mails posteriores a cada tarea y recién después miraba el pedido (3,5 s y
// ~650.000 filas leídas por corrida). Esta prueba arma la base con las migraciones (sin el servidor), controla el plan y que
// cierre las mismas tareas que antes. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const src = readFileSync(RAIZ + 'src/worker/tareasAuto.ts', 'utf8');
const CONTACTO = /const CONTACTO = `([\s\S]*?)`;/.exec(src)[1];
const SQL = /export const SQL_CERRAR_POST_ENTREGA = `([\s\S]*?)`;/.exec(src)[1].replace('${CONTACTO}', CONTACTO);

function base() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
  }
  return db;
}

test('arranca por las tareas post-entrega abiertas y no por todas las llamadas, notas y mails', () => {
  const plan = base().prepare('EXPLAIN QUERY PLAN ' + SQL).all(null).map((p) => p.detail);
  assert.ok(plan.some((d) => /SEARCH t USING INDEX activities_external \(type=\? AND external_id>\? AND external_id<\?\)/.test(d)), plan.join('\n'));
  assert.ok(plan.some((d) => /SEARCH a USING INTEGER PRIMARY KEY/.test(d)), plan.join('\n'));
  assert.ok(!plan.some((d) => /activities_type_time|activities_hs|^SCAN/.test(d)), plan.join('\n'));
});

test('cierra solo las post-entrega con contacto posterior de la misma persona en el mismo registro', () => {
  const db = base();
  db.exec('PRAGMA foreign_keys = OFF'); // solo actividades y vínculos, sin armar pedidos ni usuarios
  const act = db.prepare(`INSERT INTO activities (id, type, subject, owner_id, occurred_at, created_at, status, external_id, direction, meta, source, archived)
    VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
  const link = db.prepare(`INSERT INTO activity_links (activity_id, record_id, object_type) VALUES (?, ?, 'order')`);
  const tarea = (id, pedido, ext, dueno = 1, status = 'NOT_STARTED') => {
    act.run(id, 'task', dueno, '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', status, ext, null, '{}', 'crm'); link.run(id, pedido);
  };
  const contacto = (id, pedido, tipo, cuando, { dueno = 1, dir = null, meta = null, source = null } = {}) => {
    act.run(id, tipo, dueno, cuando, cuando, null, null, dir, meta ?? '{}', source ?? 'crm'); link.run(id, pedido);
  };
  tarea(1, 100, 'postentrega:a:1');          // llamada después → se cierra
  contacto(11, 100, 'call', '2026-12-11T00:00:00Z');
  tarea(2, 200, 'postentrega:b:2');          // llamada antes de la tarea → sigue abierta
  contacto(12, 200, 'call', '2026-12-09T00:00:00Z');
  tarea(3, 300, 'postentrega:c:3');          // la llamó otra persona → sigue abierta
  contacto(13, 300, 'call', '2026-12-11T00:00:00Z', { dueno: 2 });
  tarea(4, 400, 'postentrega:d:4');          // mail recibido (no mandado) → sigue abierta
  contacto(14, 400, 'email', '2026-12-11T00:00:00Z', { dir: 'in' });
  tarea(5, 500, 'postentrega:e:5');          // resumen de Darwin → sigue abierta
  contacto(15, 500, 'note', '2026-12-11T00:00:00Z', { meta: '{"darwin":1}' });
  tarea(6, 600, 'facturar:6');               // otra automatización → no se toca
  contacto(16, 600, 'call', '2026-12-11T00:00:00Z');
  tarea(7, 700, 'postentrega:f:7');          // mail mandado → se cierra
  contacto(17, 700, 'email', '2026-12-11T00:00:00Z', { dir: 'out' });
  tarea(8, 800, 'postentregaX:g:8');         // no es post-entrega aunque empiece parecido
  contacto(18, 800, 'call', '2026-12-11T00:00:00Z');
  tarea(9, 900, 'postentrega:h:9');          // nota cargada por una automatización → sigue abierta
  contacto(19, 900, 'note', '2026-12-11T00:00:00Z', { source: 'automatización' });
  tarea(10, 1000, 'postentrega:i:10', 1, 'COMPLETED'); // ya hecha → no cambia
  contacto(20, 1000, 'call', '2026-12-11T00:00:00Z');

  const r = db.prepare(SQL).run('2026-12-21T00:00:00Z');
  assert.equal(r.changes, 2);
  const cerradas = db.prepare(`SELECT id FROM activities WHERE status = 'COMPLETED' ORDER BY id`).all().map((x) => x.id);
  assert.deepEqual(cerradas, [1, 7, 10]);
  const meta = JSON.parse(db.prepare('SELECT meta FROM activities WHERE id = 1').get().meta);
  assert.match(meta.cerrada_sola, /contacto con el cliente/);
});
