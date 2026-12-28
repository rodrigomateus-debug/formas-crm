// Salud del Hub, parte 5: las cuentas del semáforo de la base (src/worker/saludBaseCalc.ts), sin servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITE_BYTES, alertasOtras, avisoFinnegans, consultaParaPlan, evaluarBase, frenteDe, pisadas, riesgo, tablasRecorridas } from '../src/worker/saludBaseCalc.ts';

const CAMP = '2-59/5 * * * *';
const AHORA = Date.parse('2026-12-17T08:00:00Z');
const inf = (extra = {}) => ({ at: '2026-12-17T07:40:00Z', base: { bytes: 500 * 1024 ** 2, tablas: 150 }, dias: [], picos: [], minutosOcupados: 0, minutosMedidos: 1440,
  consultas: [], problemas: [], corrida: null, filas: {}, ...extra });
const corrida = (cron, inicio, min, pasos = [{ paso: 'syncAll', ms: min * 60_000 }]) => ({ cron, inicio, fin: new Date(Date.parse(inicio) + min * 60_000).toISOString(), ms: min * 60_000, pasos });

test('verde cuando no hay nada raro', () => {
  assert.deepEqual(evaluarBase(inf(), [], [], CAMP, AHORA), { semaforo: 'verde', alertas: [] });
});

test('tamaño: amarillo desde la mitad del límite, rojo desde el 80 %; y el ritmo de crecimiento', () => {
  assert.equal(evaluarBase(inf({ base: { bytes: LIMITE_BYTES * 0.6, tablas: 1 } }), [], [], CAMP, AHORA).semaforo, 'amarillo');
  assert.equal(evaluarBase(inf({ base: { bytes: LIMITE_BYTES * 0.85, tablas: 1 } }), [], [], CAMP, AHORA).semaforo, 'rojo');
  // De 1 GB a 3 GB en 10 días: 200 MB por día, quedan ~35 días → rojo.
  const h = [{ dia: '2026-12-07', bytes: 1024 ** 3, filas: {}, filasLeidas: null, minutosOcupados: 0 }];
  const r = evaluarBase(inf({ base: { bytes: 3 * 1024 ** 3, tablas: 1 } }), h, [], CAMP, AHORA);
  const a = r.alertas.find((x) => x.clave === 'tamano_ritmo');
  assert.ok(a, JSON.stringify(r.alertas));
  assert.equal(a.nivel, 'rojo');
});

test('tabla que crece más de 25 % en una semana', () => {
  const h = [{ dia: '2026-12-10', bytes: null, filas: { activities: 100_000, chica: 100 }, filasLeidas: null, minutosOcupados: 0 }];
  const r = evaluarBase(inf({ filas: { activities: 140_000, chica: 1000 } }), h, [], CAMP, AHORA);
  assert.deepEqual(r.alertas.map((x) => x.clave), ['crece:activities']);
});

test('consultas: sin índice, que leen de más y las livianas no avisan', () => {
  const c = (extra) => ({ consulta: 'SELECT * FROM records WHERE x = ?', veces: 10, ms: 1000, msProm: 100, filasLeidas: 10, filasEscritas: 0, filasDevueltas: 10, ...extra });
  assert.equal(evaluarBase(inf({ consultas: [c({})] }), [], [], CAMP, AHORA).alertas.length, 0);
  const sinIndice = evaluarBase(inf({ consultas: [c({ filasLeidas: 2_000_000, recorre: ['records'] })] }), [], [], CAMP, AHORA).alertas[0];
  assert.match(sinIndice.titulo, /sin índice/);
  assert.match(sinIndice.arreglo, /índice en records/);
  const deMas = evaluarBase(inf({ consultas: [c({ filasLeidas: 10_000_000, filasDevueltas: 100 })] }), [], [], CAMP, AHORA).alertas[0];
  assert.match(deMas.titulo, /lee de más/);
  assert.equal(evaluarBase(inf({ consultas: [c({ ms: 20 * 60_000 })] }), [], [], CAMP, AHORA).semaforo, 'rojo');
});

test('el plan: solo una sentencia de datos, y qué tablas grandes recorre', () => {
  assert.deepEqual(consultaParaPlan('SELECT * FROM t WHERE a = ? AND b = ?'), { sql: 'EXPLAIN QUERY PLAN SELECT * FROM t WHERE a = ? AND b = ?', params: 2 });
  assert.equal(consultaParaPlan('PRAGMA table_info(t)'), null);
  assert.equal(consultaParaPlan('SELECT 1; DROP TABLE t'), null);
  assert.ok(consultaParaPlan('UPDATE t SET a = ?;'));
  const filas = { records: 50_000, users: 30 };
  assert.deepEqual(tablasRecorridas(['SCAN records', 'SEARCH users USING INDEX x (id=?)', 'SCAN users'], filas), ['records']);
  assert.deepEqual(tablasRecorridas(['SEARCH records USING INDEX records_tipo (type=?)'], filas), []);
  assert.deepEqual(tablasRecorridas(['SCAN records USING COVERING INDEX records_tipo'], filas), ['records']);
});

test('tareas programadas: largas y que se pisan (las campañas solo entre ellas)', () => {
  const cs = [
    corrida('*/10 * * * *', '2026-12-17T07:00:00Z', 12),          // larga y pisa la de las :10
    corrida('*/10 * * * *', '2026-12-17T07:10:00Z', 1),
    corrida(CAMP, '2026-12-17T07:02:00Z', 4),                     // campañas: se pisa con las demás por diseño
    corrida('5-59/10 * * * *', '2026-12-17T07:25:00Z', 1),
  ];
  const p = pisadas(cs, CAMP);
  assert.equal(p.length, 1);   // la de las :00 (12 min) con la de las :10, la misma tarea; la de campañas no cuenta
  assert.ok(p.some((x) => x.mismo));
  const r = evaluarBase(inf(), [], cs, CAMP, AHORA);
  assert.equal(r.semaforo, 'rojo');
  assert.ok(r.alertas.some((a) => a.clave === 'corridas_largas'));
  assert.ok(r.alertas.some((a) => a.clave === 'corridas_pisadas'));
});

test('informe viejo o que no se pudo medir: amarillo', () => {
  assert.ok(evaluarBase(inf({ at: '2026-12-15T07:40:00Z' }), [], [], CAMP, AHORA).alertas.some((a) => a.clave === 'informe_viejo'));
  assert.ok(evaluarBase(null, [], [], CAMP, AHORA).alertas.some((a) => a.clave === 'sin_informe'));
  assert.equal(evaluarBase(inf({ problemas: ['GraphQL: sin permiso'] }), [], [], CAMP, AHORA).semaforo, 'amarillo');
});

test('«base ocupada»: amarillo desde 20 en 24 h, rojo desde 200, con origen, dónde y quién', () => {
  const oc = (total24) => ({ medido: true, total24, porDia: [], minutos: [{ minuto: '2026-12-17T19:45', n: 120 }],
    donde: [{ origen: 'conector', donde: 'cronograma_accion', usuario: 3, nombre: 'Ro', n: 150 }, { origen: 'pantalla', donde: 'GET /api/produccion', usuario: 4, n: 30 }] });
  assert.equal(evaluarBase(inf({ sobrecargas: oc(10) }), [], [], CAMP, AHORA).semaforo, 'verde');
  const a = evaluarBase(inf({ sobrecargas: oc(180) }), [], [], CAMP, AHORA).alertas[0];
  assert.equal(a.clave, 'base_ocupada');
  assert.equal(a.nivel, 'amarillo');
  assert.match(a.detalle, /150 desde el conector de Claude/);
  assert.match(a.detalle, /cronograma_accion \(Ro\)/);
  assert.equal(evaluarBase(inf({ sobrecargas: oc(250) }), [], [], CAMP, AHORA).semaforo, 'rojo');
  // Sin medir (sin permiso): no se inventa nada.
  assert.equal(evaluarBase(inf({ sobrecargas: { ...oc(500), medido: false } }), [], [], CAMP, AHORA).semaforo, 'verde');
});

test('Worker: cortados por CPU o memoria, excepciones y CPU alta', () => {
  const w = (porEstado, cpuP99 = 100_000) => ({ medido: true, porEstado, cpuP50: 5000, cpuP99 });
  assert.equal(evaluarBase(inf({ worker: w([{ estado: 'success', pedidos: 10000, errores: 0, subpedidos: 0 }]) }), [], [], CAMP, AHORA).semaforo, 'verde');
  const cortado = evaluarBase(inf({ worker: w([{ estado: 'success', pedidos: 10000, errores: 0 }, { estado: 'exceededResources', pedidos: 3, errores: 3 }]) }), [], [], CAMP, AHORA);
  assert.ok(cortado.alertas.some((a) => a.clave === 'worker_cortado'));
  const exc = evaluarBase(inf({ worker: w([{ estado: 'success', pedidos: 1000 }, { estado: 'scriptThrewException', pedidos: 30 }]) }), [], [], CAMP, AHORA);
  assert.equal(exc.alertas.find((a) => a.clave === 'worker_excepciones').nivel, 'rojo');
  assert.ok(evaluarBase(inf({ worker: w([], 2_000_000) }), [], [], CAMP, AHORA).alertas.some((a) => a.clave === 'worker_cpu'));
});

test('tareas programadas que dejaron de correr: rojo a los 25 minutos', () => {
  assert.equal(evaluarBase(inf(), [], [], CAMP, AHORA, '2026-12-17T07:55:00Z').semaforo, 'verde');
  assert.ok(evaluarBase(inf(), [], [], CAMP, AHORA, '2026-12-17T07:20:00Z').alertas.some((a) => a.clave === 'tareas_paradas'));
  assert.equal(evaluarBase(inf(), [], [], CAMP, AHORA, null).semaforo, 'rojo');
});

test('integraciones: crítica que falla es rojo, otra amarillo, aviso y clave por vencer', () => {
  const i = (extra) => ({ clave: 'x', nombre: 'X', critica: false, configurada: true, ok: true, detalle: 'Anda.', ...extra });
  assert.equal(evaluarBase(inf({ integraciones: [i({}), i({ configurada: false, ok: false })] }), [], [], CAMP, AHORA).semaforo, 'verde');
  assert.equal(evaluarBase(inf({ integraciones: [i({ critica: true, ok: false, detalle: 'Rechazó la clave' })] }), [], [], CAMP, AHORA).semaforo, 'rojo');
  assert.equal(evaluarBase(inf({ integraciones: [i({ ok: false })] }), [], [], CAMP, AHORA).semaforo, 'amarillo');
  assert.equal(evaluarBase(inf({ integraciones: [i({ aviso: 'Usó 90 %' })] }), [], [], CAMP, AHORA).alertas[0].nivel, 'amarillo');
  const vence = evaluarBase(inf({ integraciones: [i({ vence: '2026-12-19T00:00:00Z' })] }), [], [], CAMP, AHORA).alertas[0];
  assert.equal(vence.clave, 'vence:x');
  assert.equal(vence.nivel, 'rojo');
});

test('desde afuera: Hub caído, publicación fallida, respaldo viejo y certificado', () => {
  const ex = (extra) => ({ health: { status: 200, ms: 100 }, certVence: '2027-03-01T00:00:00Z', cfTokenVence: null, workflows: [
    { nombre: 'Probar y publicar', at: '2026-12-17T06:00:00Z', conclusion: 'success', ultimoBien: '2026-12-17T06:00:00Z' },
    { nombre: 'Respaldo de la base', at: '2026-12-17T07:43:00Z', conclusion: 'success', ultimoBien: '2026-12-17T07:43:00Z' }], ...extra });
  assert.equal(evaluarBase(inf({ externo: ex({}) }), [], [], CAMP, AHORA).semaforo, 'verde');
  assert.ok(evaluarBase(inf({ externo: ex({ health: { status: 'fetch failed', ms: 10000 } }) }), [], [], CAMP, AHORA).alertas.some((a) => a.clave === 'externo_health'));
  const wf = ex({}).workflows;
  wf[0] = { ...wf[0], conclusion: 'failure' };
  wf[1] = { ...wf[1], ultimoBien: '2026-12-15T12:00:00Z' };
  const r = evaluarBase(inf({ externo: ex({ workflows: wf }) }), [], [], CAMP, AHORA);
  assert.ok(r.alertas.some((a) => a.clave === 'wf_publicar' && a.nivel === 'rojo'));
  assert.ok(r.alertas.some((a) => a.clave === 'wf_respaldo' && a.nivel === 'amarillo'));
  assert.ok(evaluarBase(inf({ externo: ex({ certVence: '2026-12-20T00:00:00Z' }) }), [], [], CAMP, AHORA).alertas.some((a) => a.clave === 'cert'));
});

test('riesgo: 0 sin avisos, sube con cada uno, el Hub caído lo dispara y los motivos van ordenados', () => {
  assert.deepEqual(riesgo([]), { porcentaje: 0, motivos: [] });
  const am = (clave) => ({ nivel: 'amarillo', clave, titulo: clave, detalle: '' });
  const ro = (clave) => ({ nivel: 'rojo', clave, titulo: clave, detalle: '' });
  assert.equal(riesgo([am('crece:x')]).porcentaje, 4);
  assert.equal(riesgo([am('crece:x'), am('consulta:y')]).porcentaje, 8);   // 1 − 0,96²
  assert.ok(riesgo([ro('externo_health')]).porcentaje >= 90);
  const r = riesgo([am('crece:x'), ro('tareas_paradas'), ro('integracion:darwin')]);
  assert.deepEqual(r.motivos.map((m) => m.titulo), ['tareas_paradas', 'integracion:darwin', 'crece:x']);
  assert.ok(r.porcentaje < 100);
});

test('frentes y las otras partes (humo, errores, chequeos)', () => {
  assert.equal(frenteDe('consulta:SELECT'), 'base');
  assert.equal(frenteDe('worker_cpu'), 'worker');
  assert.equal(frenteDe('wf_publicar'), 'publicaciones');
  assert.equal(frenteDe('cert'), 'acceso');
  assert.equal(frenteDe('vence:finnegans'), 'integraciones');
  assert.equal(frenteDe('tareas_paradas'), 'tareas');
  assert.equal(frenteDe('chequeos'), 'datos');
  const nada = { humo: { ok: true, at: '2026-12-17T07:30:00Z', fallas: [] }, errores: { abiertos: 2, ultimas_24h: 1, reaparecidos: 0 }, chequeos: [{ clave: 'a', titulo: 'A', cantidad: 0 }] };
  assert.deepEqual(alertasOtras(nada, AHORA), []);
  const algo = alertasOtras({ humo: { ok: false, at: '2026-12-17T07:30:00Z', fallas: [{ pagina: '/produccion', problema: 'no cargó' }] },
    errores: { abiertos: 30, ultimas_24h: 25, reaparecidos: 2 }, chequeos: [{ clave: 'a', titulo: 'A', cantidad: 3 }] }, AHORA);
  assert.deepEqual(algo.map((a) => [a.clave, a.nivel]), [['humo', 'rojo'], ['errores_reaparecidos', 'amarillo'], ['errores_24h', 'rojo'], ['chequeos', 'amarillo']]);
});

test('un mantenimiento postergado no cuenta como superposición y se avisa si no logra arrancar', () => {
  const turnos = Array.from({ length: 12 }, (_, i) => ({
    ...corrida('4-59/10 * * * *', new Date(AHORA - (12 - i) * 600000).toISOString(), 1), postergada: 1,
  }));
  const alerta = () => evaluarBase(inf(), [], turnos, CAMP, AHORA).alertas.some(a => a.clave === 'corridas_postergadas');
  assert.deepEqual(pisadas([...turnos, corrida('*/10 * * * *', turnos[0].inicio, 2)], CAMP), []);
  assert.ok(alerta());
  turnos.push({ ...corrida('4-59/10 * * * *', new Date(AHORA).toISOString(), 1), postergada: 0 });
  assert.ok(!alerta());
});

// Guardia del 24/12/2026: dos avisos que salían todas las mañanas sin que pasara nada.
test('respaldo: leído a la mañana siguiente no avisa si al hacer el informe estaba al día; si faltó uno, sí', () => {
  const con = (ultimoBien) => inf({ at: '2026-12-16T15:11:00Z', externo: { health: { status: 200, ms: 100 }, certVence: null, cfTokenVence: null,
    workflows: [{ nombre: 'Respaldo de la base', at: ultimoBien, conclusion: 'success', ultimoBien }] } });
  const aviso = (x) => evaluarBase(con(x), [], [], CAMP, Date.parse('2026-12-17T11:17:00Z')).alertas.find((a) => a.clave === 'wf_respaldo');
  assert.equal(aviso('2026-12-15T15:20:00Z'), undefined);
  assert.equal(aviso('2026-12-14T15:20:00Z')?.nivel, 'amarillo');
  assert.equal(aviso('2026-12-13T14:00:00Z')?.nivel, 'rojo');
  assert.equal(aviso(null)?.nivel, 'rojo');
});

test('Finnegans: sin facturas nuevas no avisa durante el día; con la cola trabada o sin la lectura de la noche, sí', () => {
  assert.equal(avisoFinnegans(9, 0), null, 'nadie facturó desde la lectura de la noche');
  assert.equal(avisoFinnegans(0.2, 20), null, 'se está leyendo: una factura vieja en la cola sola no es una traba');
  assert.match(avisoFinnegans(9, 8), /sin leer/);
  assert.match(avisoFinnegans(31, 0), /noche/);
});
