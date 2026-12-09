// No conformidades, parte 6 (src/worker/noConformidades.ts y ncRelacion.ts): con el cliente (P3), el reclamo al proveedor (P11),
// las parecidas con reabrir (P9) y las alertas por producto (P13); los números por proveedor; el conector. Datos inventados.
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
const COD = `TAZA-${RUN}`, PROV = `Proveedor ${RUN}`;
before(async () => {
  st.ana = await usuario('ana-nccp', { profile: 'comercial' });
  st.bea = await usuario('bea-nccp', { profile: 'comercial' });
  st.pia = await usuario('pia-nccp', { profile: 'produccion' });
  st.ma = await usuario('ma-nccp', { perfiles: ['marketing'] });
  st.npdv = String(70000 + Math.floor(Math.random() * 9999));
  st.pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${st.npdv} · Cliente ${RUN}`, pdv_finnegans: st.npdv, owner_id: st.ana.id } })).data;
  const cargar = async (desc) => (await call('POST', '/no-conformidades', { record_id: st.pedido.id, destino: 'Producción', descripcion: `${desc} ${RUN}`, causa: 'Otro color',
    severidad: 'Moderada' }, como(st.ana))).data;
  st.vieja = await cargar('Tazas con el logo en otro color');
  st.nc = await cargar('Otra vez el logo en otro color');
  assert.ok(st.nc.id && st.vieja.id, JSON.stringify(st.nc));
  // La vieja: cerrada como «Eficaz» hace un mes. Las dos con el mismo producto y proveedor.
  sql(`UPDATE no_conformidades SET estado = 'Cerrada', verificacion = 'Eficaz', fecha_reclamo = '${en(-30)}', fecha_cierre = '${en(-5)}' WHERE id = ${st.vieja.id}`);
  for (const id of [st.vieja.id, st.nc.id]) sql(`INSERT INTO no_conformidad_items (nc_id, codigo, nombre, cantidad, proveedor) VALUES (${id}, '${COD}', 'Taza blanca ${RUN}', 100, '${PROV}')`);
});

test('con el cliente: lo cargan la ejecutiva y quien trata; si no aceptó, no se resuelve', async () => {
  const id = st.nc.id;
  let r = await call('PATCH', `/no-conformidades/${id}`, { cliente_contacto: hoy(), cliente_oferta: 'Reponer 100 sin cargo', cliente_acepto: 'No', satisfaccion: 2 }, como(st.ana));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cliente_acepto, 'No');
  assert.equal(r.data.satisfaccion, 2);
  assert.equal(r.data.puede.cliente, true);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { satisfaccion: 7 }, como(st.ana))).status, 400, 'de 1 a 5');
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { cliente_acepto: 'Sí' }, como(st.bea))).status, 404, 'Bea no la ve');
  const pia = (b) => call('PATCH', `/no-conformidades/${id}`, b, como(st.pia));
  r = await pia({ estado: 'En verificación', accion: 'Reponer 100', origen_falla: 'Compras o proveedor', correctiva_motivo: 'Lo trata el proveedor' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /no aceptó/);
  r = await pia({ cliente_acepto: 'Sí', satisfaccion: 4, estado: 'En verificación', accion: 'Reponer 100', origen_falla: 'Compras o proveedor', correctiva_motivo: 'Lo trata el proveedor' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test('reclamo al proveedor: sugiere el de los productos y lo cuenta en los números', async () => {
  const id = st.nc.id;
  let d = (await call('GET', `/no-conformidades/${id}`, undefined, como(st.pia))).data;
  assert.equal(d.proveedor_sugerido, PROV);
  assert.equal((await call('PATCH', `/no-conformidades/${id}`, { proveedor: PROV }, como(st.ana))).status, 403, 'el proveedor es del tratamiento');
  const r = await call('PATCH', `/no-conformidades/${id}`, { proveedor: PROV, proveedor_reclamo: hoy(), proveedor_respuesta: 'Repone sin cargo', recupero: 1500 }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.proveedor_respuesta, 'Repone sin cargo');
  const nums = (await call('GET', `/no-conformidades/numeros?desde=${en(-1)}&hasta=${hoy()}`, undefined, como(st.pia))).data;
  assert.ok(nums.por_proveedor.some((p) => p.nombre === PROV && p.n >= 1), JSON.stringify(nums.por_proveedor));
  assert.ok(nums.recuperado >= 1500);
});

test('parecidas: la cerrada «Eficaz» que se repite se ofrece reabrir; quien no la ve no ve nada', async () => {
  let r = await call('GET', `/no-conformidades/${st.nc.id}/parecidas`, undefined, como(st.ana));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = r.data.items.find((x) => x.id === st.vieja.id);
  assert.ok(p, JSON.stringify(r.data));
  assert.equal(p.reabrir_sugerida, true);
  assert.ok(p.motivos.some((m) => m.includes('mismo producto')) && p.motivos.some((m) => m.includes('mismo proveedor')), p.motivos.join());
  assert.equal((await call('GET', `/no-conformidades/${st.nc.id}/parecidas`, undefined, como(st.bea))).status, 404);
  r = await call('PATCH', `/no-conformidades/${st.vieja.id}`, { verificacion: 'No eficaz', estado: 'Reabierta' }, como(st.pia));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'Reabierta');
  r = await call('GET', `/no-conformidades/${st.nc.id}/parecidas`, undefined, como(st.ana));
  assert.equal(r.data.items.find((x) => x.id === st.vieja.id).reabrir_sugerida, false);
});

test('alertas por producto: cuentas sin clientes, para todos menos Marketing', async () => {
  const r = await call('GET', '/no-conformidades/alertas', undefined, como(st.bea));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const a = r.data.items.find((x) => x.codigo === COD);
  assert.ok(a, 'Bea ve la alerta aunque no vea las no conformidades');
  assert.equal(a.n, 2);
  assert.deepEqual(a.causas, [{ causa: 'Otro color', n: 2 }]);
  assert.ok(!JSON.stringify(a).includes(st.npdv) && !JSON.stringify(a).includes('Cliente'), 'sin pedidos ni clientes');
  assert.equal((await call('GET', '/no-conformidades/alertas', undefined, como(st.ma))).status, 403);
});

test('conector: parecidas y alertas, con los mismos permisos', async () => {
  const ana = mcpDe(await tokenDe(st.ana));
  const nombres = (await ana('tools/list', {})).tools.map((t) => t.name);
  for (const n of ['no_conformidad_parecidas', 'no_conformidades_alertas']) assert.ok(nombres.includes(n), n);
  let r = await ana('tools/call', { name: 'no_conformidad_parecidas', arguments: { id: st.nc.id } });
  assert.ok(!r.isError && r.content[0].text.includes(st.vieja.codigo ?? 'NC-'), JSON.stringify(r));
  r = await ana('tools/call', { name: 'no_conformidades_alertas', arguments: { dias: 90 } });
  assert.ok(!r.isError && r.content[0].text.includes(COD), JSON.stringify(r).slice(0, 300));
  const bea = mcpDe(await tokenDe(st.bea));
  r = await bea('tools/call', { name: 'no_conformidad_editar', arguments: { id: st.nc.id, satisfaccion: 5 } });
  assert.match(r.content[0].text, /^Error/);
});
