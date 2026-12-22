// Permiso de marketing en lote (pedido de Rodrigo del 04/12/2026): dar o sacar el permiso a contactos que ya están, desde
// Contactos o desde los «sin permiso» de un segmento, con las mismas reglas que el importador. También desde Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const crear = async (props) => (await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', ...props } })).data;
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = async (u, name, args) => {
  const r = await (await fetch(`${CRM}/mcp/${await tokenDe(u)}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
  return r.result.isError ? { error: r.result.content[0].text } : r.result.structuredContent;
};

test('permiso de marketing en lote: dar y sacar, desde Contactos, un segmento y Claude', async () => {
  const eva = await usuario('eva-pl', { perfiles: ['marketing'] });
  const vio = await usuario('vio-pl', { perfiles: ['marketing'], role: 'viewer' });
  const olga = await usuario('olga-pl', { profile: 'comercial' });
  const E = { 'x-dev-user': eva.email };
  const marca = `Pl${RUN}`;
  const a = await crear({ firstname: 'Ana', lastname: marca, email: `ana.${RUN}@empresa-pl.com` });
  const b = await crear({ firstname: 'Beto', lastname: marca, email: `beto.${RUN}@empresa-pl.com` });
  const c = await crear({ firstname: 'Ceci', lastname: marca, email: `ceci.${RUN}@empresa-pl.com` });
  const d = await crear({ firstname: 'Dani', lastname: marca });
  const f = await crear({ firstname: 'Fede', lastname: marca, email: `fede.${RUN}@empresa-pl.com` });
  assert.equal((await call('POST', `/records/contact/${b.id}/marketing/baja`, { motivo: 'lo pidió por teléfono' }, E)).status, 200);
  assert.equal((await call('PATCH', `/records/contact/${c.id}/marketing`, { estado: 'pausa', motivo: 'reclamo abierto' }, E)).status, 200);

  const dar = { accion: 'dar', base: 'cliente', temas: ['catalogos'], detalle: 'Clientes de la cartera', confirmo: true };
  const ids = [a.id, b.id, c.id, d.id];
  assert.equal((await call('POST', '/marketing/permiso-lote', { ...dar, ids }, { 'x-dev-user': olga.email })).status, 403, 'la comercial no');
  assert.equal((await call('POST', '/marketing/permiso-lote', { ...dar, ids }, { 'x-dev-user': vio.email })).status, 403, 'Solo mira no');
  assert.equal((await call('POST', '/marketing/permiso-lote', { ...dar, ids, confirmo: false }, E)).status, 400, 'sin confirmar');
  assert.equal((await call('POST', '/marketing/permiso-lote', { ...dar, ids, temas: [] }, E)).status, 400, 'sin temas');
  let r = await call('POST', '/marketing/permiso-lote', { ...dar, ids }, E);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { con_permiso: 1, ya_tenia: 0, suprimido: 1, sin_email: 1, en_pausa: 1, no_visible: 0 });
  let m = (await call('GET', `/records/contact/${a.id}/marketing`, undefined, E)).data;
  assert.equal(m.estado, 'puede_recibir');
  assert.equal(m.base, 'cliente');
  assert.ok(m.historial.some((h) => h.origen === 'lote' && /En lote: Clientes de la cartera/.test(h.motivo)));
  assert.equal((await call('GET', `/records/contact/${b.id}/marketing`, undefined, E)).data.estado, 'baja', 'la supresión manda');
  assert.equal((await call('GET', `/records/contact/${c.id}/marketing`, undefined, E)).data.estado, 'pausa', 'la pausa queda');

  // Sacar el permiso, con motivo.
  assert.equal((await call('POST', '/marketing/permiso-lote', { accion: 'quitar', ids: [a.id] }, E)).status, 400, 'sin motivo');
  r = await call('POST', '/marketing/permiso-lote', { accion: 'quitar', ids: [a.id, f.id], detalle: 'No es para este tipo de mails' }, E);
  assert.deepEqual(r.data, { sin_permiso: 1, no_tenian: 1, no_visible: 0 });
  assert.equal((await call('GET', `/records/contact/${a.id}/marketing`, undefined, E)).data.estado, 'sin_permiso');

  // Desde el segmento: los «sin permiso» (Ana y Fede; Beto está en la supresión, Ceci en pausa, Dani sin mail).
  const seg = (await call('POST', '/marketing/segmentos', { nombre: `Pl ${RUN}`, tipo: 'dinamico', regla: { groups: [[{ prop: 'lastname', op: 'contains', value: marca }]] } }, E)).data;
  const sin = (await call('POST', '/marketing/segmentos/ids', { segmento_id: seg.id, motivo: 'sin_permiso' }, E)).data.ids;
  assert.deepEqual([...sin].sort(), [a.id, f.id].sort());

  // Y desde Claude, con los mismos permisos.
  assert.match((await herramienta(olga, 'marketing_permiso_lote', { ...dar, segmento_id: seg.id })).error, /perfil|Marketing/);
  const cl = await herramienta(eva, 'marketing_permiso_lote', { ...dar, segmento_id: seg.id });
  assert.equal(cl.contactos, 2, JSON.stringify(cl));
  assert.equal(cl.con_permiso, 2);
  assert.equal((await call('POST', '/marketing/segmentos/contar', { segmento_id: seg.id, limite: 1 }, E)).data.entran, 2);
  const contar = async () => (await call('POST', '/marketing/segmentos/conteos', { ids: [seg.id] }, E)).data.conteos[seg.id];
  assert.equal(await contar(), 2);
  const quitar = await herramienta(eva, 'marketing_permiso_lote', { accion: 'quitar', segmento_id: seg.id, detalle: 'Retiro del permiso' });
  assert.equal(quitar.sin_permiso, 2);
  assert.equal(await contar(), 0);
  assert.equal((await call('POST', '/marketing/segmentos/conteos', { ids: [seg.id] }, { 'x-dev-user': olga.email })).status, 403);
});

test('importar respeta la pausa y el permiso no pasa a otra dirección por coincidencia telefónica', async () => {
  const phone = '1156' + String(Date.now()).slice(-6);
  const old = { firstname: 'Prueba', lastname: RUN, email: `antes.${RUN}@example.test`, phone };
  const c = await crear(old);
  const ficha = `/records/contact/${c.id}/marketing`;
  const importar = async email => (await call('POST', '/import/contact', {
    rows: [{ ...old, email }], marketing: { base: 'evento', temas: ['eventos'], detalle: 'Evento de prueba', confirmo: true },
  })).data;
  const otra = await importar(`otra.${RUN}@example.test`);
  assert.equal(otra.marketing.con_permiso, 0);
  assert.match(otra.errors[0].error, /otro correo/);
  assert.equal((await call('GET', ficha)).data.estado, 'sin_permiso');
  await call('PATCH', ficha, { estado: 'pausa', motivo: 'Esperar' });
  assert.equal((await importar(old.email)).marketing.en_pausa, 1);
  assert.equal((await call('GET', ficha)).data.estado, 'pausa');
});
