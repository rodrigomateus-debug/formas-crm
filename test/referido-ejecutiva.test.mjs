// «Referido» separado de «Ejecutiva de cuentas» (migración 0248, 30/12/2026): solo los referidos de verdad cambian, el
// resto pasa a leerse «Ejecutiva de cuentas» sin tocar sus datos, y queda anotado cómo volver atrás. No necesita el servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../migrations/', import.meta.url).pathname;
const YO = '0248_referido_y_ejecutiva.sql';
const leer = (f) => readFileSync(DIR + f, 'utf8');
const VIEJAS = [{ value: 'Contacto por Whatsapp', label: 'Whatsapp' }, { value: 'Ejecutiva de cuentas', label: 'Referido' }, { value: 'Propia', label: 'Agregada a mano' }];

test('los datos de antes: cambian los referidos de verdad, el resto no se toca, y se puede volver atrás', () => {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql') && x < YO).sort()) db.exec(leer(f));
  const prop = db.prepare("INSERT OR REPLACE INTO properties (object_type, name, label, type, options, group_name) VALUES (?, ?, ?, 'enum', ?, 'Origen')");
  prop.run('deal', 'origen_del_negocio', 'Medio de origen', JSON.stringify(VIEJAS));
  prop.run('contact', 'origen_del_contacto', 'Canal de contacto', JSON.stringify(VIEJAS));
  const reg = db.prepare("INSERT INTO records (id, object_type, name, props, pipeline_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '2026-01-01', '2026-01-01')");
  const E = 'Ejecutiva de cuentas', CORP = '674405796';
  const negocio = (id, pipe, p) => reg.run(id, 'deal', `n${id}`, JSON.stringify(p), pipe);
  const contacto = (id, p) => reg.run(id, 'contact', `c${id}`, JSON.stringify(p), null);
  negocio(1, CORP, { origen_del_negocio: E });
  negocio(2, 'default', { origen_del_negocio: E, tipo_de_origen: 'Referido' });
  negocio(3, 'default', { origen_del_negocio: E });                               // su contacto es un referido
  negocio(4, 'default', { origen_del_negocio: E, tipo_de_origen: 'Sin identificar' });
  negocio(5, CORP, { origen_del_negocio: E });                                    // Corporate, aunque su contacto lo sea
  negocio(6, 'default', { origen_del_negocio: 'Contacto por Whatsapp', tipo_de_origen: 'Referido' });
  negocio(7, 'default', {});
  contacto(20, { origen_del_contacto: E, tipo_de_origen: 'Referido' });
  contacto(21, { origen_del_contacto: E, tipo_de_origen: 'Prospección' });
  contacto(22, { origen_del_contacto: E });
  const as = db.prepare("INSERT INTO associations (from_type, from_id, to_type, to_id) VALUES ('deal', ?, 'contact', ?)");
  for (const [n, c] of [[1, 21], [3, 20], [4, 22], [5, 20]]) as.run(n, c);

  const foto = () => Object.fromEntries(db.prepare('SELECT id, props, updated_at FROM records').all().map((r) => [r.id, `${r.props} ${r.updated_at}`]));
  const antes = foto();
  db.exec(leer(YO));

  const valor = (id) => { const p = JSON.parse(db.prepare('SELECT props FROM records WHERE id = ?').get(id).props); return p.origen_del_negocio ?? p.origen_del_contacto; };
  assert.deepEqual([2, 3, 20].map(valor), ['Referido', 'Referido', 'Referido']);
  const despues = foto();
  for (const id of [1, 4, 5, 6, 7, 21, 22]) assert.equal(despues[id], antes[id], `el ${id} no se toca`);

  for (const n of ['origen_del_negocio', 'origen_del_contacto']) {
    const p = db.prepare('SELECT options, description FROM properties WHERE name = ?').get(n);
    assert.deepEqual(JSON.parse(p.options), [VIEJAS[0], { value: E, label: E }, { value: 'Referido', label: 'Referido' }, VIEJAS[2]], n);
    assert.match(p.description, /«Referido» solo si alguien lo recomendó/);
  }

  // Repetirla no duplica nada, y con lo anotado se vuelve al valor de antes.
  db.exec(leer(YO));
  const anotados = db.prepare("SELECT record_id AS id, prop, old_value AS v FROM changes WHERE source = 'referido-0248' ORDER BY 1").all();
  assert.deepEqual(anotados.map((x) => x.id), [2, 3, 20]);
  assert.equal(JSON.parse(db.prepare("SELECT options FROM properties WHERE name = 'origen_del_negocio'").get().options).length, 4);
  for (const x of anotados) db.prepare(`UPDATE records SET props = json_set(props, '$.${x.prop}', ?) WHERE id = ?`).run(x.v, x.id);
  assert.deepEqual(foto(), antes);
});
