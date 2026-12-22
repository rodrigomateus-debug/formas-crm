// El negocio o pedido de un encargo al recorrido (recorridos.ts, cronograma.ts): se elige y se desata desde el encargo,
// el encargo lo devuelve con nombre y tipo (`registro`), y la ficha del negocio o pedido lista sus encargos de cualquier
// fecha (`record_id`), con los permisos de siempre: Ventas ve solo los suyos y nadie ve los de un registro que no ve.
// Lo mismo por el conector (recorridos_encargos con record_id).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const N = (parseInt(RUN.slice(-5), 36) % 8000) + 1000;
const HOY = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const dia = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const habil = (d) => { let x = dia(d, 1); while ([0, 6].includes(new Date(`${x}T12:00:00Z`).getUTCDay())) x = dia(x, 1); return x; };
const MANANA = habil(HOY);
async function api(method, path, body, user) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { 'x-dev-user': user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await res.text();
  return { status: res.status, data: t && (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(t) : t };
}

test('encargos: atar a un negocio o pedido, verlo y listarlos desde la ficha', async () => {
  const vera = (await api('POST', '/users', { email: `vera.en.${RUN}@formas.ar`, name: `Vera En ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const neg = (await api('POST', '/records/deal', { props: { dealname: `Negocio Encargo ${RUN}` } })).data;
  const ped = (await api('POST', '/records/order', { props: { hs_order_name: `Pedido Encargo ${RUN}` } })).data;
  const deVera = (await api('POST', '/records/deal', { props: { dealname: `Negocio de Vera ${RUN}` } }, vera.email)).data;
  assert.ok(neg.id && ped.id && deVera.id);
  const destino = (n) => ({ nombre: `Lugar ${n} ${RUN}`, direccion: `Uriburu ${N + n}, CABA` });

  // Se ata al crear y vuelve con nombre y tipo.
  let r = await api('POST', '/recorridos/encargos', { fecha: MANANA, destino: destino(1), llevar: [{ que: 'Muestras' }], record_id: neg.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const e1 = r.data;
  r = await api('GET', `/recorridos/encargos/${e1.id}`);
  assert.deepEqual(r.data.registro, { id: neg.id, tipo: 'deal', nombre: `Negocio Encargo ${RUN}` });

  // Uno sin atar no trae registro; se ata a un pedido después y se desata con null.
  const e2 = (await api('POST', '/recorridos/encargos', { fecha: MANANA, destino: destino(2), retirar: [{ que: 'Sobre' }] })).data;
  assert.equal((await api('GET', `/recorridos/encargos/${e2.id}`)).data.registro, null);
  r = await api('PATCH', `/recorridos/encargos/${e2.id}`, { record_id: ped.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await api('GET', `/recorridos/encargos/${e2.id}`)).data.registro?.tipo, 'order');
  // Un registro que no existe (o que no se ve) no se puede atar.
  assert.equal((await api('PATCH', `/recorridos/encargos/${e2.id}`, { record_id: 999999999 })).status, 400);

  // La ficha: los del registro, de cualquier fecha.
  r = await api('GET', `/recorridos/encargos?record_id=${neg.id}`);
  assert.deepEqual(r.data.encargos.map((e) => e.id), [e1.id]);
  r = await api('GET', `/recorridos/encargos?record_id=${ped.id}`);
  assert.deepEqual(r.data.encargos.map((e) => e.id), [e2.id]);
  assert.equal((await api('PATCH', `/recorridos/encargos/${e2.id}`, { record_id: null })).status, 200);
  assert.equal((await api('GET', `/recorridos/encargos/${e2.id}`)).data.registro, null);
  assert.deepEqual((await api('GET', `/recorridos/encargos?record_id=${ped.id}`)).data.encargos, []);

  // En la semana del cronograma también viene el registro.
  const sem = (await api('GET', `/cronograma?desde=${MANANA}&hasta=${MANANA}`)).data;
  const enSemana = JSON.stringify(sem).includes(`Negocio Encargo ${RUN}`);
  assert.ok(enSemana, 'el cronograma trae el nombre del negocio del encargo');

  // Ventas: un negocio que no ve, no; en uno suyo, solo sus encargos.
  if ((await api('GET', `/records/deal/${neg.id}`, undefined, vera.email)).status !== 200) {
    assert.equal((await api('GET', `/recorridos/encargos?record_id=${neg.id}`, undefined, vera.email)).status, 403);
    assert.equal((await api('POST', '/recorridos/encargos', { fecha: MANANA, destino: destino(3), llevar: [{ que: 'x' }], record_id: neg.id }, vera.email)).status, 400);
  }
  const suyo = (await api('POST', '/recorridos/encargos', { fecha: MANANA, destino: destino(4), llevar: [{ que: 'Catálogo' }], record_id: deVera.id }, vera.email)).data;
  const deOtro = (await api('POST', '/recorridos/encargos', { fecha: MANANA, destino: destino(5), llevar: [{ que: 'Caja' }], record_id: deVera.id })).data;
  assert.deepEqual((await api('GET', `/recorridos/encargos?record_id=${deVera.id}`, undefined, vera.email)).data.encargos.map((e) => e.id), [suyo.id]);
  assert.deepEqual((await api('GET', `/recorridos/encargos?record_id=${deVera.id}`)).data.encargos.map((e) => e.id).sort(), [suyo.id, deOtro.id].sort());

  // Conector: el mismo filtro y la misma respuesta.
  const yo = (await api('GET', '/me')).data;
  const tok = (await api('POST', '/tokens', { name: `MCP enc ${RUN}`, source: 'mcp', user_id: yo.id })).data.token;
  const res = await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'recorridos_encargos', arguments: { record_id: neg.id } } }) })).json();
  const txt = res.result.content[0].text;
  assert.ok(txt.includes(`Negocio Encargo ${RUN}`) && txt.includes(String(e1.id)), txt.slice(0, 300));

  for (const e of [e1, e2, suyo, deOtro]) await api('PATCH', `/recorridos/encargos/${e.id}`, { estado: 'cancelado' });
});
