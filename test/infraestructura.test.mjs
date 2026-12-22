// Planes reales de SQLite, caché de inicio, turnos de mantenimiento y medición sin D1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { correrTandas, reservarTurno } from '../src/worker/turnosMantenimiento.ts';
import { grupoApi, medirRespuesta, resumirTiempos, rutaApi } from '../src/worker/tiemposApi.ts';

const raiz = new URL('../', import.meta.url).pathname;
function base() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(raiz + 'migrations').filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(raiz + 'migrations/' + f, 'utf8'));
  return db;
}

test('la caché de inicio se invalida en cada edición del catálogo, incluso si se hizo por fuera de la pantalla', () => {
  const db = base();
  const version = () => db.prepare('SELECT version FROM catalogo_inicio WHERE id = 1').get().version;
  const cambia = sql => {
    const v = version();
    db.exec(sql);
    assert.notEqual(version(), v, sql);
  };
  cambia("INSERT INTO properties(object_type, name, label, type) VALUES ('contact', 'prueba_cache', 'Prueba', 'string')");
  cambia("INSERT INTO teams(id, name) VALUES (912312, 'Equipo de prueba')");
  cambia("INSERT INTO pipelines(id, label) VALUES ('cache_prueba', 'Prueba')");
  cambia("INSERT INTO stages(id, pipeline_id, label) VALUES ('cache_etapa', 'cache_prueba', 'Prueba')");
  cambia("INSERT INTO tags(id, name, color) VALUES (912313, 'Prueba', 'blue')");
  for (const [tabla, campo, filtro] of [
    ['properties','label',"name = 'prueba_cache'"], ['stages','label',"id = 'cache_etapa'"],
    ['pipelines','label',"id = 'cache_prueba'"], ['teams','name','id = 912312'], ['tags','name','id = 912313'],
  ]) {
    cambia(`UPDATE ${tabla} SET ${campo} = 'Otro' WHERE ${filtro}`);
    cambia(`DELETE FROM ${tabla} WHERE ${filtro}`);
  }
  const anterior = version();
  db.exec("INSERT INTO records(object_type, name) VALUES ('contact','Prueba')");
  assert.equal(version(), anterior);
  db.close();
});

test('al abrir y mantener el Hub se usan índices por responsable, versión y registro', () => {
  const db = base();
  const plan = (archivo, fragmento) => {
    const src = readFileSync(raiz + 'src/worker/' + archivo + '.ts', 'utf8');
    const sql = src.split('`').find(s => s.startsWith(fragmento));
    assert.ok(sql, fragmento);
    return db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map(r => r.detail).join('\n');
  };
  assert.match(plan('api', 'SELECT pipeline_id FROM records WHERE object_type'), /USING COVERING INDEX records_negocios_responsable/);
  assert.match(plan('records', 'SELECT id, props, updated_at FROM records INDEXED'), /USING INDEX records_telefonos_v \(telefonos_v<\?\)/);
  assert.match(plan('propietarios', 'SELECT r.id, r.object_type, r.owner_id'), /SEARCH r USING INTEGER PRIMARY KEY/);
  assert.match(plan('propietarios', 'SELECT c.record_id, c.old_value'), /record_id=\? AND prop=\?/);
  db.close();
});

const hora = Date.parse('2026-12-21T12:00:00Z');
test('un turno de mantenimiento no se repite ni si llega atrasado', async () => {
  const db = base();
  const d1 = { prepare: sql => ({ bind: valor => ({ run: () => ({ meta: db.prepare(sql).run(valor) }) }) }) };
  assert.equal(await reservarTurno(d1, hora), true);
  assert.equal(await reservarTurno(d1, hora + 5000), false);
  assert.equal(await reservarTurno(d1, hora + 600000), true);
  assert.equal(await reservarTurno(d1, hora), false);
  db.close();
});

test('las colas se turnan, terminan al vaciarse y respetan los máximos sin superponerse', async () => {
  const llamadas = [];
  let activa = false;
  const cola = nombre => ({ tanda: 10, maximo: 25, ejecutar: async limite => {
    assert.equal(activa, false);
    activa = true;
    llamadas.push(nombre + limite);
    await Promise.resolve();
    activa = false;
    return nombre !== 'b';
  } });
  const colas = ['a', 'b', 'c', 'd'].map(cola);
  await correrTandas(hora, colas, () => false, () => 0);
  assert.deepEqual(llamadas, ['a10','b10','c10','d10','a10','c10','d10','a5','c5','d5']);
  llamadas.length = 0;
  await correrTandas(hora + 600000, colas, () => llamadas.length >= 1, () => 0);
  assert.deepEqual(llamadas, ['b10']);
  await correrTandas(hora, colas, () => true);
  assert.deepEqual(llamadas, ['b10']);
});

test('el mantenimiento cede después de una tanda lenta o al agotar el tiempo del turno', async () => {
  for (const [ms, total] of [[410, 1], [300, 5]]) {
    let tiempo = 0;
    const cola = { tanda: 5, maximo: 100, ejecutar: async () => { tiempo += ms; return true; } };
    await correrTandas(hora, [cola], () => false, () => tiempo);
    assert.equal(tiempo, ms * total);
  }
});

test('tiempos de API separa lecturas, acciones y servicios sin copiar datos de la URL', () => {
  assert.equal(grupoApi('/api/meta', 'GET', false), 'lecturas');
  assert.equal(grupoApi('/api/meta', 'GET', true), 'token');
  assert.equal(grupoApi('/api/records/company', 'POST', false), 'acciones');
  assert.equal(grupoApi('/mcp/ejemplo', 'POST', true), 'conector');
  assert.equal(grupoApi('/hooks/ejemplo', 'POST', true), 'integracion');
  assert.equal(grupoApi('/api/avatar/prueba', 'GET', false), null);
  assert.equal(grupoApi('/health', 'GET', false), null);
  assert.equal(rutaApi('GET', '/api/records/:type/:id', '/api/records/deal/932'), 'GET /api/records/deal/:id');
  assert.equal(rutaApi('GET', '/api/records/:type', '/api/records/privado'), 'GET /api/records/:type');
  assert.equal(rutaApi('POST', '/mcp/:token', '/mcp/dato'), 'POST /mcp/:token');
  const datos = [];
  const ae = { writeDataPoint: d => datos.push(d) };
  medirRespuesta(ae, 'lecturas', 'GET /api/meta', 999, 200, false, 'catalogo;desc="hit"');
  medirRespuesta(ae, 'acciones', 'POST /api/test', 500, 201, false, null);
  medirRespuesta(ae, 'lecturas', 'GET /api/meta', 1, 429, true, null);
  medirRespuesta(ae, 'acciones', 'POST /api/test', 1, 429, false, null);
  assert.deepEqual(datos.map(d => d.doubles), [[999,1,1,0,1,1],[500,1,0,0,0,0],[1,0,0,1,0,0],[1,0,0,0,0,0]]);
});

test('Salud conserva los totales aunque muestre solo las rutas con más tiempo acumulado', () => {
  assert.equal(resumirTiempos(null), undefined);
  assert.equal(resumirTiempos([]), undefined);
  const filas = Array.from({ length: 12 }, (_, i) => ({ grupo: 'lecturas', ruta: 'GET /api/test' + i, n: '10', ms: i * 10, ok: 8, rapidas: 7, ocupada: 1 }));
  const resumen = resumirTiempos([...filas, null, { grupo: 'desconocido', n: 900 }]);
  assert.equal(resumen.rutas.length, 8);
  assert.equal(resumen.rutas[0].ruta, 'GET /api/test11');
  assert.deepEqual(resumen.grupos, [{ grupo: 'lecturas', n: 120, ok: 96, ms: 660, rapidas: 84, ocupada: 12, aciertos: 0, cargas: 0 }]);
});
