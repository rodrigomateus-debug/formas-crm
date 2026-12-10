// No conformidades, parte 4 (src/worker/noConformidades.ts): contención, corrección y acción correctiva; dónde se originó y
// los porqués; «En verificación» con criterio; la bitácora en la conversación del pedido; el costo desglosado; el conector.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString();
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const en = (dias) => new Date(Date.parse(`${hoy()}T12:00:00Z`) + dias * 86400_000).toISOString().slice(0, 10);

const st = {};
before(async () => {
  st.ana = await usuario('ana-nctr', { profile: 'comercial' });
  st.bea = await usuario('bea-nctr', { profile: 'comercial' });
  st.pia = await usuario('pia-nctr', { profile: 'produccion' });
  st.npdv = String(60000 + Math.floor(Math.random() * 9999));
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${st.npdv} · Tratamiento ${RUN}`, pdv_finnegans: st.npdv, owner_id: st.ana.id } })).data;
  st.nc = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Logo en otro color ${RUN}`, causa: 'Otro color',
    severidad: 'Grave' }, como(st.ana))).data;
  assert.ok(st.nc.id, JSON.stringify(st.nc));
});

test('para resolverla hace falta la corrección, el origen, la acción correctiva y, si es grave, los porqués', async () => {
  const id = st.nc.id;
  const patch = (b) => call('PATCH', `/no-conformidades/${id}`, b, como(st.pia));
  let r = await patch({ estado: 'En verificación' });
  assert.equal(r.status, 400);
  for (const f of ['qué hicimos con este pedido', 'dónde se originó', 'qué cambiamos', 'tres «¿por qué?»', 'no lo vimos antes']) assert.ok(r.data.error.includes(f), `${f}: ${r.data.error}`);
  r = await patch({ contencion: 'Frenamos el resto del lote', accion: 'Reimprimir 20', origen_falla: 'Compras o proveedor', porques: ['El proveedor usó otro Pantone', 'No se lo pasamos por escrito'],
    no_detectado: 'No comparamos con el boceto', correctiva: 'Pantone por escrito en el boceto aprobado' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.porques, ['El proveedor usó otro Pantone', 'No se lo pasamos por escrito']);
  r = await patch({ estado: 'En verificación' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /tres «¿por qué\?»/);
  assert.match(r.data.error, /criterio/);
  assert.equal((await patch({ porques: ['a', 'b', 'c', 'd', 'e', 'f'] })).status, 400, 'hasta cinco');

  // Resuelta para el cliente: En verificación, con la fecha para revisarla a 90 días y el aviso a la ejecutiva.
  r = await patch({ estado: 'En verificación', porques: ['El proveedor usó otro Pantone', 'No se lo pasamos por escrito', 'El boceto no lleva Pantone'],
    verif_criterio: 'Los próximos 5 pedidos con este proveedor' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.verif_fecha, en(90));
  assert.ok(r.data.resuelta_at);
  assert.equal(r.data.vencida, false);
  const avisos = (await call('GET', '/notificaciones?limite=100', undefined, como(st.ana))).data.items.filter((n) => n.kind === 'nc' && n.nc_id === id);
  assert.ok(avisos.some((a) => /Se resolvió para el cliente/.test(a.texto)), JSON.stringify(avisos));

  // Cerrarla: solo si fue eficaz.
  assert.match((await patch({ estado: 'Cerrada', verificacion: 'No eficaz' })).data.error, /no se cierra/);
  assert.match((await patch({ estado: 'Cerrada' })).data.error, /Eficaz/);
  r = await patch({ estado: 'Cerrada', verificacion: 'Eficaz' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const despues = (await call('GET', '/notificaciones?limite=100', undefined, como(st.ana))).data.items.filter((n) => n.kind === 'nc' && n.nc_id === id);
  assert.equal(despues.length, avisos.length, 'el aviso de resuelta ya salió: cerrarla no lo repite');
});

test('una leve sin acción correctiva se cierra con el motivo y la verificación queda «No aplica»; el costo se desglosa', async () => {
  const n = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Administración', descripcion: `Factura con otro CUIT ${RUN}`, severidad: 'Leve' }, como(st.ana))).data;
  let r = await call('PATCH', `/no-conformidades/${n.id}`, { costo_reposicion: 1000, costo_flete: '500,50', recupero: 300 }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.costo, 1200.5);
  r = await call('PATCH', `/no-conformidades/${n.id}`, { estado: 'Cerrada', accion: 'Nota de crédito y factura nueva', origen_falla: 'Ventas o arte', correctiva_motivo: 'Leve y aislada' }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.verificacion, 'No aplica');
  assert.ok(r.data.fecha_cierre);
});

test('bitácora: la nota queda en la NC y en la conversación del pedido, y nombrar a alguien le avisa', async () => {
  const id = st.nc.id;
  const r = await call('POST', `/no-conformidades/${id}/notas`, { texto: `Llamé al proveedor, @[${st.pia.name}](${st.pia.id}) fijate el stock ${RUN}` }, como(st.ana));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const d = (await call('GET', `/no-conformidades/${id}`, undefined, como(st.ana))).data;
  assert.equal(d.notas.length, 1);
  assert.equal(d.notas[0].autor, st.ana.name);
  const conv = (await call('GET', `/records/order/${st.pedido.id}/conversacion`, undefined, como(st.ana))).data;
  const m = (conv.items ?? conv).find((x) => x.kind === 'mensaje' && x.nc_id === id);
  assert.ok(m, JSON.stringify(conv).slice(0, 400));
  assert.equal(m.nc_numero, st.nc.numero);
  const dePia = (await call("GET", "/notificaciones?limite=50", undefined, como(st.pia))).data.items;
  assert.ok(dePia.some((x) => x.kind === "mencion"), "a Pía le llegó la mención");
  assert.equal((await call('POST', `/no-conformidades/${id}/notas`, { texto: '  ' }, como(st.ana))).status, 400);
});

test('una que vino de Studio sin pedido: quien gestiona le pone el pedido y después lleva notas', async () => {
  const numero = 950000 + Math.floor(Math.random() * 40000);
  const out = JSON.parse(sql(`INSERT INTO no_conformidades (numero, fecha_reclamo, canal, destino, descripcion, estado, origen, studio_id) VALUES (${numero}, '2026-11-01', 'Cliente', 'Producción', 'Sin pedido ${RUN}', 'En proceso', 'studio', 'NC-${numero}') RETURNING id`));
  const id = out[0].results[0].id;
  assert.equal((await call('POST', `/no-conformidades/${id}/notas`, { texto: 'hola' }, como(st.pia))).status, 400);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { record_id: st.pedido.id }, como(st.ana))).status, 404, 'Ana no la ve');
  const r = await call('PATCH', `/no-conformidades/${id}`, { record_id: st.pedido.id }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.record_id, st.pedido.id);
  assert.equal(r.data.npdv, st.npdv);
  assert.equal(r.data.vendedor_id, st.ana.id);
  assert.equal((await call('POST', `/no-conformidades/${id}/notas`, { texto: `Ya tiene pedido ${RUN}` }, como(st.pia))).status, 201);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { record_id: st.pedido.id + 1 }, como(st.pia))).status, 400, 'una vez puesto, no se cambia');
});

test('conector: no_conformidad_nota y el tratamiento nuevo, con las mismas reglas', async () => {
  const ana = mcpDe(await tokenDe(st.ana));
  assert.ok((await ana('tools/list', {})).tools.some((t) => t.name === 'no_conformidad_nota'));
  const r = await ana('tools/call', { name: 'no_conformidad_nota', arguments: { id: st.nc.id, texto: `Desde Claude ${RUN}` } });
  assert.ok(!r.isError, JSON.stringify(r));
  const d = (await call('GET', `/no-conformidades/${st.nc.id}`, undefined, como(st.ana))).data;
  assert.ok(d.notas.some((x) => x.source === 'mcp' && x.body.includes('Desde Claude')));
  const pia = mcpDe(await tokenDe(st.pia));
  const n = (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `Por Claude ${RUN}`, severidad: 'Crítica' }, como(st.ana))).data;
  const e = await pia('tools/call', { name: 'no_conformidad_editar', arguments: { id: n.id, estado: 'En verificación', accion: 'Reponer' } });
  assert.equal(e.content[0].text, `Error: ${(await call('PATCH', `/no-conformidades/${n.id}`, { estado: 'En verificación', accion: 'Reponer' }, como(st.pia))).data.error}`, 'el mismo «no» que en la pantalla');
});
