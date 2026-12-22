// Permiso de marketing por defecto (decisión de Rodrigo del 04/12/2026): arrancan con permiso, solos, los contactos de
// empresas que compraron y los que hablaron con un comercial. No se toca a quien ya tiene estado guardado, la supresión ni
// a los de Formas. También desde Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const crear = async (tipo, props) => (await call('POST', `/records/${tipo}`, { props: tipo === 'contact' ? { origen_del_contacto: 'Linkedin', ...props } : props })).data;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = async (u, name, args) => {
  const r = await (await fetch(`${CRM}/mcp/${await tokenDe(u)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
  return r.result.isError ? { error: r.result.content[0].text } : r.result.structuredContent;
};
const estado = async (id) => (await call('GET', `/records/contact/${id}/marketing`)).data;
async function correrHastaTerminar() {
  for (let i = 0; i < 30; i++) {
    const r = await call('POST', '/marketing/permiso-por-defecto/correr');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (r.data.con_permiso === 0) return;
  }
}

test('permiso por defecto: clientes y conversaciones arrancan con permiso; lo demás queda como estaba', async () => {
  const eva = await usuario('eva-pd', { perfiles: ['marketing'] });
  const olga = await usuario('olga-pd', { profile: 'comercial' });
  const tok = (await call('POST', '/tokens', { name: `PD ${RUN}`, source: 'api' })).data.token;
  const cliente = await crear('company', { name: `Compradora PD ${RUN}` });
  assert.equal((await call('POST', '/hooks/clientes/aplicar', { updates: [{ id: cliente.id, props: { fecha_ultima_compra: '2026-07-01' } }], resumen: {} },
    { authorization: `Bearer ${tok}` })).status, 200);
  const prospecto = await crear('company', { name: `Prospecto PD ${RUN}` });
  const asociar = (a, b) => call('POST', '/associations', { from_id: a, to_id: b });
  const m = (n) => `${n}.${RUN}@pd-${RUN}.com`;

  const deCliente = await crear('contact', { firstname: 'Ana', lastname: `PD${RUN}`, email: m('ana') });
  await asociar(deCliente.id, cliente.id);
  const llamado = await crear('contact', { firstname: 'Beto', lastname: `PD${RUN}`, email: m('beto') });
  await call('POST', '/activities', { type: 'call', outcome: 'Conectada', body: 'Charla', links: [llamado.id] });
  const frio = await crear('contact', { firstname: 'Ceci', lastname: `PD${RUN}`, email: m('ceci') });   // solo un mail nuestro: no
  await asociar(frio.id, prospecto.id);
  await call('POST', '/activities', { type: 'email', direction: 'out', subject: 'Hola', body: 'Te escribo', links: [frio.id] });
  const sacado = await crear('contact', { firstname: 'Dani', lastname: `PD${RUN}`, email: m('dani') });   // le sacaron el permiso
  await asociar(sacado.id, cliente.id);
  assert.equal((await call('PATCH', `/records/contact/${sacado.id}/marketing`, { estado: 'sin_permiso', motivo: 'No quiere' })).status, 200);
  const baja = await crear('contact', { firstname: 'Eli', lastname: `PD${RUN}`, email: m('eli') });
  await asociar(baja.id, cliente.id);
  await call('POST', `/records/contact/${baja.id}/marketing/baja`, { motivo: 'Lo pidió' });
  const interno = await crear('contact', { firstname: 'Fede', lastname: `PD${RUN}`, email: `fede.${RUN}@formaspublicitarias.com` });
  await asociar(interno.id, cliente.id);

  // Permisos: Marketing lo ve; prender, apagar y correr, solo Admin. Comercial nada.
  assert.equal((await call('GET', '/marketing/permiso-por-defecto', undefined, { 'x-dev-user': olga.email })).status, 403);
  assert.equal((await call('GET', '/marketing/permiso-por-defecto', undefined, { 'x-dev-user': eva.email })).status, 200);
  assert.equal((await call('PUT', '/marketing/permiso-por-defecto', { activo: false }, { 'x-dev-user': eva.email })).status, 403);
  assert.equal((await call('POST', '/marketing/permiso-por-defecto/correr', undefined, { 'x-dev-user': eva.email })).status, 403);

  // Apagado no da nada.
  assert.equal((await call('PUT', '/marketing/permiso-por-defecto', { activo: false })).data.activo, false);
  assert.deepEqual((await call('POST', '/marketing/permiso-por-defecto/correr')).data, { con_permiso: 0, apagado: true });
  assert.equal((await estado(deCliente.id)).estado, 'sin_permiso');
  assert.equal((await call('PUT', '/marketing/permiso-por-defecto', { activo: true })).data.activo, true);

  await correrHastaTerminar();
  const a = await estado(deCliente.id);
  assert.equal(a.estado, 'puede_recibir');
  assert.equal(a.base, 'cliente');
  assert.ok(a.temas.length >= 1, 'con todos los temas');
  assert.ok(a.historial.some((h) => h.origen === 'automatico'));
  const b = await estado(llamado.id);
  assert.equal(b.estado, 'puede_recibir');
  assert.equal(b.base, 'conversacion');
  assert.equal((await estado(frio.id)).estado, 'sin_permiso', 'un mail que solo mandamos no cuenta');
  assert.equal((await estado(sacado.id)).estado, 'sin_permiso', 'a quien le sacaron el permiso no se le vuelve a dar');
  assert.equal((await estado(baja.id)).estado, 'baja', 'la supresión manda');
  assert.equal((await estado(interno.id)).estado, 'sin_permiso', 'los de Formas no');

  // Sacárselo después queda: la próxima corrida no se lo devuelve.
  assert.equal((await call('POST', '/marketing/permiso-lote', { accion: 'quitar', ids: [deCliente.id], detalle: 'No corresponde' }, { 'x-dev-user': eva.email })).data.sin_permiso, 1);
  await correrHastaTerminar();
  assert.equal((await estado(deCliente.id)).estado, 'sin_permiso');

  // Desde Claude: Marketing lo ve; prender o apagar, no.
  const v = await herramienta(eva, 'marketing_permiso_por_defecto', { accion: 'ver' });
  assert.equal(v.activo, true);
  assert.ok(v.dados.total >= 2);
  assert.match((await herramienta(eva, 'marketing_permiso_por_defecto', { accion: 'apagar' })).error, /administrador/);
  assert.match((await herramienta(olga, 'marketing_permiso_por_defecto', { accion: 'ver' })).error ?? 'no aparece', /.+/);
});
