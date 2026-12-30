// Salud del Hub (guardia del 22/12/2026): D1 corta a veces la conexión mientras manda la respuesta («ReadableStream received
// over RPC disconnected prematurely»). Una lectura tiene que contestar 429 con `reintentar` (la pantalla la vuelve a pedir
// sola) en vez de un 500; un cambio no se repite solo, porque no se sabe si llegó a guardarse.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CORTE = 'D1_ERROR: ReadableStream received over RPC disconnected prematurely.';
const probar = (mensaje, method = 'GET') => fetch(`${CRM}/api/salud/probar-error?n=${encodeURIComponent(mensaje)}`, { method });

test('una lectura cortada por D1 contesta 429 para que se reintente sola, y no queda anotada como error', async () => {
  const anotados = async () => (await (await fetch(`${CRM}/api/salud/errores?estado=todos&limite=300`)).json()).errores
    .filter((e) => e.mensaje.includes('disconnected prematurely')).reduce((n, e) => n + e.veces, 0);
  const antes = await anotados();
  const r = await probar(CORTE);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).reintentar, true);
  assert.ok(Number(r.headers.get('retry-after')) > 0);
  await new Promise((s) => setTimeout(s, 700));
  assert.equal(await anotados(), antes);
});

test('otro error sigue siendo un 500', async () => {
  assert.equal((await probar('ReadableStream de otra cosa')).status, 500);
});

test('un cambio cortado no se repite solo: sigue siendo un error', async () => {
  const r = await probar(CORTE, 'POST');
  assert.equal(r.status, 500);
  assert.equal((await r.json()).reintentar, undefined);
  assert.equal((await probar('D1 DB is overloaded', 'POST')).status, 429, 'con la base ocupada, como siempre');
});

// Guardia del 30/12/2026: mientras se saca el respaldo diario, D1 rechaza todo sin correrlo. El informe de solidez del 29/12 se
// cortó ahí con un 500, y a quien estuviera usando el Hub en ese rato le pasaba lo mismo.
test('mientras se saca el respaldo, una lectura y un cambio contestan 429 para que se reintenten solos', async () => {
  for (const metodo of ['GET', 'POST']) {
    const r = await probar('D1_ERROR: Currently processing a long-running export.', metodo);
    assert.equal(r.status, 429, metodo);
    assert.equal((await r.json()).reintentar, true, metodo);
  }
});
