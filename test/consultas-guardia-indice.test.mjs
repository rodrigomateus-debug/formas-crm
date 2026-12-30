// Solidez de la base (guardia del 23/12/2026, migración 0218): cinco consultas que se repiten todo el día arrancaban por la
// tabla equivocada o no podían usar su índice. Arma la base con las migraciones, sin el servidor, y mira el plan.
// Desde la guardia del 24/12/2026, también la lista de supresión, el contacto por mail exacto y las actividades por fecha.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { columnaActividad } from '../src/worker/actividadColumnas.ts';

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

test('buscar el contacto de un mail no recorre todos los contactos (supresión, alta, integraciones y Darwin)', () => {
  const supresion = sacar('marketing.ts', /\((SELECT r\.id FROM records r [^)]*?r\.email = s\.email[^)]*)\) AS contact_id/);
  const p = plan(`SELECT s.email, (${supresion}) AS contact_id FROM mk_supresion s`);
  assert.ok(p.some((d) => /^SEARCH r USING .*records_email \(email=\?\)/.test(d)), p.join('\n'));
  const una = [
    sacar('records.ts', /"(SELECT r\.id, u\.name AS duenio FROM records r[^"]*r\.email = \?[^"]*)"/),
    sacar('upsert.ts', /"(SELECT \* FROM records[^"]*email = \?[^"]*)"/),
    sacar('darwin.ts', /"(SELECT id, owner_id FROM records[^"]*email = \?[^"]*)"/),
  ];
  for (const sql of una) empieza(plan(sql), /records_email \(email=\?\)/);
  // Las fichas las cargó la prueba de arriba: la 2 es la activa que cambió última.
  for (const sql of una) assert.equal(db.prepare(sql).get('ANA@ejemplo.com').id, 2, sql);
  db.prepare("INSERT INTO mk_supresion (email, motivo, fuente) VALUES ('ana@ejemplo.com', 'baja', 'crm')").run();
  assert.equal(db.prepare(`SELECT (${supresion}) AS id FROM mk_supresion s`).get().id, 2);
});

test('las actividades por fecha (API compatible con HubSpot) van por tipo y fecha, y traen lo mismo que antes', () => {
  const ANTES = "COALESCE(CASE WHEN a.type = 'task' THEN a.due_at END, a.occurred_at)";
  const armar = (col) => `SELECT a.id FROM activities a WHERE a.type = ?1 AND a.archived = 0 AND ((${columnaActividad('email', 'hs_email_direction')} = 'EMAIL' AND ${col} >= ?2 AND ${col} < ?3)) ORDER BY ${col} DESC, a.id LIMIT 200`;
  empieza(plan(armar(columnaActividad('email', 'hs_timestamp'))), /activities_type_time \(type=\? AND occurred_at>\? AND occurred_at<\?\)/);
  assert.equal(columnaActividad('task', 'hs_timestamp'), ANTES, 'en las tareas vale el vencimiento');
  const ins = db.prepare("INSERT INTO activities (id, type, occurred_at, due_at, direction) VALUES (?, ?, ?, ?, 'out')");
  let id = 0;
  for (const type of ['email', 'note', 'task']) {
    for (const [o, d] of [['2026-01-05', null], ['2026-01-06', '2026-03-01'], ['2026-03-01', '2026-01-07'], ['2026-01-06', null]]) ins.run(++id, type, o, d);
  }
  for (const type of ['email', 'note', 'task']) {
    const con = (col) => db.prepare(armar(col)).all(type, '2026-01-01', '2026-02-01').map((r) => r.id);
    const ahora = con(columnaActividad(type, 'hs_timestamp'));
    assert.equal(ahora.length, 3, type);
    assert.deepEqual(ahora, con(ANTES), type);
  }
});

// Guardia del 25/12/2026 (migración 0229). Comparan con la consulta de antes sobre los mismos datos.
const cargar = db.prepare("INSERT INTO records (id, object_type, name, props, email, archived, created_at, updated_at) VALUES (?, ?, 'x', '{}', ?, ?, ?, '2026-01-01')");

test('el contacto de un mail de campaña va por su índice y encuentra lo mismo', () => {
  const sql = sacar('envio.ts', /async function contactosDe[\s\S]*?prepare\(`([\s\S]*?)`\)/);
  empieza(plan(sql), /^SEARCH r USING INDEX records_contacto_mail_limpio \(<expr>=\?\)/);
  cargar.run(101, 'contact', ' Beto@Ejemplo.com ', 0, '2026-01-01');
  cargar.run(102, 'contact', 'beto@ejemplo.com', 0, '2026-01-01');
  cargar.run(103, 'contact', 'beto@ejemplo.com', 1, '2026-01-01'); // archivado: no va
  cargar.run(104, 'contact', 'beto@ejemplo.com', 0, '2026-01-01'); // sin fila de marketing: no va
  cargar.run(105, 'company', 'beto@ejemplo.com', 0, '2026-01-01');
  for (const id of [101, 102, 103]) db.prepare("INSERT OR REPLACE INTO mk_estado (contact_id, temas) VALUES (?, '[]')").run(id);
  assert.deepEqual(db.prepare(sql).all('beto@ejemplo.com').map((r) => r.contact_id).sort(), [101, 102]);
});

test('las fichas creadas en un rango de fechas van por tipo y fecha, y no le ganan a otros índices', () => {
  assert.match(fuente('records.ts'), /createdate: 'r\.created_at'/);
  assert.ok(fuente('records.ts').includes("where.push('r.archived = 0')"), 'el índice es parcial: archived tiene que ir escrito, no como parámetro');
  const w = "r.object_type = ? AND r.archived = 0 AND ((r.created_at >= ? AND r.created_at < ?))";
  const re = /records_type_created \(object_type=\? AND created_at>\? AND created_at<\?\)/;
  empieza(plan(`SELECT COUNT(*) AS n FROM records r WHERE ${w}`), re);
  empieza(plan(`SELECT r.* FROM records r WHERE ${w} ORDER BY r.id IS NULL, r.id ASC, r.id DESC LIMIT 200 OFFSET 0`), re);
  empieza(plan(sacar('charlaTemas.ts', /['"`](SELECT id, name, owner_id FROM records[^"`]*email = \?[^"`]*)["`]/)), /records_email \(email=\?\)/);
  empieza(plan("SELECT id FROM records r WHERE r.object_type = 'deal' AND r.archived = 0 AND r.owner_id = 1"), /\(.*owner_id=\?\)/);
});

test('el monto del negocio desde sus pedidos arranca por los negocios de la lista y da lo mismo', () => {
  const src = fuente('montos.ts');
  const filtro = sacar('montos.ts', /const filtro = `([\s\S]*?)`/);
  const sql = /const q = db\.prepare\(`([\s\S]*?)`\)/.exec(src)[1].replace('${filtro}', filtro);
  assert.ok(!sql.includes('${'), sql);
  empieza(plan(sql), /^SEARCH d USING INTEGER PRIMARY KEY/);
  assert.ok(!plan(sql).some((d) => /records_type_/.test(d)), plan(sql).join('\n'));
  const antes = sql.replace(/FROM records d\s+CROSS JOIN associations a ON[^\n]*\n\s*CROSS JOIN records o/, "FROM associations a JOIN records d ON d.id = a.from_id JOIN records o")
    .replace("WHERE +d.object_type", "WHERE a.from_type = 'deal' AND a.to_type = 'order' AND +d.object_type");
  assert.notEqual(antes, sql);
  for (const [id, tipo, arch] of [[201, 'deal', 0], [202, 'deal', 0], [203, 'deal', 1], [211, 'order', 0], [212, 'order', 0], [213, 'order', 1]]) cargar.run(id, tipo, null, arch, '2026-01-01');
  const une = db.prepare('INSERT INTO associations (from_type, from_id, to_type, to_id) VALUES (?, ?, ?, ?)');
  for (const [d, o] of [[201, 211], [201, 212], [201, 213], [202, 212], [203, 211]]) { une.run('deal', d, 'order', o); une.run('order', o, 'deal', d); }
  const filas = (s, ids) => db.prepare(s).all(JSON.stringify(ids)).map((r) => [r.deal_id, r.order_id, r.negocios].join('-')).sort();
  for (const ids of [[201], [212], [211, 202], [203], [999]]) assert.deepEqual(filas(sql, ids), filas(antes, ids), String(ids));
  assert.deepEqual(filas(sql, [212]), ['201-211-1', '201-212-2', '202-212-2']);
});

// Guardia del 29/12/2026: el tablero de Negocios leía todas las tareas del Hub cada vez que se abría.
test('la próxima actividad de las tarjetas del tablero arranca por las tarjetas y trae lo mismo', () => {
  const sql = sacar('api.ts', /async function cardInfo[\s\S]*?prepare\(`(SELECT l\.record_id[\s\S]*?)`\)/);
  empieza(plan(sql), /^SEARCH l USING .*\(record_id=\?\)/);
  assert.ok(plan(sql).some((d) => /SEARCH a USING INTEGER PRIMARY KEY/.test(d)), plan(sql).join('\n'));
  const antes = sql.replace('CROSS JOIN', 'JOIN');
  assert.notEqual(antes, sql);
  for (const id of [301, 302, 303]) cargar.run(id, 'deal', null, 0, '2026-01-01');
  const act = db.prepare('INSERT INTO activities (id, type, subject, status, archived, occurred_at, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const une = db.prepare("INSERT INTO activity_links (activity_id, object_type, record_id) VALUES (?, 'deal', ?)");
  const casos = [
    [9001, 'task', 'abierta', 'NOT_STARTED', 0, '2026-01-01', '2026-02-10', [301, 302]],
    [9002, 'task', 'hecha', 'COMPLETED', 0, '2026-01-01', '2026-02-01', [301]],
    [9003, 'task', 'sin estado', null, 0, '2026-01-01', '2026-02-05', [301]],
    [9004, 'task', 'archivada', 'NOT_STARTED', 1, '2026-01-01', '2026-02-02', [301]],
    [9005, 'meeting', 'por venir', null, 0, '2026-02-07', null, [302]],
    [9006, 'meeting', 'pasada', null, 0, '2026-01-02', null, [302]],
    [9007, 'email', 'mail', null, 0, '2026-03-01', null, [303]],
  ];
  for (const [id, tipo, asunto, estado, arch, cuando, vence, fichas] of casos) {
    act.run(id, tipo, asunto, estado, arch, cuando, vence);
    for (const f of fichas) une.run(id, f);
  }
  const filas = (s, ids) => db.prepare(s).all(JSON.stringify(ids), '2026-02-01').map((r) => [r.record_id, r.subject].join(' '));
  assert.deepEqual(filas(sql, [301, 302, 303]), ['301 sin estado', '302 por venir', '301 abierta', '302 abierta']);
  for (const ids of [[301, 302, 303], [302], [303], []]) assert.deepEqual(filas(sql, ids).sort(), filas(antes, ids).sort(), String(ids));
});

// Guardia del 30/12/2026: para revisar unas pocas fichas por su id se leían todas las de ese tipo.
const VISIBLES = {
  operaciones: "(r.object_type = 'order' OR (r.object_type IN ('company', 'contact') AND EXISTS (SELECT 1 FROM associations pa WHERE pa.to_id = r.id AND pa.from_type = 'order')))",
  marketing: "(r.object_type IN ('contact', 'company', 'deal'))",
  deposito: "(r.object_type = 'order')",
  comercial: "(r.owner_id IN (1) OR r.owner_id IS NULL OR r.id IN (SELECT va.to_id FROM associations va WHERE va.to_type != 'deal' AND va.from_id IN (SELECT vo.id FROM records vo WHERE vo.object_type IN ('contact', 'company', 'deal', 'order') AND vo.owner_id IN (1))))",
};

test('las fichas que ve cada perfil, de una lista de ids, se buscan por id y son las mismas', () => {
  const cruda = sacar('alcance.ts', /export async function idsVisibles[\s\S]*?prepare\(`([\s\S]*?)`\)\s*\n\s*\.bind/);
  for (const [id, tipo] of [[401, 'order'], [402, 'company'], [403, 'company'], [404, 'contact'], [405, 'deal']]) cargar.run(id, tipo, null, 0, '2026-01-01');
  db.prepare("INSERT INTO users (id, email, name) VALUES (1, 'una@ejemplo.com', 'Una'), (2, 'otra@ejemplo.com', 'Otra') ON CONFLICT DO NOTHING").run();
  db.prepare('UPDATE records SET owner_id = CASE WHEN id IN (401, 404) THEN 1 ELSE 2 END WHERE id BETWEEN 401 AND 405').run();
  db.prepare("INSERT INTO associations (from_type, from_id, to_type, to_id) VALUES ('order', 401, 'company', 402), ('company', 402, 'order', 401)").run();
  for (const [perfil, visible] of Object.entries(VISIBLES)) {
    const sql = cruda.replace(/\$\{visibleSql\([^}]*\}/, visible);
    assert.ok(!sql.includes('${'), sql);
    const p = plan(sql);
    assert.ok(p.some((d) => /^SEARCH r USING INTEGER PRIMARY KEY/.test(d)), `${perfil}\n${p.join('\n')}`);
    assert.ok(!p.some((d) => / r USING (COVERING )?INDEX /.test(d)), `${perfil}\n${p.join('\n')}`);
    const filas = (s, ids) => [...new Set(db.prepare(s).all(JSON.stringify(ids)).map((r) => r.id))].sort();
    const antes = `SELECT r.id FROM records r WHERE r.id IN (SELECT value FROM json_each(?)) AND ${visible}`;
    for (const ids of [[401, 402, 403, 404, 405, 999], [402, 402], []]) assert.deepEqual(filas(sql, ids), filas(antes, ids), `${perfil} ${ids}`);
  }
});

test('ninguna consulta que pide fichas por una lista de ids recorre todas las de un tipo', () => {
  // Al revés que las demás: en entregasFin.ts la lista es opcional (sin ella son todos los pedidos).
  const SALVO = new Set(['entregasFin.ts']);
  let vistas = 0;
  for (const f of readdirSync(RAIZ + 'src/worker').filter((x) => x.endsWith('.ts') && !SALVO.has(x))) {
    for (const m of fuente(f).matchAll(/(?:prepare\(\s*|const SQL_\w+ = )(['"`])((?:(?!\1)[\s\S])*?)\1/g)) {
      // Las armadas con ${} no se pueden revisar enteras: el resto del texto alcanza si lo de adentro es una condición o una columna.
      const sql = m[2].replace(/\\'/g, "'").replace(/\$\{[^{}]*\}/g, '1');
      if (!/^\s*SELECT\b[\s\S]*\brecords\b/.test(sql) || !/\bid IN \(SELECT value FROM json_each/.test(sql)) continue;
      let p;
      try { p = plan(sql); } catch { continue; }
      vistas++;
      assert.ok(!p.some((d) => /INDEX records_(hs|owner|type_\w+) \(object_type=\?( AND archived=\?)?\)/.test(d)), `${f}: ${sql}\n${p.join('\n')}`);
    }
  }
  assert.ok(vistas >= 30, `revisó ${vistas}`);
});
