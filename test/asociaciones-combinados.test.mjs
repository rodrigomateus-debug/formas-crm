// Asociaciones a registros combinados (guardia del 23/12/2026; src/worker/combinados.ts, migración 0224): la carga desde
// HubSpot volvía a asociar con el registro combinado, y «Arreglar» perdía las de una combinación encadenada (A en B y
// después B en C). Las tres primeras no necesitan el servidor; la última va contra `npm run dev`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { asociacionesAlQueQuedoSql } from '../src/worker/combinados.ts';

const RAIZ = new URL('../', import.meta.url).pathname;
const MIGRACION = readFileSync(RAIZ + 'migrations/0224_asociaciones_combinados.sql', 'utf8');

function base() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(RAIZ + 'migrations').filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(RAIZ + 'migrations/' + f, 'utf8'));
  const reg = db.prepare("INSERT INTO records (id, object_type, name, props, archived, merged_into, created_at, updated_at) VALUES (?, ?, ?, '{}', ?, ?, '2026-01-01', '2026-01-01')");
  // Empresas: 1 se combinó en 2, y 2 en 3. 5 quedó sola. 6 y 7 en círculo (no debería pasar). Contacto 20 se combinó en 21.
  for (const [id, tipo, en] of [[3, 'company', null], [2, 'company', 3], [1, 'company', 2], [5, 'company', null], [6, 'company', null], [7, 'company', 6],
    [10, 'deal', null], [11, 'deal', null], [12, 'deal', null], [13, 'deal', null], [21, 'contact', null], [20, 'contact', 21]]) reg.run(id, tipo, `r${id}`, en ? 1 : 0, en);
  db.exec('UPDATE records SET merged_into = 7 WHERE id = 6');
  const as = db.prepare('INSERT INTO associations (from_type, from_id, to_type, to_id, is_primary) VALUES (?, ?, ?, ?, ?)');
  const dos = (ta, a, tb, b, p = 0) => { as.run(ta, a, tb, b, p); as.run(tb, b, ta, a, p); };
  dos('deal', 10, 'company', 1, 1);                                   // encadenada: 1 → 2 → 3, y sigue siendo la principal
  dos('deal', 11, 'company', 2); dos('deal', 11, 'company', 3, 1);    // ya estaba en la que quedó, y es la principal
  dos('deal', 12, 'company', 5, 1);                                   // no tiene nada que ver
  dos('deal', 13, 'company', 6);                                      // círculo: no se toca
  dos('contact', 20, 'company', 2);                                   // los dos combinados
  dos('company', 1, 'company', 3);                                    // con sí misma después de combinar: se saca
  return db;
}
const pares = (db) => db.prepare('SELECT from_id AS a, to_id AS b, is_primary AS p FROM associations WHERE from_id < to_id ORDER BY 1, 2').all().map((r) => `${r.a}-${r.b}${r.p ? '*' : ''}`);
const ESPERADO = ['3-10', '3-11*', '3-21', '5-12*', '6-13'];

test('«Arreglar» pasa todo al último de la cadena, sin perder ni repetir', () => {
  const db = base();
  for (const s of asociacionesAlQueQuedoSql()) db.exec(s);
  assert.deepEqual(pares(db), ESPERADO);
  // La empresa principal del negocio lo sigue siendo, y hay una sola.
  for (const n of [10, 11]) assert.deepEqual(db.prepare("SELECT to_id AS e, is_primary AS p FROM associations WHERE from_id = ? AND to_type = 'company'").all(n).map((r) => [r.e, r.p]), [[3, 1]]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM associations a WHERE NOT EXISTS (SELECT 1 FROM associations b WHERE b.from_id = a.to_id AND b.to_id = a.from_id)').get().n, 0, 'siempre en los dos sentidos');
});

test('la migración hace lo mismo, también con las actividades, y se puede repetir', () => {
  const db = base();
  db.exec(`INSERT INTO activities (id, type, occurred_at) VALUES (1, 'note', '2026-01-01'), (2, 'note', '2026-01-01'), (3, 'note', '2026-01-01');
    INSERT INTO activity_links (activity_id, record_id, object_type) VALUES (1, 1, 'company'), (2, 2, 'company'), (2, 3, 'company'), (3, 5, 'company')`);
  for (let i = 0; i < 2; i++) {
    db.exec(MIGRACION);
    assert.deepEqual(pares(db), ESPERADO);
    // La empresa principal del negocio lo sigue siendo, y hay una sola.
    for (const n of [10, 11]) assert.deepEqual(db.prepare("SELECT to_id AS e, is_primary AS p FROM associations WHERE from_id = ? AND to_type = 'company'").all(n).map((r) => [r.e, r.p]), [[3, 1]]);
    assert.deepEqual(db.prepare('SELECT activity_id AS a, record_id AS r FROM activity_links ORDER BY 1, 2').all().map((l) => `${l.a}-${l.r}`), ['1-3', '2-3', '3-5']);
  }
});

test('la migración tiene el mismo arreglo que Salud del Hub', () => {
  for (const s of asociacionesAlQueQuedoSql()) assert.ok(MIGRACION.includes(s), s);
});

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
test('la carga desde HubSpot asocia con el que quedó, no con el combinado', async (t) => {
  if (!await fetch(`${CRM}/health`).then((r) => r.ok).catch(() => false)) return t.skip('sin el CRM corriendo');
  const seed = Date.now() % 1e6;
  const hs = (n) => String(72_000_000_000 + seed * 100 + n);
  const api = async (method, path, body) => {
    const res = await fetch(`${CRM}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const token = (await api('POST', '/tokens', { name: `combinados ${seed}`, source: 'hubspot' })).data.token;
  const hook = async (body) => {
    const res = await fetch(`${CRM}/hooks/migrate`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const rec = (n, type, props) => ({ type, hs_id: hs(n), props, created_at: '2026-01-01T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' });
  await hook({ kind: 'records', force: true, items: [
    rec(1, 'companies', { name: `Queda ${seed}` }), rec(2, 'companies', { name: `Se combina ${seed}` }), rec(3, 'deals', { dealname: `Negocio ${seed}`, pipeline: 'default' }),
  ] });
  await hook({ kind: 'associations', items: [{ from: hs(3), to: hs(2), primary: true }] });
  const m = await api('POST', `/records/company/${hs(1)}/merge`, { other_id: Number(hs(2)) });
  assert.ok(m.status < 300, JSON.stringify(m));

  const empresas = async () => ((await api('GET', `/records/deal/${hs(3)}`)).data.associations.company ?? []).map((r) => String(r.id));
  assert.deepEqual(await empresas(), [hs(1)], 'al combinar pasa al que queda');
  // HubSpot sigue con la vieja: el 1 a 1 del negocio la manda de nuevo.
  await hook({ kind: 'associations', replace: [hs(3)], items: [{ from: hs(3), to: hs(2), primary: true }] });
  assert.deepEqual(await empresas(), [hs(1)], 'la carga no la vuelve a la combinada');
  // Y el 1 a 1 de la empresa que quedó, que en HubSpot no tiene ese negocio, no se lo saca.
  await hook({ kind: 'associations', replace: [hs(1)], items: [] });
  assert.deepEqual(await empresas(), [hs(1)]);
  await hook({ kind: 'activities', force: true, items: [{ hs_id: hs(9), type: 'note', body: `Nota ${seed}`, created_at: '2026-01-01T10:00:00Z', links: [hs(2)] }] });
  const linea = await api('GET', `/records/company/${hs(1)}/timeline`);
  assert.ok(JSON.stringify(linea.data).includes(`Nota ${seed}`), 'la nota se ve en la que quedó');
});
