// Guardia del 31/12/2026: la actividad de una ficha y la lista de Tareas armaban los vínculos de TODAS las actividades que
// cumplían y después se quedaban con el límite, y «mías o en las que colaboro» recorría todas las tareas del Hub.
// Corre las funciones de verdad (activities.ts) sobre una base armada con las migraciones, sin el servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';

const RAIZ = new URL('../', import.meta.url).pathname;
const { outputFiles } = await build({ entryPoints: [RAIZ + 'src/worker/activities.ts'], bundle: true, write: false, format: 'esm',
  platform: 'node', external: ['cloudflare:*'], logLevel: 'silent' });
const { listTasks, timeline } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const base = new DatabaseSync(':memory:');
for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) base.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));

// Lo justo de D1 para estas dos funciones; anota cada consulta con sus valores.
let hechas = [];
const d1 = {
  prepare(sql) {
    const st = (args) => {
      // D1 acepta valores de más (?3 que la consulta no usa); node:sqlite no.
      const numeros = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
      const usa = numeros.length ? args.slice(0, Math.max(...numeros)) : args;
      const all = () => { hechas.push({ sql, args: usa }); return base.prepare(sql).all(...usa).map((r) => ({ ...r })); };
      return {
        bind: (...v) => st(v),
        all: async () => ({ results: all() }),
        first: async (col) => { const r = all()[0]; return r ? (col ? r[col] : r) : null; },
      };
    };
    return st([]);
  },
  batch: (l) => Promise.all(l.map((s) => s.all())),
};
const correr = async (fn) => { hechas = []; const r = await fn(); return { r, sql: hechas.find((h) => h.sql.startsWith('WITH pagina')) }; };
const plan = ({ sql, args }) => base.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map((p) => p.detail);
// La consulta de antes, en un solo paso: lo mismo que se elige en `pagina`, sin partirlo.
const enUnPaso = ({ sql, args }) => {
  const m = /^WITH pagina AS MATERIALIZED \(\s*SELECT a\.id FROM activities a WHERE ([\s\S]*)\n\s*\) SELECT ([\s\S]*?) FROM pagina p CROSS JOIN/.exec(sql);
  assert.ok(m, sql);
  const conOr = m[1].replace(/a\.id IN \(SELECT o\.id FROM[\s\S]*?UNION SELECT c\.activity_id FROM tarea_colaboradores c WHERE c\.user_id = \?\)/,
    '(a.owner_id = ? OR a.id IN (SELECT activity_id FROM tarea_colaboradores WHERE user_id = ?))');
  return base.prepare(`SELECT ${m[2]} FROM activities a WHERE ${conOr}`).all(...args).map((r) => r.id);
};

const admin = { id: 1, role: 'admin', email: 'una@ejemplo.com', name: 'Una' };
const ctx = { user: admin };
base.exec("INSERT INTO users (id, email, name, role) VALUES (1, 'una@ejemplo.com', 'Una', 'admin'), (2, 'otra@ejemplo.com', 'Otra', 'member') ON CONFLICT DO NOTHING");
const ficha = base.prepare("INSERT INTO records (id, object_type, name, props, archived, created_at, updated_at) VALUES (?, ?, ?, '{}', 0, '2026-01-01', '2026-01-01')");
for (const [id, tipo] of [[1, 'company'], [2, 'contact'], [3, 'deal'], [4, 'contact']]) ficha.run(id, tipo, 'Ficha ' + id);
const asoc = base.prepare('INSERT INTO associations (from_type, from_id, to_type, to_id) VALUES (?, ?, ?, ?)');
asoc.run('company', 1, 'contact', 2); asoc.run('company', 1, 'deal', 3);
const act = base.prepare('INSERT INTO activities (id, type, subject, body, status, archived, occurred_at, due_at, completed_at, owner_id, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const une = base.prepare('INSERT INTO activity_links (activity_id, object_type, record_id) VALUES (?, ?, ?)');
const colabora = base.prepare('INSERT INTO tarea_colaboradores (activity_id, user_id) VALUES (?, ?)');
const ESTADOS = ['NOT_STARTED', 'COMPLETED', null, 'WAITING', 'STANDBY'];
for (let i = 1; i <= 120; i++) {
  const tipo = ['task', 'email', 'note', 'task', 'call'][i % 5];
  const dia = `2026-0${1 + (i % 3)}-${String(1 + (i % 7)).padStart(2, '0')}`;
  const tarea = tipo === 'task';
  act.run(i, tipo, 'Asunto ' + (i % 4), 'texto', tarea ? ESTADOS[i % 3 + (i % 2)] : null, i % 17 === 0 ? 1 : 0, dia, tarea && i % 6 ? dia : null, null, 1 + (i % 2), i % 40 === 1 ? '{"pinned":1}' : '{}');
  const [t, r] = [['company', 1], ['contact', 2], ['deal', 3], ['contact', 4]][i % 4];
  une.run(i, t, r);
  if (i % 3 === 0) une.run(i, r === 2 ? 'company' : 'contact', r === 2 ? 1 : 2);
  if (tarea && i % 4 === 0) colabora.run(i, 1 + ((i + 1) % 2));
}
const ordenados = (l) => [...l].sort((a, b) => a - b);

test('la actividad de una empresa: primero elige cuáles y después arma los vínculos, solo de esas', async () => {
  const { r, sql } = await correr(() => timeline(d1, 1, { limit: 5 }));
  assert.equal(r.activities.length, 5);
  const p = plan(sql);
  const elegidas = p.findIndex((d) => /SCAN p\b/.test(d));
  assert.ok(elegidas > 0, p.join('\n'));
  assert.ok(!p.slice(0, elegidas).some((d) => /SEARCH r USING/.test(d)), 'arma los vínculos antes de cortar:\n' + p.join('\n'));
  assert.ok(p.slice(elegidas).some((d) => /SEARCH a USING INTEGER PRIMARY KEY/.test(d)), p.join('\n'));
  assert.ok(r.activities.every((a) => a.links.length >= 1), 'cada una con sus fichas');
});

test('la actividad trae lo mismo que antes, en orden y de a páginas', async () => {
  for (const opts of [{}, { q: 'Asunto 2' }, { owner: 2 }, { types: ['task'] }, { before: '2026-02-04' }, { rollup: false }]) {
    const { r, sql } = await correr(() => timeline(d1, 1, { limit: 200, ...opts }));
    assert.ok(r.activities.length, JSON.stringify(opts));
    assert.deepEqual(ordenados(r.activities.map((a) => a.id)), ordenados(enUnPaso(sql)), JSON.stringify(opts));
    const corta = await correr(() => timeline(d1, 1, { limit: 7, ...opts }));
    assert.deepEqual(corta.r.activities.map((a) => a.id), r.activities.slice(0, 7).map((a) => a.id), JSON.stringify(opts));
  }
  const { r } = await correr(() => timeline(d1, 1, { limit: 200 }));
  const clave = (a) => [a.meta.pinned ? 0 : 1, a.type === 'task' && a.status && a.status !== 'COMPLETED' ? 0 : 1];
  for (let i = 1; i < r.activities.length; i++) assert.ok(String(clave(r.activities[i - 1])) <= String(clave(r.activities[i])), 'fijadas y tareas abiertas primero');
});

test('mis tareas y en las que colaboro van por el índice de cada una, no recorren todas las del Hub', async () => {
  const { sql } = await correr(() => listTasks(d1, ctx, { participa: true, due: 'today' }));
  const p = plan(sql);
  assert.ok(p.some((d) => /SEARCH o USING .*activities_tareas_abiertas \(owner_id=\?/.test(d)), p.join('\n'));
  assert.ok(p.some((d) => /SEARCH c USING .*tarea_colaboradores_user \(user_id=\?/.test(d)), p.join('\n'));
  assert.ok(!p.some((d) => /a USING (COVERING )?INDEX \S+ \(type=\?\)/.test(d)), p.join('\n'));
  const contar = hechas.find((h) => h.sql.startsWith('SELECT COUNT'));
  assert.ok(!plan(contar).some((d) => /a USING (COVERING )?INDEX \S+ \(type=\?\)/.test(d)), plan(contar).join('\n'));
});

test('la lista de Tareas trae lo mismo que antes con cada filtro, orden y página', async () => {
  for (const status of ['open', 'done', 'all', 'board']) for (const participa of [true, false]) for (const orden of [undefined, 'tarea', 'asociada']) {
    const caso = JSON.stringify({ status, participa, orden });
    const { r, sql } = await correr(() => listTasks(d1, ctx, { status, participa, orden, dir: 'desc', limit: 500 }));
    assert.ok(r.total > 0 && r.results.length === r.total, caso);
    assert.deepEqual(ordenados(r.results.map((t) => t.id)), ordenados(enUnPaso(sql)), caso);
    const pag = await correr(() => listTasks(d1, ctx, { status, participa, orden, dir: 'desc', limit: 3, offset: 2 }));
    assert.deepEqual(pag.r.results.map((t) => t.id), r.results.slice(2, 5).map((t) => t.id), caso);
  }
});
