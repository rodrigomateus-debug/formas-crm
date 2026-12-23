// Trabajos de fondo y consultas de las pantallas contra SQLite en memoria. Medimos las consultas del worker real,
// incluidos los cortes entre dos pasadas. Ninguna llamada sale a Google ni a D1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'vite';

let vite, worker, marketing, gmail, calendar, productos, salud;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const GOOGLE_SA_JSON = JSON.stringify({ client_email: 'local@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const user = { email: 'uno@example.test', id: 1 };
before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }, appType: 'custom', logLevel: 'silent' });
  worker = (await vite.ssrLoadModule('/src/worker/index.ts')).default;
  productos = await vite.ssrLoadModule('/src/worker/productos.ts');
  salud = await vite.ssrLoadModule('/src/worker/saludBase.ts');
  marketing = await vite.ssrLoadModule('/src/worker/marketing.ts');
  gmail = await vite.ssrLoadModule('/src/worker/gmail.ts');
  calendar = await vite.ssrLoadModule('/src/worker/calendar.ts');
});
after(() => vite?.close());

function base(t, omitir) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('migrations').filter((x) => x.endsWith('.sql') && x !== omitir).sort()) sql.exec(readFileSync('migrations/' + f, 'utf8'));
  const consultas = [];
  class Sentencia {
    constructor(q, args = []) { this.q = q; this.args = args; }
    bind(...args) { return new Sentencia(this.q, args); }
    ejecutar() {
      consultas.push(this.q);
      return { results: sql.prepare(this.q).all(...this.args) };
    }
    async first() { return this.ejecutar().results[0] ?? null; }
    async run() {
      const r = this.ejecutar();
      return { ...r, meta: { changes: sql.prepare('SELECT changes() AS n').get().n } };
    }
    async all() { return this.ejecutar(); }
  }
  const DB = {
    prepare: (q) => new Sentencia(q),
    async batch(lista) {
      sql.exec('BEGIN');
      try {
        const out = lista.map((s) => s.ejecutar());
        sql.exec('COMMIT');
        return out;
      } catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
  const avance = () => JSON.parse(sql.prepare("SELECT value FROM settings WHERE key = 'mk_permiso_avance'").get()?.value ?? 'null');
  const cantidad = (tabla) => sql.prepare(`SELECT count(*) AS n FROM ${tabla}`).get().n;
  return { sql, DB, consultas, avance, cantidad };
}

test('Negocios lee una vez la ficha y sus etapas, y vuelve a controlar el acceso en cada apertura', async (t) => {
  const { DB, sql, consultas } = base(t);
  const { llamarApi } = await vite.ssrLoadModule('/src/worker/mcpPuente.ts');
  const { seedConfig } = await vite.ssrLoadModule('/src/worker/seed.ts');
  await seedConfig(DB);
  const etapa = sql.prepare("SELECT id FROM stages WHERE pipeline_id='default' AND is_closed=0 LIMIT 1").get().id;
  sql.exec("INSERT INTO users(id,email,name) VALUES (1,'uno@example.test','Uno'), (2,'dos@example.test','Dos')");
  sql.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100)
    INSERT INTO records(id,object_type,name,pipeline_id,stage_id,owner_id,props)
    SELECT i,'deal','Negocio '||i,'default',?,1,? FROM n`).run(etapa, JSON.stringify({ origen: 'Networking', pipeline: 'default', dealstage: etapa }));
  const etiqueta = sql.prepare("SELECT id FROM tags WHERE name='NETWORKING'").get().id;
  const uno = { id: 1, role: 'member', profile: 'comercial' }, dos = { ...uno, id: 2 };
  const abrir = (ruta, user = uno) => {
    consultas.length = 0;
    return llamarApi({ DB }, { user, source: 'crm' }, undefined, 'GET', ruta);
  };
  function lecturas(ficha, etiquetas) {
    const veces = (sql) => consultas.filter((q) => q.includes(sql)).length;
    assert.equal(veces('SELECT * FROM records WHERE id = ?'), ficha);
    assert.equal(veces('SELECT object_type FROM records WHERE id = ?'), 0);
    assert.equal(veces('FROM pipelines WHERE archived'), 1);
    assert.equal(veces('FROM stages WHERE archived'), 1);
    assert.equal(veces('FROM tags ORDER BY'), etiquetas);
    assert.equal(veces(' AS marcas'), etiquetas);
  }
  assert.deepEqual((await abrir('/records/deal/1')).record.tags, [etiqueta]);
  lecturas(1, 1);
  const lista = await abrir('/records/deal');
  assert.equal(lista.total, 100);
  assert.equal(lista.results.length, 50);
  for (const r of lista.results) assert.deepEqual(r.tags, [etiqueta]);
  lecturas(0, 1);
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + consultas.find((q) => q.includes(' AS marcas'))).all();
  assert.ok(plan.some((p) => p.detail.includes('SEARCH r USING INTEGER PRIMARY KEY')));
  const filtro = encodeURIComponent(JSON.stringify([{ prop: '__tag', op: 'eq', value: etiqueta }]));
  const tablero = await abrir('/board?pipeline=default&filters=' + filtro);
  const columna = tablero.columns.find((col) => col.stage.id === etapa);
  assert.equal(columna.total, 100);
  assert.equal(columna.deals.length, 50);
  assert.deepEqual(columna.deals[0].tags, [etiqueta]);
  lecturas(0, 1);
  const mas = await abrir('/board?pipeline=default&stage=' + etapa + '&offset=50');
  assert.equal(mas.deals.length, 50);
  assert.deepEqual(mas.deals[0].tags, [etiqueta]);
  lecturas(0, 1);
  await abrir('/records/deal/1/timeline');
  lecturas(1, 0);

  await assert.rejects(abrir('/records/company/1'), { status: 404 });
  await assert.rejects(abrir('/records/deal/1', dos), { status: 403 });
  uno.pipelines = '[]';
  await assert.rejects(abrir('/records/deal/1/timeline'), { status: 403 });
  delete uno.pipelines;
  sql.exec('UPDATE records SET owner_id = 2 WHERE id = 1');
  await assert.rejects(abrir('/records/deal/1'), { status: 403 });
  await assert.rejects(abrir('/records/deal/1/timeline'), { status: 403 });
  assert.equal((await abrir('/records/deal/1', dos)).record.id, 1);
});

test('Las etiquetas mantienen el orden y el usuario al repartir muchas reglas y parámetros entre consultas', async (t) => {
  const { DB, sql, consultas } = base(t);
  const { tagsFor } = await vite.ssrLoadModule('/src/worker/records.ts');
  sql.exec(`DELETE FROM tags;
    INSERT INTO users(id,email,name) VALUES (1,'uno@example.test','Uno'), (2,'dos@example.test','Dos');
    INSERT INTO records(id,object_type,name,owner_id,amount) VALUES
      (1,'deal','Uno',1,100), (2,'deal','Dos',2,1), (3,'deal','Tres',1,100), (4,'deal','Cuatro',NULL,NULL);`);
  const insertar = sql.prepare("INSERT INTO tags(id,name,object_type,display_order,rule) VALUES(?,?,'deal',?,?)");
  function agregar(id, ...filtros) {
    insertar.run(id, 'Etiqueta ' + id, -id, JSON.stringify({ groups: filtros.map((f) => [f]) }));
  }
  for (let i = 1; i <= 17; i++) agregar(i, { prop: 'amount', op: 'gte', value: i });
  agregar(18, { prop: 'owner_id', op: 'eq', value: 'me' });
  // 99 parámetros en una regla: listas de hasta 10, porque una más larga va entera en un solo parámetro.
  agregar(19, ...Array.from({ length: 10 }, (_, g) => ({ prop: 'owner_id', op: 'in', values: Array.from({ length: g < 9 ? 10 : 9 }, (_, i) => g * 10 + i + 1) })));
  agregar(20, { prop: '__tag', op: 'eq', value: '1' });
  const etiquetas = (id, ids) => tagsFor(DB, { user: { id } }, 'deal', ids);
  assert.equal((await etiquetas(1, [])).size, 0);
  assert.equal(consultas.length, 0);
  const primera = await etiquetas(1, [1, 2, 4]);
  assert.deepEqual(primera.get(1), Array.from({ length: 19 }, (_, i) => 19 - i));
  assert.deepEqual(primera.get(2), [19, 1]);
  assert.equal(primera.size, 2);
  const grupos = consultas.filter((q) => q.includes(' AS marcas'));
  assert.equal(grupos.length, 3);
  assert.ok(grupos.every((q) => q.split('?').length - 1 <= 100));
  const segunda = await etiquetas(2, [1, 2]);
  assert.ok(!segunda.get(1).includes(18));
  assert.deepEqual(segunda.get(2), [19, 18, 1]);
});

function contactos(sql, n, desde) {
  sql.exec(`WITH RECURSIVE numeros(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM numeros WHERE i < ${n})
    INSERT INTO records(id, object_type, email) SELECT i, 'contact', 'prueba' || i || '@example.test' FROM numeros;
    INSERT INTO activities(id, type, occurred_at) VALUES (1, 'call', '2026-01-01');
    INSERT INTO activity_links(activity_id, record_id, object_type) SELECT 1, id, 'contact' FROM records WHERE id >= ${desde};`);
}

test('Marketing guarda el avance aun si ningún contacto del tramo cumple y vuelve al comienzo al completar la vuelta', async (t) => {
  const { DB, sql, avance, cantidad, consultas } = base(t);
  contactos(sql, 12002, 12001);
  const correr = (hora) => marketing.permisoPorDefecto(DB, { programada: hora * 3600000 });
  assert.equal((await correr(1)).con_permiso, 0);
  assert.ok(avance().desde > 0 && avance().desde <= 12000);
  assert.equal(avance().fin, false);
  const q = consultas.find((s) => s.includes('WITH tramo AS'));
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + q).all().map((p) => p.detail);
  assert.ok(plan.some((d) => /SEARCH records USING INDEX records_permiso_auto/.test(d)), plan.join('\n'));
  assert.ok(!plan.some((d) => /^SCAN (r|a|l|x|records)\b/.test(d)), plan.join('\n'));
  for (let i = 0; i < 15 && !avance().fin; i++) await correr(1);
  assert.equal(avance().desde, 0);
  assert.equal(cantidad('mk_estado'), 2);
  sql.exec("INSERT INTO activity_links VALUES(1, 15, 'contact')");
  assert.equal((await correr(1)).con_permiso, 0);
  for (let i = 0; i < 15 && cantidad('mk_estado') < 3; i++) await correr(2);
  assert.equal(cantidad('mk_estado'), 3);
  assert.equal(cantidad('mk_historial'), 9);
});

test('Marketing da como máximo 300 por hora y no repite los historiales al continuar o correr a mano', async (t) => {
  const { DB, sql, cantidad, avance, consultas } = base(t);
  contactos(sql, 305, 1);
  for (let i = 0; i < 8; i++) await marketing.permisoPorDefecto(DB, { programada: i * 300000 });
  assert.equal(cantidad('mk_estado'), 300);
  assert.equal(cantidad('mk_historial'), 900);
  assert.equal(consultas.filter((s) => s.includes('INSERT INTO mk_historial')).length, 6);
  assert.equal(avance().desde, 300);
  assert.equal((await marketing.permisoPorDefecto(DB, { maximo: 3 })).con_permiso, 3);
  assert.equal(avance().desde, 300);
  assert.equal((await marketing.permisoPorDefecto(DB, { programada: 3600000 })).con_permiso, 2);
  assert.equal(cantidad('mk_historial'), 915);
});

test('Marketing revierte historial y avance ante un corte y revalida bajas, cambio de mail y permisos de otra corrida', async (t) => {
  const { DB, sql, cantidad, avance } = base(t);
  contactos(sql, 5, 1);
  sql.exec(`CREATE TRIGGER corte BEFORE INSERT ON mk_estado BEGIN SELECT RAISE(ABORT, 'D1 DB is overloaded'); END;`);
  await assert.rejects(marketing.permisoPorDefecto(DB, { programada: 0 }), /overloaded/);
  assert.equal(cantidad('mk_historial'), 0);
  assert.equal(avance(), null);
  sql.exec('DROP TRIGGER corte');
  const batch = DB.batch;
  DB.batch = (lista) => {
    sql.exec(`INSERT INTO mk_supresion(email, motivo, fuente) VALUES ('prueba1@example.test', 'baja', 'crm');
      UPDATE records SET email = 'otro@example.test' WHERE id = 2;
      INSERT INTO mk_estado(contact_id, estado) VALUES (3, 'pausa');`);
    DB.batch = batch;
    return batch(lista);
  };
  assert.equal((await marketing.permisoPorDefecto(DB, { programada: 0 })).con_permiso, 2);
  assert.equal(cantidad('mk_historial'), 6);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM mk_estado WHERE contact_id <= 3 AND estado != 'pausa'").get().n, 0);
});

test('Dos pasadas simultáneas y un corte después de la primera tanda respetan el mismo cupo', async (t) => {
  const { DB, sql, cantidad, avance } = base(t);
  contactos(sql, 650, 1);
  const correr = () => marketing.permisoPorDefecto(DB, { programada: 3600000 });
  sql.exec(`CREATE TRIGGER corte BEFORE INSERT ON mk_estado WHEN NEW.contact_id > 50 BEGIN SELECT RAISE(ABORT, 'corte'); END;`);
  await assert.rejects(correr(), /corte/);
  assert.equal(avance().vistos, 50);
  sql.exec('DROP TRIGGER corte');
  for (let i = 0; i < 6 && !avance().fin; i++) await Promise.all([correr(), correr()]);
  assert.equal(avance().vistos, 300);
  assert.equal(cantidad('mk_estado'), 300);
  assert.equal(cantidad('mk_historial'), 900);
});

test('Google deja las otras cuentas intactas cuando D1 está ocupada', async (t) => {
  const { sql, DB, consultas } = base(t);
  sql.exec(`INSERT INTO users(id, email, name, role) VALUES (1,'uno@example.test','Uno','admin'),(2,'dos@example.test','Dos','admin');
    INSERT INTO settings (key, value) VALUES ('gmail','{"enabled":true,"internal_domains":["example.test"]}'),('calendar','{"enabled":true}');`);
  const env = { DB, GOOGLE_SA_JSON };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ access_token: 'local' }));
  const prepare = DB.prepare;
  DB.prepare = (q) => {
    if (/SELECT value FROM settings WHERE key = \?/.test(q)) throw new Error('D1 DB is overloaded');
    return prepare(q);
  };
  for (const sincronizar of [gmail.syncAll, calendar.syncCalendars]) {
    fetch.mock.resetCalls();
    await assert.rejects(sincronizar(env), /overloaded/);
    assert.equal(fetch.mock.callCount(), 1, 'solo se pidió el primer token');
    assert.ok(!consultas.some((s) => s.includes('_last_run')));
  }
});

test('Gmail reúne todas las páginas antes de avanzar y un error de Google no da por leído un mail', async (t) => {
  const { sql, DB } = base(t);
  const env = { DB, GOOGLE_SA_JSON, SUBREQUESTS: '4' };
  const anterior = Math.floor(Date.now() / 1000) - 86400;
  sql.prepare("INSERT INTO settings VALUES (?, ?)").run('gmail_state:' + user.email, JSON.stringify({ after: anterior }));
  const ver = () => JSON.parse(sql.prepare("SELECT value FROM settings WHERE key = ?").get('gmail_state:' + user.email).value);
  const leidos = [], paginas = [], consultas = new Set();
  let caida = true;
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname === '/token') return Response.json({ access_token: 'local' });
    if (url.pathname.endsWith('/messages')) {
      const p = url.searchParams.get('pageToken');
      paginas.push(p);
      consultas.add(url.searchParams.get('q'));
      const i = p === null ? 0 : p === 'a+b' ? 1 : 2;
      return Response.json({ messages: [{ id: String(3 - i) }], nextPageToken: ['a+b', 'c/d'][i] });
    }
    if (caida) { caida = false; return Response.json({ error: {} }, { status: 503 }); }
    const id = url.pathname.split('/').at(-1);
    leidos.push(id);
    return Response.json({ id, internalDate: String((anterior + Number(id)) * 1000), payload: { headers: [] } });
  });
  const correr = () => gmail.syncMailbox(env, user, gmail.DEFAULT_GMAIL);
  assert.equal((await correr()).seen, 0);
  assert.equal(ver().after, anterior);
  await assert.rejects(correr(), /503/);
  assert.equal(ver().after, anterior);
  assert.equal((await correr()).pending, 1);
  assert.equal((await correr()).pending, 0);
  assert.deepEqual(paginas, [null, 'a+b', 'c/d', 'c/d']);
  assert.deepEqual(leidos, ['1', '2', '3']);
  assert.equal(consultas.size, 1);
  assert.ok(ver().after > anterior);
  assert.ok(!ver().cola);
});

test('Calendar retoma la página con la misma ventana y conserva la fecha anterior si la segunda página falla', async (t) => {
  const { sql, DB } = base(t);
  const env = { DB, GOOGLE_SA_JSON };
  const anterior = '2026-01-01T00:00:00.000Z';
  sql.prepare("INSERT INTO settings VALUES (?, ?)").run('calendar_state:' + user.email, JSON.stringify({ after: anterior }));
  const ver = () => JSON.parse(sql.prepare("SELECT value FROM settings WHERE key = ?").get('calendar_state:' + user.email).value);
  const paginas = [], consultas = new Set();
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname === '/token') return Response.json({ access_token: 'local' });
    const p = url.searchParams.get('pageToken');
    paginas.push(p);
    assert.equal(url.searchParams.get('maxResults'), '25');
    url.searchParams.delete('pageToken');
    consultas.add(url.search);
    if (!p) return Response.json({ items: [{ id: 'uno', status: 'cancelled' }], nextPageToken: 'A+B' });
    if (paginas.length === 2) return Response.json({ error: { message: 'corte' } }, { status: 503 });
    return Response.json({ items: [{ id: 'dos', status: 'cancelled' }] });
  });
  const correr = () => calendar.syncCalendar(env, user, calendar.DEFAULT_CALENDAR);
  assert.equal((await correr()).pending, true);
  const inicio = ver().pagina.inicio;
  assert.equal(ver().after, anterior);
  await assert.rejects(correr(), /corte/);
  assert.equal(ver().after, anterior);
  assert.equal((await correr()).leidas, 1);
  assert.equal(ver().after, inicio);
  assert.ok(!ver().pagina);
  assert.deepEqual(paginas, [null, 'A+B', 'A+B']);
  assert.equal(consultas.size, 1);
});

test('Una reunión de 15 invitados conserva empresa principal y negocio único, sin consultas por persona al releerla', async (t) => {
  const { sql, DB, consultas } = base(t);
  contactos(sql, 15, 16);
  sql.exec(`INSERT INTO users(id,email,name,role) VALUES (1,'uno@example.test','Uno','admin');
    INSERT INTO pipelines(id,label) VALUES ('p','Prueba');
    INSERT INTO stages(id,pipeline_id,label,is_closed) VALUES ('a','p','Abierto',0),('c','p','Cerrado',1);
    INSERT INTO records(id, object_type, stage_id) VALUES (21,'deal','a'),(22,'deal','a'),(23,'deal','c'),(24,'deal','a'),(31,'company',null),(32,'company',null);
    INSERT INTO associations(from_id,from_type,to_id,to_type,is_primary) VALUES
      (1,'contact',21,'deal',0),(1,'contact',23,'deal',0),(2,'contact',22,'deal',0),(2,'contact',24,'deal',0),
      (1,'contact',31,'company',0),(1,'contact',32,'company',1);`);
  const e = { id: 'entrevista', start: { dateTime: '2026-01-01T00:00:00Z' },
    attendees: Array.from({ length: 15 }, (_, i) => ({ email: `PRUEBA${i + 1}@example.test` })) };
  const correr = () => calendar.registrarEvento({ DB }, user, e, calendar.DEFAULT_CALENDAR);
  assert.equal(await correr(), 'nueva');
  consultas.length = 0;
  assert.equal(await correr(), null);
  assert.ok(consultas.length <= 9, `${consultas.length} consultas al releer`);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM activity_links').get().n, 17);
  assert.deepEqual(sql.prepare('SELECT record_id FROM activity_links WHERE record_id > 15 ORDER BY record_id').all().map((r) => r.record_id), [21,32]);
});

const INDICES = '0208_kits_y_envios.sql';
const aplicarIndices = (sql) => sql.exec(readFileSync('migrations/' + INDICES, 'utf8'));
const plan = (sql, q) => sql.prepare('EXPLAIN QUERY PLAN ' + q).all().map((p) => p.detail);

test('la tarjeta completa busca las piezas por kit y mantiene los contadores de los pedidos existentes', async (t) => {
  const { sql, DB, consultas } = base(t, INDICES);
  const { adjuntosSql } = await vite.ssrLoadModule('/src/worker/productos.ts');
  sql.exec(`INSERT INTO records (id, object_type) VALUES (1,'order'),(2,'order');
    INSERT INTO produccion (task_id, pdv_task, record_id, estado, kit_task) VALUES
      ('kit','p1',1,'en proceso',NULL), ('pieza1','p1',1,'entregados','kit'),
      ('pieza2','p1',1,'en proceso','kit'), ('simple','p1',1,'listo para entregar',NULL),
      ('baja','p1',1,'anulado',NULL), ('otro','p2',2,'en proceso',NULL);`);
  const tarjetas = async () => (await adjuntosSql(DB, 'SELECT value FROM json_each(?)', ['[1,2]']).all()).results
    .sort((a,b) => a.record_id - b.record_id);
  const antes = await tarjetas();
  aplicarIndices(sql);
  const filas = await tarjetas();
  assert.deepEqual(filas, antes);
  assert.deepEqual(filas.map((f) => [f.prod_total, f.prod_listos]), [[3, 2], [1, 0]]);
  // Incluir el NOT EXISTS anidado. Un índice por pedido cubre el artículo exterior, pero no sus piezas.
  const p = plan(sql, consultas.at(-1));
  assert.ok(p.some((s) => s.includes('produccion_kit_task')), p.join('\n'));
  assert.ok(!p.some((s) => /^SCAN pk\b/.test(s)), p.join('\n'));
});

test('Marketing cuenta las quejas y rebotes desde la fecha de envío sin recorrer todo el historial', async (t) => {
  const { sql, DB, consultas } = base(t, INDICES);
  const { verEnvio } = await vite.ssrLoadModule('/src/worker/envio.ts');
  const reciente = new Date(Date.now() - 3600_000).toISOString();
  const viejo = new Date(Date.now() - 40 * 86400_000).toISOString();
  sql.exec("INSERT INTO mk_campanas(id, nombre) VALUES (1, 'Prueba')");
  const alta = sql.prepare(`INSERT INTO mk_envios (campana_id, email, estado, enviado_at, rebote, queja_at)
    VALUES (1, ?, 'enviado', ?, ?, ?)`);
  alta.run('uno@example.test', reciente, 'Permanent', null);
  alta.run('dos@example.test', reciente, 'Transient', reciente);
  alta.run('tres@example.test', viejo, 'Permanent', reciente);
  const contar = async () => (await verEnvio({ DB }, { user: { role: 'admin' } }, 'https://example.test')).numeros;
  const antes = await contar();
  aplicarIndices(sql);
  const numeros = await contar();
  assert.deepEqual(numeros, antes);
  assert.deepEqual([numeros.enviados_30d, numeros.rebotes_30d, numeros.quejas_30d], [2, 1, 1]);
  const p = plan(sql, consultas.find((q) => q.includes('rebotes_30d')));
  for (const indice of ['mk_envios_rebotes_fecha', 'mk_envios_quejas_fecha']) {
    assert.ok(p.some((s) => s.includes(indice) && s.startsWith('SEARCH ')), p.join('\n'));
  }
  assert.ok(!p.some((s) => /^SCAN mk_envios\b/.test(s)), p.join('\n'));
  sql.exec("UPDATE mk_envios SET rebote = 'Permanent' WHERE email = 'dos@example.test'");
  assert.equal((await contar()).rebotes_30d, 2);
});

test('la corrida registra su turno y conserva la señal de D1 ocupada aunque otro paso haya terminado bien', async (t) => {
  const { DB, sql } = base(t);
  const hora = Date.now();
  const corrida = salud.medirCorrida('*/10 * * * *', hora);
  await assert.rejects(corrida.paso(async () => { throw Error('D1 DB is overloaded'); }), /overloaded/);
  await corrida.paso(async () => 1);
  await corrida.terminar(DB);
  const fila = sql.prepare('SELECT programada, ocupada FROM salud_corridas').get();
  assert.equal(fila.programada, hora);
  assert.equal(fila.ocupada, 1);
});

test('los renglones se recorren por tramos aun sin coincidencias y se vuelven a mirar si el artículo llega después', async (t) => {
  const { DB, sql, consultas } = base(t);
  sql.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 101)
    INSERT INTO line_items(record_id) SELECT i FROM n;
    INSERT INTO line_items(record_id, clickup_task) VALUES (1, 'usado'), (2, NULL);
    INSERT INTO produccion(task_id, pdv_task, record_id, es_pdv) VALUES
      ('usado', 'p1', 1, 0), ('p2', 'p2', 2, 1), ('ultimo', 'p101', 101, 0)`);
  const cursor = () => sql.prepare("SELECT value FROM settings WHERE key = 'reatar_cursor'").get()?.value;
  const correr = () => productos.reatarPendientes(DB, 2);
  assert.deepEqual(await correr(), { pedidos: 0, atados: 0, mas: true });
  assert.equal(cursor(), '100');
  const q = consultas.find(s => s.includes('WITH tramo AS'));
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + q).all().map(r => r.detail).join('\n');
  assert.match(plan, /SEARCH line_items USING .*line_items_sin_articulo \(record_id>\?\)/);
  assert.match(plan, /SEARCH pr USING .*produccion_pedido_es_pdv/);
  assert.doesNotMatch(plan, /SCAN (pr|line_items|x)\b|TEMP B-TREE FOR DISTINCT/);
  sql.exec("INSERT INTO produccion(task_id, pdv_task, record_id) VALUES ('tardio', 'p1', 1)");
  assert.deepEqual(await correr(), { pedidos: 1, atados: 1, mas: false });
  assert.equal(cursor(), '0');
  assert.equal((await correr()).atados, 1);
  assert.deepEqual(sql.prepare('SELECT clickup_task FROM line_items WHERE record_id = 1 ORDER BY id').all().map(x => x.clickup_task), ['tardio', 'usado']);
  assert.equal(await productos.reatarRenglones(DB, 101), 0);
});

test('los pedidos ambiguos no bloquean al resto y una sobrecarga corta la tanda sin perder pendientes', async (t) => {
  const { DB, sql } = base(t);
  sql.exec(`INSERT INTO line_items(record_id) VALUES (1), (1), (2), (3), (4);
    INSERT INTO produccion(task_id, pdv_task, record_id) VALUES
      ('a1', 'p1', 1), ('a2', 'p2', 2), ('a3', 'p3', 3), ('a4', 'p4', 4)`);
  assert.deepEqual(await productos.reatarPendientes(DB, 2), { pedidos: 2, atados: 1, mas: true });
  const cursor = () => sql.prepare("SELECT value FROM settings WHERE key = 'reatar_cursor'").get().value;
  assert.equal(cursor(), '2');
  let veces = 0;
  const saturada = { ...DB, batch: async () => { veces++; throw Error('D1 DB is overloaded'); } };
  await assert.rejects(productos.reatarPendientes(saturada, 2), /overloaded/);
  assert.equal(veces, 1);
  assert.equal(cursor(), '2');
  assert.deepEqual(await productos.reatarPendientes(DB, 2), { pedidos: 2, atados: 2, mas: false });
  assert.equal(cursor(), '0');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM line_items WHERE clickup_task IS NULL').get().n, 2);
});

test('el cron de mantenimiento no toca las colas hasta que las sincronizaciones terminan y corre una sola vez', async (t) => {
  const { DB, sql, consultas } = base(t);
  const inicio = Date.parse('2026-12-21T12:00:00Z');
  const hora = inicio + 4 * 60_000;
  t.mock.timers.enable({ apis: ['Date'], now: hora });
  sql.exec("INSERT INTO settings(key, value) VALUES ('seeded', '1'); INSERT INTO line_items(record_id) VALUES (1)");
  const correr = async () => {
    const tareas = [];
    await worker.scheduled({ cron: '4-59/10 * * * *', scheduledTime: hora }, { DB }, { waitUntil: p => tareas.push(p) });
    await Promise.all(tareas);
  };
  const selecciones = () => consultas.filter(q => q.includes('WITH tramo AS')).length;
  await correr();
  assert.equal(selecciones(), 0);
  for (const [cron, cuando] of [['*/10 * * * *', inicio], ['2-59/5 * * * *', inicio + 120_000]]) {
    await salud.medirCorrida(cron, cuando).terminar(DB);
  }
  await correr();
  await correr();
  assert.equal(selecciones(), 1);
  for (const clave of ['records_telefonos_v', 'busqueda IS NULL', 'propietarios_cola', 'line_item_sync']) {
    assert.ok(consultas.some(q => q.includes(clave)), clave);
  }
  assert.deepEqual(sql.prepare('SELECT postergada FROM salud_corridas WHERE postergada IS NOT NULL ORDER BY id')
    .all().map(r => r.postergada), [1, 0, 1]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM hub_errores').get().n, 0);
});

test('abrir un pedido vincula lo que falta y en la próxima apertura ahorra las dos lecturas de vinculación', async (t) => {
  const { DB, sql, consultas } = base(t);
  sql.exec(`INSERT INTO line_item_sync(record_id, fetched_at, talles_v) VALUES (8, '2999-01-01', 999);
    INSERT INTO line_items(record_id, code, quantity) VALUES (8, 'GORRA', 1);
    INSERT INTO produccion(task_id, pdv_task, record_id, estado) VALUES ('art8', 'p8', 8, 'listo')`);
  const abrir = () => productos.orderProducts({ DB }, 8, {});
  const primera = await abrir();
  assert.equal(primera.items[0].clickup_task, 'art8');
  const relecturas = () => consultas.filter(q => q.includes('SELECT li.id, li.code, li.description') ||
    q.includes('SELECT task_id, pdv_task, nombre, codigo, cantidad, estado FROM produccion')).length;
  assert.equal(relecturas(), 2);
  consultas.length = 0;
  assert.deepEqual((await abrir()).items, primera.items);
  assert.equal(relecturas(), 0);
});
