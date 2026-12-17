// Conector, historial y cola reales sobre el worker local. Nunca se ejecuta contra una cuenta existente de Mili.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const base = process.env.CRM_URL ?? 'http://localhost:8787';
const local = ['localhost', '127.0.0.1'].includes(new URL(base).hostname);
const email = 'emilia.formosa@formaspublicitarias.com';
const name = 'Prueba local de festejos del conector';
const ruta = '/festejos/cierres';
const run = Date.now().toString(36);

async function api(method, path, body, headers = {}, esperado) {
  const res = await fetch(base + '/api' + path, {
    method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (esperado) assert.equal(res.status, esperado, path);
  else assert.ok(res.ok, path + ' ' + data.error);
  return data;
}

test('Solo los cierres propios por conector se guardan en orden y dos pestañas no pueden consumirlos a la vez', { skip: !local }, async t => {
  const meta = await api('GET', '/meta');
  const previa = meta.users.find(u => u.email === email);
  if (previa && previa.name !== name) return t.skip('La cuenta local no es de prueba');
  const user = previa ?? await api('POST', '/users', { email, name, profile: 'comercial' });
  const sesion = { 'x-dev-user': email };
  const cantidad = async () => (await api('GET', ruta, undefined, sesion)).pendientes;
  const siguiente = async () => (await api('POST', ruta + '/siguiente', {}, sesion)).cierre;
  const terminar = (cierre, visto) => api('POST', ruta + '/terminar', { reserva: cierre.reserva, visto }, sesion);
  const nombreToken = 'MCP festejos ' + run;
  const { token } = await api('POST', '/tokens', { name: nombreToken, source: 'mcp', user_id: user.id });
  const deals = [];
  t.after(async () => {
    const tok = (await api('GET', '/tokens')).find(x => x.name === nombreToken);
    if (tok) await api('DELETE', '/tokens/' + tok.id);
    for (const id of deals) await api('DELETE', '/records/deal/' + id);
  });
  const { id: pipeline } = await api('POST', '/pipelines', { label: 'Festejos ' + run });
  const etapas = (await api('GET', '/meta')).pipelines.find(p => p.id === pipeline).stages;
  const dealstage = etapas.find(s => s.is_won).id;
  async function crear(dealname) {
    const { id } = await api('POST', '/records/deal', { props: { dealname, pipeline, owner_id: user.id } }, sesion);
    deals.push(id);
    return id;
  }
  async function conector(id, properties, error = false) {
    const res = await fetch(base + '/mcp/' + token, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_record', arguments: { id, properties } } }) });
    const { result } = await res.json();
    assert.equal(!!result.isError, error, result.content[0]?.text);
  }
  await api('GET', ruta, undefined, {}, 403);
  await api('GET', ruta, undefined, { 'x-ver-como': String(user.id) }, 403);
  await api('POST', ruta + '/siguiente', {}, { authorization: 'Bearer ' + token }, 403);
  const a = await crear('Primero'), b = await crear('Segundo'), directo = await crear('En pantalla');
  await conector(a, { dealstage: 'inexistente' }, true);
  await conector(b, { amount: 200 });
  await api('PATCH', '/records/deal/' + directo, { props: { dealstage } }, sesion);
  assert.equal(await cantidad(), 0);
  await conector(a, { dealstage, amount: 14650000 });
  await conector(a, { dealstage, amount: 300 });
  await conector(b, { dealstage, amount: 60000, deal_currency_code: 'USD' });
  assert.equal(await cantidad(), 2);
  const intentos = await Promise.all([siguiente(), siguiente()]);
  assert.equal(intentos.filter(Boolean).length, 1);
  const primero = intentos.find(Boolean);
  assert.deepEqual([primero.nombre, primero.monto, primero.moneda], ['Primero', 14650000, 'ARS']);
  assert.equal(await cantidad(), 0);
  await terminar(primero, false);
  assert.equal(await cantidad(), 2);
  const retomado = await siguiente();
  assert.notEqual(retomado.reserva, primero.reserva);
  await terminar(primero, true);
  assert.equal(await siguiente(), null);
  await terminar(retomado, true);
  await terminar(retomado, true);
  assert.equal(await cantidad(), 1);
  const segundo = await siguiente();
  assert.deepEqual([segundo.nombre, segundo.monto, segundo.moneda], ['Segundo', 60000, 'USD']);
  await terminar(segundo, true);
  assert.equal(await cantidad(), 0);
  assert.equal(await siguiente(), null);
});
