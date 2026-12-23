// Combinar por la pantalla y por el conector (22/12/2026): lo que cuelga de cada registro pasa al que queda.
// La lista completa, tabla por tabla, la prueba combinar-todo.test.mjs; acá va el circuito entero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString())[0].results;
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
async function crear(tipo, props) {
  const r = await call('POST', `/records/${tipo}`, { props });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
}
const empresa = (nombre) => crear('company', { name: `${nombre} ${RUN}` });
const pedido = (nombre) => crear('order', { hs_order_name: `${nombre} ${RUN}` });
const AHORA = new Date().toISOString();
const muestra = (col, id, que) => `INSERT INTO muestras (fecha, descripcion, ${col}, desde, created_at, updated_at) VALUES ('2026-12-22', '${que} ${RUN}', ${id}, '2026-12-22', '${AHORA}', '${AHORA}')`;

test('dos empresas: muestras, encargos, notas, razones sociales y paradas pasan a la que queda', async () => {
  const queda = await empresa('Queda'), sale = await empresa('Sale');
  sql(`${muestra('company_id', sale, 'De la empresa')};
    INSERT INTO encargos (fecha, destino, company_id) VALUES ('2026-12-22', 'Encargo ${RUN}', ${sale});
    INSERT INTO logistica_notas (alcance, company_id, texto) VALUES ('siempre', ${sale}, 'Nota ${RUN}');
    INSERT INTO razones_sociales (cuit, razon, company_id) VALUES ('cuit-${RUN}', 'Razon ${RUN}', ${sale});
    INSERT INTO cronograma_horas (fecha, clave, modo, minutos, at) VALUES ('2026-12-22', 'e:${sale}', 'desde', 600, '${AHORA}')`);
  assert.equal((await call('POST', `/records/company/${queda}/merge`, { other_id: sale })).status, 200);
  assert.deepEqual(sql(`SELECT (SELECT company_id FROM muestras WHERE descripcion = 'De la empresa ${RUN}') AS muestra,
    (SELECT company_id FROM encargos WHERE destino = 'Encargo ${RUN}') AS encargo, (SELECT company_id FROM logistica_notas WHERE texto = 'Nota ${RUN}') AS nota,
    (SELECT company_id FROM razones_sociales WHERE cuit = 'cuit-${RUN}') AS razon, (SELECT COUNT(*) FROM cronograma_horas WHERE clave = 'e:${queda}') AS horas`)[0],
  { muestra: queda, encargo: queda, nota: queda, razon: queda, horas: 1 });
});

test('dos pedidos con una facturación en curso cada uno: avisa y no combina', async () => {
  const queda = await pedido('Queda'), sale = await pedido('Sale');
  const quien = sql('SELECT MIN(id) AS id FROM users')[0].id;
  sql(`INSERT INTO facturaciones (record_id, estado, solicitada_por) VALUES (${queda}, 'solicitada', ${quien}), (${sale}, 'solicitada', ${quien})`);
  const no = await call('POST', `/records/order/${queda}/merge`, { other_id: sale });
  assert.equal(no.status, 409, JSON.stringify(no.data));
  assert.equal(sql(`SELECT archived FROM records WHERE id = ${sale}`)[0].archived, 0, 'no quedó a medias');
  sql(`UPDATE facturaciones SET estado = 'cancelada' WHERE record_id = ${queda}`);
  assert.equal((await call('POST', `/records/order/${queda}/merge`, { other_id: sale })).status, 200);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM facturaciones WHERE record_id = ${queda}`)[0].n, 2);
});

test('lo que quedó de combinaciones viejas: Salud del Hub lo cuenta y solo se pasa con «Arreglar»', async () => {
  const queda = await pedido('Vieja queda'), medio = await pedido('Vieja medio'), sale = await pedido('Vieja sale');
  // Combinadas en cadena antes del arreglo: sale → medio → queda.
  sql(`UPDATE records SET archived = 1, merged_into = ${medio} WHERE id = ${sale};
    UPDATE records SET archived = 1, merged_into = ${queda} WHERE id = ${medio};
    ${muestra('order_id', sale, 'Suelta')}`);
  const donde = () => sql(`SELECT order_id FROM muestras WHERE descripcion = 'Suelta ${RUN}'`)[0].order_id;
  const r = await call('POST', '/salud/chequeos/correr');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = r.data.chequeos.find((x) => x.clave === 'datos_de_combinados');
  assert.ok(c.cantidad >= 1 && c.arreglo, JSON.stringify(c));
  assert.ok(c.muestra.some((m) => m.texto.startsWith('Muestras (por pedido): ')), JSON.stringify(c.muestra));
  assert.equal(c.muestra.reduce((s, m) => s + m.n, 0), c.cantidad, 'los renglones suman el total');
  assert.equal(donde(), sale, 'no se corrige solo');
  const a = await call('POST', '/salud/chequeos/datos_de_combinados/arreglar');
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.quedan, 0);
  assert.equal(donde(), queda);
});
