import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contarSobrecarga, motivoD1 } from '../src/worker/sobrecargaCuenta.ts';

test('Salud distingue cola, límite de CPU, reinicios, esperas y problemas de red', () => {
  for (const [mensaje, grupo] of [
    ['D1 DB is overloaded', 'Cola saturada'], ['too many requests queued', 'Cola saturada'],
    ['exceeded its CPU time limit and was reset', 'Límite de CPU'],
    ['storage caused object to be reset', 'Reinicio'], ['network connection lost', 'Conexión'],
    ['storage operation exceeded timeout', 'Tiempo de espera'],
    ['D1_ERROR: Currently processing a long-running export.', 'Respaldo de la base'],
    ['D1_ERROR: ReadableStream received over RPC disconnected prematurely.', 'Conexión'],
  ]) assert.equal(motivoD1(new Error(mensaje)), grupo);
  let evento;
  const env = { SOBRECARGAS: { writeDataPoint: e => { evento = e; } } };
  contarSobrecarga(env, 'pantalla', 'GET /api/records/deal/27?dato=privado', 42, new Error('D1 DB is overloaded: detalle privado'));
  assert.deepEqual(evento.blobs, ['pantalla', 'GET /api/records/deal/:id', '42', 'Cola saturada']);
  assert.doesNotThrow(() => contarSobrecarga({}, 'tarea', 'correo', null, new Error()));
});
