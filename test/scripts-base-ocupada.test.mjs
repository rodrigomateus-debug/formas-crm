// Los scripts de GitHub Actions esperan cuando el CRM contesta 429 (base ocupada) en vez de cortar la corrida (guardia del
// 23/12/2026: «Totales de pedidos» falló así). No necesita el servidor del Hub: usa uno propio que contesta 429.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { ESPERAS_S, fetchCrm } from '../scripts/crm-reintentos.mjs';

const RAIZ = new URL('../', import.meta.url).pathname;

async function conServidor(estados, fn) {
  const cuerpos = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; }).on('end', () => {
      cuerpos.push(b);
      const [estado, cabeceras = {}] = estados[Math.min(cuerpos.length - 1, estados.length - 1)];
      res.writeHead(estado, { 'content-type': 'application/json', ...cabeceras }).end('{"ok":true}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}/hooks/x`, cuerpos); } finally { srv.close(); srv.closeAllConnections(); }
}
const espia = () => { const s = []; return { s, dormir: async (ms) => { s.push(ms / 1000); } }; };

test('con la base ocupada espera lo que pide el CRM y vuelve a mandar lo mismo', async () => {
  await conServidor([[429, { 'retry-after': '60' }], [429], [200]], async (url, cuerpos) => {
    const e = espia();
    const res = await fetchCrm(url, { method: 'POST', body: '{"a":1}' }, e);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.deepEqual(cuerpos, ['{"a":1}', '{"a":1}', '{"a":1}']);
    assert.deepEqual(e.s, [60, ESPERAS_S[1]]);
  });
});

test('si sigue ocupada, corta después de las esperas y devuelve el 429', async () => {
  await conServidor([[429]], async (url, cuerpos) => {
    const e = espia();
    assert.equal((await fetchCrm(url, { method: 'POST', body: '{}' }, e)).status, 429);
    assert.equal(cuerpos.length, ESPERAS_S.length + 1);
  });
});

test('los demás errores no se repiten acá', async () => {
  for (const estado of [400, 403, 500]) {
    await conServidor([[estado]], async (url, cuerpos) => {
      const e = espia();
      assert.equal((await fetchCrm(url, {}, e)).status, estado);
      assert.equal(cuerpos.length, 1);
    });
  }
});

test('los scripts que mandan datos al CRM usan fetchCrm', () => {
  for (const f of ['pedidos-totales', 'pedidos-productos', 'stp-imagenes', 'stp-costos-logo', 'clientes']) {
    const src = readFileSync(`${RAIZ}scripts/${f}.mjs`, 'utf8');
    assert.match(src, /import \{ fetchCrm \} from '\.\/crm-reintentos\.mjs'/, f);
    assert.doesNotMatch(src, /[^\w]fetch\(`\$\{base\}(?:\$\{path\}|\/hooks\/(?!ordenes-compra\/estado))/, `${f} llama al CRM con fetch`);
  }
});

// Guardia del 30/12/2026: el informe de solidez del 29/12 se cortó porque llegó mientras se sacaba el respaldo.
test('el informe de solidez espera si la base está ocupada, y las del respaldo no cuentan como carga', () => {
  const src = readFileSync(`${RAIZ}scripts/base.mjs`, 'utf8');
  assert.match(src, /await fetchCrm\(`\$\{crm\}\/api\/salud\/base`/);
  assert.match(src, /ocTotal = await ae\([^\n]*\$\{SIN_RESPALDO\}/);
  assert.match(readFileSync(`${RAIZ}scripts/vigia.mjs`, 'utf8'), /formas_hub_sobrecargas WHERE [^"]*blob4 != 'Respaldo de la base'/);
});
