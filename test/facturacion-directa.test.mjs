// Facturar sin aprobación los casos normales (pedido de Rodrigo del 10/12/2026; facturacion.ts, docs/FACTURACION.md): el agente
// propone con directa y el Hub la da por aprobada si sus controles cierran; con una traba nueva, o si algo no cierra, va a
// aprobación. Las trabas conocidas: quién las ve y quién las carga, y «Resolver así la próxima vez» al aprobar.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const como = (u) => { asUser = u?.email ?? u ?? null; };
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const tokenDe = async (u) => (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => {
  const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await res.json()).result;
};

after(async () => { como(null); await api('PUT', '/facturacion/config', { activa: false, directa: true, tope_directa: null }); });

test('facturación: emisión directa de los casos normales y trabas conocidas', async () => {
  como(null);
  const vend = (await api('POST', '/users', { email: `vend.dir.${RUN}@formas.ar`, name: `Vera ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.dir.${RUN}@formas.ar`, name: `Agente dir ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true, directa: true, tope_directa: null })).data.directa, true);
  const mcp = mcpDe(await tokenDe(agente));
  const mcpVend = mcpDe(await tokenDe(vend));

  // Un pedido con saldo por facturar de 10.000 (neto).
  const nuevoPedido = async (nombre, porFacturar) => {
    const p = (await api('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, owner_id: vend.id } })).data;
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 6${String(Date.now()).slice(-6)}', '$.hs_total_price', 10000${porFacturar == null ? '' : `, '$.importe_por_facturar', ${porFacturar}`}) WHERE id = ${Number(p.id)}`);
    const s = (await api('POST', `/records/order/${p.id}/facturacion`, {})).data;
    const r = (await mcp('facturacion_tomar', { id: s.id })).structuredContent;
    assert.equal(r.accion, 'revisar');
    return { pedido: p, id: s.id, tomar: r };
  };
  const body = { EmpresaCodigo: 'EMPRE01', TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 100, Precio: 100 }], Cliente: '9999' };
  const tabla = { empresa: 'Formas Publicitarias SA', cliente: 'Cliente de prueba', comprobante: 'Factura A', neto: 10000, iva: 2100, percepcion: 0, total: 12100 };
  const controles = ['Cliente con facturas previas: A, como la última', 'Pedido entero, renglón por renglón', 'Percepción CABA 0 % del padrón'];

  // 1) Caso normal: queda aprobada sola y el agente la emite en la misma corrida.
  const a = await nuevoPedido('PDV Directa', 10000);
  assert.equal(a.tomar.emision_directa.activa, true);
  let r = (await mcp('facturacion_proponer', { id: a.id, tabla, body, directa: true, controles })).structuredContent;
  assert.equal(r.directa, true, JSON.stringify(r));
  assert.equal(r.estado, 'aprobada');
  assert.equal(r.aprobada.directa, true);
  assert.equal((await mcp('facturacion_emitiendo', { id: a.id, body: { ...body, NumeroComprobante: 'A-00006-00000001' }, factura_ie: `FC DIR-${RUN} 1` })).structuredContent.estado, 'emitiendo');
  r = (await mcp('facturacion_resultado', { id: a.id, estado: 'emitida', numero: 'A-00006-00000001', cae: '86400000000002', total: 12100 })).structuredContent;
  assert.equal(r.estado, 'emitida');
  assert.equal(r.directa, true);
  // Quien la pidió (acá, el administrador) se entera en una línea; a quien aprueba no le queda nada pendiente (15/12/2026).
  const avisos = (await api('GET', '/notificaciones')).data.items.filter((n) => n.kind === 'facturacion' && n.record_id === a.pedido.id);
  assert.deepEqual(avisos.map((n) => n.texto), ['Emitida A-00006-00000001 · $ 12.100']);

  // 2) Sin controles, con avisos o con cambios de ficha: va a aprobación con el motivo.
  const b = await nuevoPedido('PDV Avisos', 10000);
  r = (await mcp('facturacion_proponer', { id: b.id, tabla, body, directa: true, controles, avisos: ['Cliente nuevo'] })).structuredContent;
  assert.equal(r.directa, false);
  assert.equal(r.estado, 'para_aprobar');
  assert.match(r.motivo, /avisos/);
  assert.match(r.propuesta.no_directa, /avisos/);
  // Con nivel (15/12/2026): una nota para saber y un ajuste de ficha según ARCA no frenan; un cambio de ficha cualquiera sí.
  const b2 = await nuevoPedido('PDV Notas', 10000);
  r = (await mcp('facturacion_proponer', { id: b2.id, tabla, body, directa: true, controles,
    avisos: [{ nivel: 'info', texto: 'Cliente nuevo del Shop: verificado en ARCA (RI, no FCE)' }],
    cambios_ficha: [{ tipo: 'arca', texto: 'Razón social según ARCA' }] })).structuredContent;
  assert.equal(r.directa, true, JSON.stringify(r.motivo));
  assert.deepEqual(r.propuesta.notas, ['Cliente nuevo del Shop: verificado en ARCA (RI, no FCE)']);
  assert.deepEqual(r.propuesta.cambios_arca, ['Razón social según ARCA']);
  assert.deepEqual(r.propuesta.avisos, []);
  await mcp('facturacion_resultado', { id: b2.id, estado: 'error', detalle: 'Prueba' });
  await api('POST', `/facturaciones/${b2.id}/cancelar`, {});
  const b3 = await nuevoPedido('PDV Ficha', 10000);
  r = (await mcp('facturacion_proponer', { id: b3.id, tabla, body, directa: true, controles,
    avisos: [{ nivel: 'frena', texto: '¿Duplicado de otro pedido?' }], cambios_ficha: [{ tipo: 'arca', texto: 'Domicilio fiscal' }] })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /avisos/);
  const b4 = await nuevoPedido('PDV Ficha2', 10000);
  r = (await mcp('facturacion_proponer', { id: b4.id, tabla, body, directa: true, controles, cambios_ficha: ['Pasar a monotributo'] })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /ficha/);

  // 3) El neto supera lo que falta facturar del pedido (según Finnegans): aprobación.
  const c = await nuevoPedido('PDV Saldo', 5000);
  r = (await mcp('facturacion_proponer', { id: c.id, tabla, body, directa: true, controles })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /supera lo que falta facturar/);

  // 4) Sin el saldo de Finnegans, el Hub no puede controlarlo: aprobación.
  const d = await nuevoPedido('PDV SinSaldo', null);
  r = (await mcp('facturacion_proponer', { id: d.id, tabla, body, directa: true, controles })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /saldo por facturar/);

  // 5) Tope: por encima, aprobación.
  assert.equal((await api('PUT', '/facturacion/config', { tope_directa: 5000 })).data.tope_directa, 5000);
  const e = await nuevoPedido('PDV Tope', 10000);
  r = (await mcp('facturacion_proponer', { id: e.id, tabla, body, directa: true, controles })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /tope/);
  // FP DEMO (empresa 7, sin IVA y sin CAE): directo aunque pase el tope y aunque el Hub no tenga el saldo de Finnegans.
  const demo = await nuevoPedido('PDV Demo', null);
  r = (await mcp('facturacion_proponer', { id: demo.id, tabla: { ...tabla, empresa: 'FP DEMO', iva: 0, total: 10000 }, body: { ...body, EmpresaCodigo: '7' }, directa: true, controles })).structuredContent;
  assert.equal(r.directa, true, JSON.stringify(r.motivo));
  // Pero si Finnegans dice que falta menos, tampoco.
  const demo2 = await nuevoPedido('PDV Demo saldo', 5000);
  r = (await mcp('facturacion_proponer', { id: demo2.id, tabla: { ...tabla, iva: 0, total: 10000 }, body: { ...body, EmpresaCodigo: '7' }, directa: true, controles })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /supera lo que falta facturar/);
  assert.equal((await api('PUT', '/facturacion/config', { tope_directa: null })).data.tope_directa, null);

  // 6) Llave apagada: todo va a aprobación. Solo un superadmin la cambia.
  como(vend);
  assert.equal((await api('PUT', '/facturacion/config', { directa: false })).status, 403);
  como(null);
  assert.equal((await api('PUT', '/facturacion/config', { directa: false })).data.directa, false);
  const f = await nuevoPedido('PDV Apagada', 10000);
  assert.equal(f.tomar.emision_directa.activa, false);
  r = (await mcp('facturacion_proponer', { id: f.id, tabla, body, directa: true, controles })).structuredContent;
  assert.equal(r.directa, false);
  assert.match(r.motivo, /apagada/);
  assert.equal((await api('PUT', '/facturacion/config', { directa: true })).data.directa, true);

  // 7) Traba nueva: aprobación, y al aprobar «Resolver así la próxima vez» la guarda como conocida.
  const g = await nuevoPedido('PDV Traba', 10000);
  const titulo = `Traba de prueba ${RUN}`;
  r = (await mcp('facturacion_proponer', { id: g.id, tabla, body, traba_nueva: { titulo, detalle: 'Se resuelve así.' } })).structuredContent;
  assert.equal(r.estado, 'para_aprobar');
  assert.equal(r.propuesta.traba_nueva.titulo, titulo);
  const v = (await api('GET', `/records/order/${g.pedido.id}/facturacion`)).data;
  const ap = await api('POST', `/facturaciones/${g.id}/aprobar`, { huella: v.actual.huella, recordar_traba: 'Hacer tal cosa.' });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.aprobada.directa, false);
  let trabas = (await api('GET', '/facturacion/trabas')).data;
  const t = trabas.find((x) => x.titulo === titulo);
  assert.ok(t, 'quedó en la lista');
  assert.equal(t.como_resolver, 'Hacer tal cosa.');
  // El agente la recibe al tomar la próxima.
  const h = await nuevoPedido('PDV Conocida', 10000);
  assert.ok(h.tomar.trabas_conocidas.some((x) => x.titulo === titulo));

  // Trabas: la vendedora no las ve ni las carga; el agente las ve pero no las carga; quien aprueba sí (pantalla y conector).
  como(vend);
  assert.equal((await api('GET', '/facturacion/trabas')).status, 403);
  assert.equal((await api('POST', '/facturacion/trabas', { titulo: 'x', como_resolver: 'y' })).status, 403);
  assert.equal((await mcpVend('facturacion_trabas', { accion: 'listar' })).isError, true);
  como(null);
  assert.ok((await mcp('facturacion_trabas', { accion: 'listar' })).structuredContent.results.some((x) => x.titulo === titulo), 'el agente las ve');
  assert.equal((await mcp('facturacion_trabas', { accion: 'crear', titulo: 'x', como_resolver: 'y' })).isError, true, 'el agente no carga trabas');
  const principal = (await api('GET', '/users')).data.find((u) => u.principal);
  const mcpAdmin = mcpDe(await tokenDe(principal));
  const creada = (await mcpAdmin('facturacion_trabas', { accion: 'crear', titulo: `Otra ${RUN}`, como_resolver: 'Así.' }));
  assert.equal(creada.isError, undefined, JSON.stringify(creada));
  const id = creada.structuredContent.id;
  assert.equal((await api('PATCH', `/facturacion/trabas/${id}`, { activa: false })).data.activa, 0);
  trabas = (await api('GET', '/facturacion/trabas')).data;
  assert.ok(!trabas.some((x) => x.id === id), 'desactivada: el agente ya no la recibe');
  assert.ok((await api('GET', '/facturacion/trabas?todas=1')).data.some((x) => x.id === id));
});
