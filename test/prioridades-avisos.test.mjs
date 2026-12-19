// Prioridades: avisos que carga el Claude de cada uno (src/worker/bandejaAvisos.ts): privados para su dueño, sin repetir,
// con posponer, listo y «no me interesa», y desde el conector. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (n, extra) => (await call('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const mcpDe = async (u) => {
  const tok = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  return async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
};
const hoy = new Date().toISOString();

test('prioridades: avisos de tu Claude, privados, sin repetir, con posponer, listo y no me interesa', async () => {
  const vera = await usuario('vera-avisos', { profile: 'comercial' });
  const otra = await usuario('otra-avisos', { profile: 'comercial' });
  const admin = await usuario('admin-avisos', { role: 'admin' });
  const mcp = await mcpDe(vera);

  const cargar = await mcp('bandeja_cargar', { items: [
    { origen: 'calendar', clave: `ev-${RUN}`, titulo: `Confirmar la reunión con Acme ${RUN}`, detalle: 'Mañana 10:00, sin confirmar', link: 'https://calendar.google.com/x', vence_at: hoy },
    { origen: 'suscripcion', clave: `sus-${RUN}`, titulo: `Dar de baja el plan de Canva ${RUN}`, detalle: 'Cobra USD 15 el 28/12', recomendacion: 'No se usa hace 3 meses' },
    { origen: 'oportunidad', clave: `op-${RUN}`, titulo: `Cotizarle a Panadería Sur ${RUN}`, deduccion: 'Es la tercera vez que pregunta por tazas',
      recomendacion: 'Mandale la cotización hoy', opciones: ['Crear el negocio', 'Recordármelo el lunes'] },
  ] });
  assert.ok(!cargar.isError, JSON.stringify(cargar));
  // Cargar de nuevo la misma clave actualiza, no repite.
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'calendar', clave: `ev-${RUN}`, titulo: `Confirmar la reunión con Acme ${RUN}`, detalle: 'Mañana 10:30', link: 'https://calendar.google.com/x', vence_at: hoy }] }, como(vera))).data.actualizados, 1);
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'nada', clave: 'x', titulo: 'x' }] }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'mail', clave: 'x', titulo: 'x', link: 'javascript:alert(1)' }] }, como(vera))).status, 400);

  let b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const mios = b.items.filter((i) => i.tipo === 'aviso' && i.titulo.includes(RUN));
  assert.equal(mios.length, 3);
  const reunion = mios.find((i) => i.origen === 'Calendar');
  assert.equal(reunion.detalle, 'Mañana 10:30');
  assert.equal(reunion.semaforo, 'rojo');
  assert.equal(reunion.recomendada, 'abrir');
  const baja = mios.find((i) => i.origen === 'Suscripción');
  assert.equal(baja.semaforo, 'amarillo');
  assert.deepEqual(baja.acciones.map((a) => a.clave), ['hecho', 'posponer', 'descartar']);

  const op = mios.find((i) => i.origen === 'Oportunidad');
  assert.equal(op.deduccion, 'Es la tercera vez que pregunta por tazas');
  assert.equal(op.recomendada, 'elegir');
  assert.deepEqual(op.acciones.map((a) => [a.clave, a.opcion ?? null]), [['elegir', 0], ['elegir', 1], ['posponer', null], ['descartar', null]]);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 5 }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 0 }, como(otra))).status, 404);
  assert.equal((await call('POST', '/bandeja/elegir', { clave: op.clave, opcion: 0 }, como(vera))).data.eleccion, 'Crear el negocio');
  // Lo elegido queda en «decididos» para que su Claude lo haga, y sale de la lista.
  let d = (await mcp('bandeja')).content[0].text;
  d = JSON.parse(d);
  assert.ok(d.decididos.some((x) => x.clave === op.clave && x.eleccion === 'Crear el negocio'));
  assert.ok(!d.items.some((i) => i.clave === op.clave));
  assert.ok(!(await mcp('bandeja_resolver', { clave: op.clave })).isError);
  assert.ok(!(await call('GET', '/bandeja', undefined, como(vera))).data.decididos.some((x) => x.clave === op.clave), 'hecho: sale de decididos');

  // Privados: ni otra persona ni un administrador los ven o los tocan.
  for (const u of [otra, admin]) {
    assert.ok(!(await call('GET', '/bandeja', undefined, como(u))).data.items.some((i) => i.titulo.includes(RUN)));
    assert.equal((await call('POST', '/bandeja/resolver', { clave: reunion.clave }, como(u))).status, 404);
  }

  // Posponer lo saca hasta ese día; listo y «no me interesa» lo cierran.
  assert.equal((await call('POST', '/bandeja/posponer', { clave: reunion.clave, hasta: 'manana' }, como(vera))).status, 200);
  assert.equal((await call('POST', '/bandeja/descartar', { clave: baja.clave }, como(vera))).status, 200);
  b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.titulo.includes(RUN)));
  assert.equal((await call('POST', '/bandeja/descartar', { clave: 'tarea:1' }, como(vera))).status, 400);
  assert.ok(!(await mcp('bandeja_resolver', { clave: reunion.clave })).isError, 'listo desde Claude');
});
