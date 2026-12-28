// El sonido cuando llega un mensaje (idea del Buzón del 28/12/2026; docs/CONVERSACION.md): a quién se le avisa en el momento, qué
// no se cuenta, la preferencia de cada uno y Claude. Cómo suena en la pantalla: test/pantalla-sonido-mensajes.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, ruta, body, headers = {}) {
  const res = await fetch(`${CRM}/api${ruta}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });
const hasta = async (f, que) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`no pasó: ${que}`); };
const calma = () => new Promise((r) => setTimeout(r, 700));

const abiertas = [];
async function pantalla(u) {
  const { presencia } = await ok('GET', '/meta', undefined, como(u));
  const ws = new WebSocket(`${CRM.replace(/^http/, 'ws')}/api/presencia/vivo`, ['presencia', presencia.pase]);
  const p = { ws, lista: false, crudo: [], mensajes: [] };
  ws.onmessage = (e) => { const d = JSON.parse(e.data); if (d.mensaje) { p.crudo.push(e.data); p.mensajes.push(d.mensaje); } else p.lista = true; };
  abiertas.push(ws);
  await hasta(() => p.lista, 'conecta');
  return p;
}
after(() => abiertas.forEach((ws) => ws.close()));

test('un mensaje avisa en el momento a quienes siguen la conversación, no a quien lo escribe, y no lleva el texto', async () => {
  const [ana, beto, caro] = await Promise.all([usuario('ana-son'), usuario('beto-son', { profile: 'logistica' }), usuario('caro-son')]);
  const pedido = await ok('POST', '/records/order', { props: { hs_order_name: `Pedido sonido ${RUN}`, owner_id: ana.id } });
  const [pa, pa2, pb, pc] = await Promise.all([pantalla(ana), pantalla(ana), pantalla(beto), pantalla(caro)]);
  const escribir = (u, body, extra = {}) => ok('POST', `/records/order/${pedido.id}/conversacion`, { body, ...extra }, como(u));

  const m = await escribir(beto, 'secreto-123');
  await hasta(() => pa.mensajes.length && pa2.mensajes.length, 'a las dos pantallas de la dueña');
  assert.deepEqual(JSON.parse(pa.crudo[0]), { mensaje: { tipo: 'mensaje', id: m.id, en: pedido.id } }, 'ni el texto ni quién');
  await calma();
  assert.equal(pb.mensajes.length, 0, 'lo propio no avisa');
  assert.equal(pc.mensajes.length, 0, 'quien no la sigue, tampoco');

  const m2 = await escribir(ana, 'dale');
  await hasta(() => pb.mensajes.some((x) => x.id === m2.id), 'le contestan');

  // El chat interno: la comercial no se entera.
  const admin = await ok('GET', '/me');
  const antes = pa.mensajes.length;
  const mi = await ok('POST', `/records/order/${pedido.id}/conversacion`, { body: 'interno', interno: true });
  assert.ok(admin.id !== ana.id);
  await hasta(() => pb.mensajes.some((x) => x.id === mi.id), 'al equipo, sí');
  await calma();
  assert.equal(pa.mensajes.length, antes);

  // Deja de seguirla: solo si le responden.
  await ok('PUT', `/records/order/${pedido.id}/conversacion/seguir`, { siguiendo: false }, como(beto));
  const quieto = pb.mensajes.length;
  await escribir(ana, 'otro');
  await calma();
  assert.equal(pb.mensajes.length, quieto);
  const r = await escribir(ana, 'a vos', { responde_a: m.id });
  await hasta(() => pb.mensajes.some((x) => x.id === r.id), 'una respuesta avisa aunque la haya dejado');

  // El pedido pasa a otra comercial: la anterior la seguía, pero ya no lo ve.
  await ok('PATCH', `/records/order/${pedido.id}`, { props: { owner_id: caro.id } });
  const deAna = pa.mensajes.length;
  const m3 = await escribir(beto, 'para la nueva');
  await hasta(() => pc.mensajes.some((x) => x.id === m3.id), 'la nueva');
  await calma();
  assert.equal(pa.mensajes.length, deAna, 'la anterior, no');
});

test('el comentario de una tarea avisa; asignarla, no', async () => {
  const [ana, beto] = await Promise.all([usuario('ana-tar'), usuario('beto-tar')]);
  const [pa, pb] = await Promise.all([pantalla(ana), pantalla(beto)]);
  const t = await ok('POST', '/activities', { type: 'task', subject: `Tarea ${RUN}`, owner_id: ana.id, status: 'NOT_STARTED' });
  await calma();
  assert.equal(pa.mensajes.length, 0, 'asignar una tarea no es un mensaje');
  const c = await ok('POST', `/tasks/${t.id}/comentarios`, { body: `@[${beto.name}](${beto.id}) mirá` });
  await hasta(() => pa.mensajes.length && pb.mensajes.length, 'a la dueña y al mencionado');
  assert.deepEqual(pa.mensajes, [{ tipo: 'tarea', id: c.id, en: t.id }]);
  // La campanita trae el comentario, para que no suene de nuevo cuando la pantalla la lea.
  assert.equal((await ok('GET', '/notificaciones', undefined, como(ana))).items.find((n) => n.kind === 'tarea_comentario').comentario_id, c.id);
});

test('la preferencia: prendida de entrada, cada uno la suya, y también desde Claude', async () => {
  const [ana, mira] = await Promise.all([usuario('ana-pref'), usuario('mira-pref', { role: 'viewer' })]);
  const estado = async (u) => (await ok('GET', '/meta', undefined, como(u))).me.sonido_mensajes;
  assert.equal(await estado(ana), 1);
  assert.deepEqual(await ok('PUT', '/me/sonido', { activo: false }, como(mira)), { ok: true, activo: false }, '«Solo mira» cambia lo suyo');
  assert.deepEqual([await estado(ana), await estado(mira)], [1, 0]);
  for (const malo of [{}, { activo: 'si' }, { activo: 1 }]) assert.equal((await call('PUT', '/me/sonido', malo, como(ana))).status, 400);
  assert.equal((await call('PUT', '/me/sonido', { activo: false }, { 'x-ver-como': String(ana.id) })).status, 403, '«Ver como» no cambia nada');

  const { token } = await ok('POST', '/tokens', { name: 'MCP', source: 'mcp', user_id: ana.id });
  const claude = async (args) => JSON.parse((await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonido_mensajes', arguments: args } }) })).json()).result.content[0].text);
  assert.equal((await claude({})).activo, true);
  assert.equal((await claude({ activo: false })).activo, false);
  assert.equal(await estado(ana), 0);
  assert.equal((await claude({})).activo, false);
});
