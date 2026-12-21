// Vigía del Hub (scripts/vigia.mjs, docs/SALUD.md): qué cuenta como problema y que avise contra un Hub caído.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { problemas, RAFAGA } from '../scripts/vigia.mjs';

const bien = { ok: true, intentos: [{ estado: 200, ms: 80 }] };

test('todo bien: sin problemas', () => {
  assert.deepEqual(problemas({ health: bien, ocupada: 0 }), []);
  assert.deepEqual(problemas({ health: bien, ocupada: null }), []);
});

test('Hub caído: avisa con los intentos', () => {
  const p = problemas({ health: { ok: false, intentos: [{ estado: 502 }, { estado: 'sin respuesta' }, { estado: 503 }] }, ocupada: 0 });
  assert.equal(p.length, 1);
  assert.match(p[0], /no contesta: 502, sin respuesta, 503/);
});

test('ráfaga de base ocupada: avisa desde el umbral', () => {
  assert.equal(problemas({ health: bien, ocupada: RAFAGA - 1 }).length, 0);
  assert.match(problemas({ health: bien, ocupada: RAFAGA })[0], /ocupada en ráfaga/);
});

test('contra un Hub que contesta 500, termina en rojo; contra uno sano, en verde', async () => {
  let estado = 500;
  const srv = createServer((req, res) => { res.statusCode = estado; res.end('x'); });
  await new Promise((r) => srv.listen(0, r));
  const env = { ...process.env, CRM_URL: `http://127.0.0.1:${srv.address().port}`, VIGIA_ESPERA_MS: '10',
    CLOUDFLARE_API_TOKEN: '', GH_TOKEN: '', GITHUB_STEP_SUMMARY: '' };
  const correr = () => new Promise((res) => {
    import('node:child_process').then(({ execFile }) => execFile('node', ['scripts/vigia.mjs'], { env }, (err, out) => res({ code: err?.code ?? 0, out })));
  });
  const caido = await correr();
  assert.equal(caido.code, 1);
  assert.match(caido.out, /NO contesta/);
  estado = 200;
  const sano = await correr();
  assert.equal(sano.code, 0);
  assert.match(sano.out, /Hub: contesta/);
  srv.close();
});
