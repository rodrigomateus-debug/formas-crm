// Factura emitida cuyo mail no salió (16/12/2026): la tarjeta corta muestra «Mail sin enviar» y quien puede intervenir en la
// facturación confirma que ya salió, en la pantalla o desde su Claude (facturar_pedido, accion mail_enviado).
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
const tokenDe = async (u) => { const prev = asUser; como(null); const t = (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token; asUser = prev; return t; };
const mcpDe = (tok) => async (name, args = {}) => {
  const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await res.json()).result;
};

after(async () => { como(null); await api('PUT', '/facturacion/config', { activa: false }); });

test('mail sin enviar: se confirma a mano y deja de figurar pendiente', async () => {
  como(null);
  const bo = (await api('POST', '/users', { email: `bo.mailp.${RUN}@formas.ar`, name: `Carmen ${RUN}`, perfiles: ['backoffice'], role: 'member' })).data;
  const vend = (await api('POST', '/users', { email: `vend.mailp.${RUN}@formas.ar`, name: `Mili ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const prod = (await api('POST', '/users', { email: `prod.mailp.${RUN}@formas.ar`, name: `Sole ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.mailp.${RUN}@formas.ar`, name: `Agente ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${bo.id}`, { ve_usuarios: [vend.id] })).status, 200);
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 200);
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV MailP ${RUN}`, owner_id: vend.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 6${String(Date.now()).slice(-5)}') WHERE id = ${Number(pedido.id)}`);

  como(bo);
  const id = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data.id;
  const mcp = mcpDe(await tokenDe(agente));
  await mcp('facturacion_tomar', { id });
  const body = { EmpresaCodigo: 'EMPRE01', TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 10, Precio: 100 }], Cliente: '1', NumeroComprobante: 'A-00006-00000001' };
  const prop = (await mcp('facturacion_proponer', { id, tabla: { comprobante: 'Factura A', total: 1210 }, body, avisos: ['Cliente nuevo'] })).structuredContent;
  if (prop.estado === 'para_aprobar') {
    como(null);
    assert.equal((await api('POST', `/facturaciones/${id}/aprobar`, { huella: prop.huella })).status, 200);
    await mcp('facturacion_tomar', { id });
  }
  await mcp('facturacion_emitiendo', { id, body, factura_ie: `FC MAILP-${RUN} 1` });
  assert.equal((await mcp('facturacion_resultado', { id, estado: 'emitida', numero: 'A-00006-00000001', cae: '86400000000009', cae_vto: '2026-12-30', total: 1210 })).structuredContent.estado, 'emitida');
  // Sin informe del agente todavía, igual se puede confirmar que salió.
  como(bo);
  assert.equal((await api('POST', `/facturaciones/${id}/mail-enviado`, {})).status, 200, 'sin informe del agente, igual se puede confirmar');
  // El agente informa que no salió (después de una confirmación, vuelve a quedar pendiente: lo último manda).
  assert.equal((await mcp('facturacion_mail', { id, enviado: false, texto: 'No se mandó: la corrida anterior se cortó. Falta mandar la factura.' })).isError, undefined);
  let v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.mail.enviado, false);
  assert.equal(v.puede_confirmar_mail, true, 'quien la pidió puede confirmar');

  // Producción ve el recuadro pero no confirma.
  como(prod);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.puede_confirmar_mail, false);
  assert.equal((await api('POST', `/facturaciones/${id}/mail-enviado`, {})).status, 403);

  // La vendedora del pedido, desde su Claude, con los mismos permisos.
  como(null);
  const mcpVend = mcpDe(await tokenDe(vend));
  const r = await mcpVend('facturar_pedido', { accion: 'mail_enviado', solicitud: id, texto: 'lo reenvié desde Finnegans' });
  assert.equal(r.isError, undefined, JSON.stringify(r));
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.mail.enviado, true);
  assert.equal(v.actual.mail.texto, 'Confirmado a mano: lo reenvié desde Finnegans');
  // Ya enviado: no se confirma dos veces.
  como(bo);
  assert.equal((await api('POST', `/facturaciones/${id}/mail-enviado`, {})).status, 409);
});
