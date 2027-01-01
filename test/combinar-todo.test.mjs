// Al combinar dos registros no queda nada en el archivado (src/worker/combinar.ts; pedido del 22/12/2026).
// La base se arma con las migraciones, sin servidor: si una tabla nueva apunta a un registro y nadie la sumó, falla acá.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { NO_PASA, PASA, TABLAS_CON_PARADA, arreglarSueltasSql, contarSueltas, pasarSql } from '../src/worker/combinar.ts';

const RAIZ = new URL('../', import.meta.url).pathname;

// Una sola base para todo el archivo (armarla lleva casi un segundo); cada prueba deshace lo suyo.
const DB = armar();
function base() {
  if (DB.isTransaction) DB.exec('ROLLBACK');
  DB.exec('BEGIN');
  return DB;
}
function armar() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(`${RAIZ}migrations`).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(`${RAIZ}migrations/${f}`, 'utf8'));
  // Las filas de prueba llevan solo lo que hace falta: sin usuarios, enlaces ni estados de verdad.
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON;');
  return db;
}
const tablasDe = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").all().map((t) => t.name);

// Columnas que terminan en «_id» y NO son un registro (contacto, empresa, negocio o pedido): apuntan a otra cosa.
const OTRA_COSA = new Set([
  // personas y equipos
  'user_id', 'persona_id', 'team_id', 'owner_id', 'vendedor_id', 'responsable_id', 'comercial_id', 'jefe_id', 'obs_user_id', 'asignada_user_id', 'mano_user_id',
  'remitente_user_id', 'cargo_id', 'usuario_id', 'clickup_id', 'hs_owner_id',
  // actividades (tareas, notas) y mensajes: activity_links y mensajes pasan con su registro
  'activity_id', 'tarea_id', 'agradecer_tarea_id', 'nota_id', 'mensaje_id', 'aviso_id', 'comentario_id', 'thread_id',
  // hijas de una fila que sí pasa, o cosas con su propia tabla
  'pipeline_id', 'stage_id', 'encargo_id', 'idea_id', 'document_id', 'nc_id', 'muestra_id', 'origen_id', 'file_id', 'remito_id', 'token_id',
  'adjunto_id', 'direccion_id', 'lugar_id', 'grupo_id', 'logo_id', 'link_id', 'session_id', 'facturacion_id', 'bloqueo_id', 'segmento_id',
  'plantilla_id', 'campana_id', 'envio_id', 'charla_id', 'option_id', 'tanda_id', 'cotizacion_id', 'clave_id', 'boceto_id', 'mail_id',
  // de afuera del Hub
  'hs_id', 'external_id', 'client_id', 'task_id', 'drive_id', 'datos_drive_id', 'foto_drive_id', 'place_id', 'transaccion_id', 'conversation_id',
  'oc_id', 'studio_id', 'stp_id', 'mov_id', 'message_id', 'gmail_id', 'inbound_id', 'chat_id',
  // EOS (docs/EOS.md): personas, equipos, reuniones y lo que se carga adentro
  'equipo_id', 'padre_id', 'lider_id', 'anota_id', 'tiempo_id', 'duenio_id', 'de_id', 'para_id', 'a_id', 'b_id', 'numero_id', 'roca_id', 'asunto_id', 'reunion_id', 'cosa_id', 'meta_id', 'proceso_id',
  // marca del cliente (marcas_cliente), que tiene su propia unión al combinar
  'marca_id',
]);

test('toda columna que apunta a un registro está en PASA o en NO_PASA', () => {
  const db = base();
  const anotadas = new Set([...PASA.map((r) => `${r.tabla}.${r.col}`), ...Object.keys(NO_PASA)]);
  const reales = new Set();
  const faltan = [];
  for (const t of tablasDe(db)) {
    const fks = new Set(db.prepare(`PRAGMA foreign_key_list(${t})`).all().filter((f) => f.table === 'records').map((f) => f.from));
    for (const { name: c } of db.prepare(`PRAGMA table_info(${t})`).all()) {
      reales.add(`${t}.${c}`);
      if ((fks.has(c) || (c.endsWith('_id') && !OTRA_COSA.has(c))) && !anotadas.has(`${t}.${c}`)) faltan.push(`${t}.${c}`);
    }
  }
  assert.deepEqual(faltan, [], 'Si apunta a un contacto, empresa, negocio o pedido, sumala a PASA en src/worker/combinar.ts (o a NO_PASA con el motivo). '
    + 'Si apunta a otra cosa, sumala a OTRA_COSA en esta prueba.');
  assert.deepEqual([...anotadas].filter((x) => !reales.has(x)), [], 'combinar.ts nombra columnas que no existen');
});

// Una fila con lo mínimo: las obligatorias sin valor por defecto llevan algo distinto en cada fila.
let n = 1000;
function fila(db, tabla, valores) {
  const v = { ...valores };
  const cols = db.prepare(`PRAGMA table_info(${tabla})`).all();
  for (const c of cols) {
    const rowid = c.pk && c.type === 'INTEGER' && cols.filter((x) => x.pk).length === 1;
    if (v[c.name] === undefined && !rowid && (c.pk || (c.notnull && c.dflt_value == null))) v[c.name] = /INT|REAL/.test(c.type) ? ++n : `x${++n}`;
  }
  const ks = Object.keys(v);
  db.prepare(`INSERT INTO ${tabla} (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`).run(...ks.map((k) => v[k]));
}
const cuantas = (db, r, id) => db.prepare(`SELECT COUNT(*) AS n FROM ${r.tabla} WHERE ${r.col} = ?`).get(id).n;
const combinar = (db, tipo, de, a) => { for (const q of pasarSql(tipo, de, a)) db.prepare(q.sql).run(...q.binds); };
const arreglar = (db) => { for (const q of arreglarSueltasSql()) db.prepare(q).run(); };
const registro = (db, id, tipo, enCual = null) => db.prepare('INSERT INTO records (id, object_type, name, props, archived, merged_into) VALUES (?, ?, ?, ?, ?, ?)')
  .run(id, tipo, `R${id}`, '{}', enCual ? 1 : 0, enCual);
const A = 1, DE = 2;

for (const r of PASA) {
  test(`pasa ${r.tabla}.${r.col}`, () => {
    for (const tipo of r.tipos) {
      const db = base();
      const cantidad = r.unica && !r.unica.length && db.prepare(`PRAGMA table_info(${r.tabla})`).all().some((c) => c.name === r.col && c.pk) ? 1 : 2;
      for (let i = 0; i < cantidad; i++) fila(db, r.tabla, { [r.col]: DE, ...(r.choca ? { estado: 'emitida' } : {}) });
      combinar(db, tipo, DE, A);
      assert.equal(cuantas(db, r, A), cantidad);
      assert.equal(cuantas(db, r, DE), 0);
    }
  });
}

test('si el que queda ya tiene lo suyo, vale lo suyo', () => {
  const db = base();
  fila(db, 'entrega_direcciones', { record_id: A, direccion: 'La del que queda' });
  fila(db, 'entrega_direcciones', { record_id: DE, direccion: 'La otra' });
  fila(db, 'pedido_np', { record_id: A, producto: 'p1', np: 'A' });
  fila(db, 'pedido_np', { record_id: DE, producto: 'p1', np: 'B' });
  fila(db, 'pedido_np', { record_id: DE, producto: 'p2', np: 'C' });
  fila(db, 'facturaciones', { record_id: A, estado: 'solicitada' });
  fila(db, 'facturaciones', { record_id: DE, estado: 'emitida' });
  combinar(db, 'order', DE, A);
  assert.deepEqual(db.prepare('SELECT direccion FROM entrega_direcciones WHERE record_id = ?').all(A).map((x) => x.direccion), ['La del que queda']);
  assert.deepEqual(db.prepare('SELECT np FROM pedido_np WHERE record_id = ? ORDER BY producto').all(A).map((x) => x.np), ['A', 'C']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM facturaciones WHERE record_id = ?').get(A).n, 2);
});

test('las paradas de la Ruta del día de la empresa pasan a la que queda, y las de otra empresa no se tocan', () => {
  const db = base();
  for (const t of TABLAS_CON_PARADA) { fila(db, t, { clave: 'e:2' }); fila(db, t, { clave: 'e:22' }); }
  fila(db, 'cronograma_rutas', { orden: '["p:x","e:2","e:22"]' });
  fila(db, 'encargos', { junto_a: 'e:2' });
  combinar(db, 'company', DE, A);
  for (const t of TABLAS_CON_PARADA) assert.deepEqual(db.prepare(`SELECT clave FROM ${t} ORDER BY clave`).all().map((x) => x.clave), ['e:1', 'e:22'], t);
  assert.equal(db.prepare('SELECT orden FROM cronograma_rutas').get().orden, '["p:x","e:1","e:22"]');
  assert.equal(db.prepare('SELECT junto_a FROM encargos').get().junto_a, 'e:1');
});

test('Salud del Hub cuenta lo que quedó de combinaciones viejas, y no lo que ya vale en el que quedó', () => {
  const db = base();
  registro(db, A, 'order'); registro(db, DE, 'order', A);
  const total = () => contarSueltas().reduce((s, q) => s + db.prepare(q.sql).get().n, 0);
  assert.equal(total(), 0);
  fila(db, 'muestras', { order_id: DE });
  fila(db, 'entrega_direcciones', { record_id: A });
  fila(db, 'entrega_direcciones', { record_id: DE });
  assert.equal(total(), 1);
  arreglar(db);
  assert.equal(total(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entrega_direcciones WHERE record_id = ?').get(A).n, 1, 'no se suman a las suyas');
});

// 23/12/2026: había 2.670 datos sueltos de cientos de registros; de a uno, «Arreglar» pasaba el tope de consultas por pedido.
test('«Arreglar» pasa lo de todos de una vez, con pocas consultas, y no junta lo de dos registros en uno', () => {
  assert.ok(arreglarSueltasSql().length <= 100, 'no depende de cuántos registros haya');
  const db = base();
  registro(db, A, 'contact');
  for (let id = 100; id < 900; id++) { registro(db, id, 'contact', A); fila(db, 'consultas', { contact_id: id }); }
  registro(db, 1000, 'order');
  for (const id of [1001, 1002]) { registro(db, id, 'order', 1000); for (let i = 0; i < 2; i++) fila(db, 'entrega_direcciones', { record_id: id }); }
  registro(db, 2000, 'company'); registro(db, 2001, 'company', 2000);
  fila(db, 'lugares', { company_id: 2001 });
  fila(db, 'cronograma_horas', { clave: 'e:2001' });
  arreglar(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM consultas WHERE contact_id = ?').get(A).n, 800);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entrega_direcciones WHERE record_id = 1000').get().n, 2, 'las de uno solo');
  assert.equal(db.prepare('SELECT company_id FROM lugares').get().company_id, 2000);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cronograma_horas WHERE clave = 'e:2000'").get().n, 1);
});
