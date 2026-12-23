// Prioridades (src/worker/bandeja.ts): semáforo, posponer y «ya la hice» con los permisos de Tareas, y desde Claude.
// Datos inventados (el repositorio es público).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const dias = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

test('prioridades: mis tareas por semáforo, posponer y ya la hice, con permisos y desde Claude', async () => {
  const vera = await usuario('vera-prio', { profile: 'comercial' });
  const otra = await usuario('otra-prio', { profile: 'comercial' });
  // Su Claude pasa por Prioridades (si no, «Que lo haga Claude» no se ofrece).
  { const tok = (await call('POST', '/tokens', { name: `MCP ${vera.name}`, source: 'mcp', user_id: vera.id })).data.token;
    await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'bandeja', arguments: {} } }) }); }
  const tarea = async (subject, due_at, owner = vera) => (await call('POST', '/activities', { type: 'task', subject: `${subject} ${RUN}`, owner_id: owner.id, due_at }, como(owner))).data;
  const vencida = await tarea('Llamar por la muestra', dias(-6));
  const lejos = await tarea('Revisar el boceto', dias(25));
  const deOtra = await tarea('Tarea de otra', dias(-1), otra);

  let b = await call('GET', '/bandeja', undefined, como(vera));
  assert.equal(b.status, 200, JSON.stringify(b.data));
  const mias = b.data.items.filter((i) => i.titulo.includes(RUN));
  assert.deepEqual(mias.map((i) => i.clave), [`tarea:${vencida.id}`], 'la de dentro de 25 días no entra; la de otra no se ve');
  const it = mias[0];
  assert.equal(it.semaforo, 'rojo');
  assert.match(it.detalle, /^Vencida hace \d+ días? hábil/);
  assert.equal(it.recomendada, 'claude', 'lo recomendado es que la haga Claude');
  assert.match(it.recomendacion, /tu Claude la hace/);
  assert.deepEqual(it.acciones.map((a) => a.clave), ['claude', 'hecho', 'posponer', 'abrir']);
  assert.ok(b.data.semaforo.rojo >= 1);

  // Posponer a mañana: la tarea vence el próximo día hábil a las 9 (12:00 UTC) y pasa a «Esta semana».
  assert.equal((await call('POST', '/bandeja/posponer', { clave: `tarea:${vencida.id}`, hasta: 'ayer' }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/posponer', { clave: `tarea:${vencida.id}`, hasta: '2020-01-01' }, como(vera))).status, 400);
  const p = await call('POST', '/bandeja/posponer', { clave: `tarea:${vencida.id}`, hasta: 'manana' }, como(vera));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const t = (await call('GET', `/activities/${vencida.id}`, undefined, como(vera))).data;
  assert.equal(t.due_at, `${p.data.hasta}T12:00:00.000Z`);
  b = await call('GET', '/bandeja', undefined, como(vera));
  const pospuesta = b.data.items.find((i) => i.clave === `tarea:${vencida.id}`);
  assert.equal(pospuesta.semaforo, 'amarillo');

  // Otra persona no puede tocar la tarea de Vera, ni Vera la de otra.
  assert.equal((await call('POST', '/bandeja/posponer', { clave: `tarea:${vencida.id}` }, como(otra))).status, 403);
  assert.equal((await call('POST', '/bandeja/resolver', { clave: `tarea:${deOtra.id}` }, como(vera))).status, 403);
  assert.equal((await call('POST', '/bandeja/resolver', { clave: 'otra-cosa:1' }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/resolver', { clave: `whatsapp:algo-${RUN}` }, como(vera))).status, 400, 'un WhatsApp se resuelve contestándolo');

  // Desde Claude: la misma bandeja (con links completos) y «ya la hice» completa la tarea.
  const deVera = mcpDe(await tokenDe(vera));
  const m = await deVera('bandeja');
  assert.equal(m.isError, undefined, m.content?.[0]?.text);
  const mi = m.structuredContent.items.find((i) => i.clave === `tarea:${vencida.id}`);
  assert.ok(mi.link.startsWith('http'), mi.link);
  const r = await deVera('bandeja_resolver', { clave: `tarea:${vencida.id}` });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.equal((await call('GET', `/activities/${vencida.id}`, undefined, como(vera))).data.status, 'COMPLETED');
  assert.ok(!(await call('GET', '/bandeja', undefined, como(vera))).data.items.some((i) => i.clave === `tarea:${vencida.id}`));
  assert.equal((await mcpDe(await tokenDe(otra))('bandeja_posponer', { clave: `tarea:${lejos.id}` })).isError, true, 'la de otra persona, tampoco por Claude');
});

test('prioridades: el perfil Depósito no tiene bandeja', async () => {
  const mesa = (await call('POST', '/users', { name: `Mesa prio ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  assert.equal((await call('GET', '/bandeja', undefined, como(mesa))).status, 403);
});

test('Prioridades respeta la ventana semanal y los permisos al agrupar destinatarios de tareas compartidas', async () => {
  const responsable = await usuario('responsable', { profile: 'comercial' });
  const colaboradora = await usuario('colaboradora', { profile: 'comercial' });
  const contacto = (await call('POST', '/records/contact', { props: {
    firstname: 'Prueba', email: `test.${RUN}@example.com`, owner_id: responsable.id, origen_del_contacto: 'Linkedin',
  } }, como(responsable))).data;
  const nueva = async (n) => {
    const r = await call('POST', '/activities', { type: 'task', subject: `Enviar cotización ${RUN} ${n}`,
      owner_id: responsable.id, colaboradores: [colaboradora.id], due_at: dias(n), links: [contacto.id] });
    assert.equal(r.status, 201);
    return 'tarea:' + r.data.id;
  };
  const compartida = await nueva(-1);
  const futura = await nueva(8);
  for (const u of [responsable, colaboradora]) {
    const { items } = (await call('GET', '/bandeja', undefined, como(u))).data;
    const tarjetas = items.filter(it => it.clave === compartida);
    assert.equal(tarjetas.length, 1);
    assert.ok(!items.some(it => it.clave === futura));
    assert.equal(tarjetas[0].para?.email, u === responsable ? `test.${RUN}@example.com` : undefined);
  }
});
