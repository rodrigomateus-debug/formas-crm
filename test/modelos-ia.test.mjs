// Los modelos de IA que se dan de baja (src/worker/modelosIa.ts), sin servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bajasAnunciadas, evaluarBoceteador, fallaBoceteador, textoBajas } from '../src/worker/modelosIa.ts';

// El formato de las dos páginas al 29/12/2026.
const OPENAI = `| Shutdown date | Affected model | Status | Listed replacement | Notice date |
| --- | --- | --- | --- | --- |
| **Feb 10, 2027** | <a id="x"></a>\`gpt-image-2\`, \`gpt-image-2-2026-04-21\` | Deprecated | \`gpt-image-2.6-sunburst\` or \`gpt-image-2.6-flare\` | Nov 10, 2026 |
| **Dec 11, 2026** | \`gpt-5-mini\`, \`gpt-5-mini-2025-08-07\` | \`gpt-6.1-terra\` | Jun 11, 2026 |`;
const CLAUDE = `| claude-opus-5-5 | Active | N/A | Not sooner than September 22, 2027 |
| January 22, 2027 | \`claude-opus-4-5-20251101\` | \`claude-opus-5-6\` or \`claude-opus-5-5\` |`;

test('bajas anunciadas: el modelo que se va, no el que lo reemplaza ni uno parecido', () => {
  assert.deepEqual(bajasAnunciadas(OPENAI, ['gpt-5-mini', 'gpt-6.1-terra', 'gpt-image-2.6-sunburst', 'gpt-5']), [{ modelo: 'gpt-5-mini', fecha: '2026-12-11' }]);
  assert.deepEqual(bajasAnunciadas(OPENAI, ['gpt-image-2']), [{ modelo: 'gpt-image-2', fecha: '2027-02-10' }]);
  assert.deepEqual(bajasAnunciadas(CLAUDE, ['claude-opus-5-5']), []);
  assert.equal(textoBajas(bajasAnunciadas(CLAUDE, ['claude-opus-4-5-20251101'])), '«claude-opus-4-5-20251101» se da de baja el 22/01/2027');
  assert.deepEqual(bajasAnunciadas('<html>otra cosa</html>', ['gpt-5']), []);
});

test('el Boceteador: en orden, baja anunciada, cambio de modelo y OpenAI que no contesta', () => {
  const e = { leida: true, en_uso: 'gpt-image-2.6-sunburst', caidos: [], modelos: ['gpt-image-2.6-sunburst'] };
  assert.equal(evaluarBoceteador(e, [], null).aviso, undefined);
  assert.equal(evaluarBoceteador(e, [], e.en_uso).aviso, undefined);
  assert.match(evaluarBoceteador(e, [], 'gpt-image-2.5-sunburst').aviso, /de «gpt-image-2.5-sunburst» a «gpt-image-2.6-sunburst»/);
  assert.match(evaluarBoceteador(e, [{ modelo: 'gpt-image-2.6-sunburst', fecha: '2027-09-01' }], null).aviso, /01\/09\/2027/);
  assert.equal(evaluarBoceteador({ ...e, leida: false }, [], null).ok, false);
});

test('el aviso del Boceteador: solo tipos conocidos y nombres de modelo, sin texto libre', () => {
  assert.equal(fallaBoceteador({ tipo: 'modelo', modelo: 'gpt-6.3-astra+gpt-image-2.5-sunburst', estado: 404 }),
    'IA del Boceteador: un modelo se dio de baja o no está disponible (gpt-6.3-astra+gpt-image-2.5-sunburst), error 404');
  assert.equal(fallaBoceteador({ tipo: 'saldo', modelo: '<b>hola</b>', estado: 'x' }), 'IA del Boceteador: OpenAI sin saldo');
  for (const b of [null, {}, { tipo: 'constructor' }, { tipo: 'cualquiera' }]) assert.equal(fallaBoceteador(b), null);
});
