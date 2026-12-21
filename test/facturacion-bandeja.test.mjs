// Bandeja «Facturación» (15/12/2026; facturacion.ts → bandeja, FacturacionBandeja.tsx): todas las facturas en curso con quién
// tiene la pelota, «Te toca» para quien mira, aprobar en lote las que no tienen nada que frene y el conector facturacion_bandeja.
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

after(async () => { como(null); await api('PUT', '/facturacion/config', { activa: false }); });

test('facturación: bandeja con la pelota, aprobar en lote y conector', async () => {
  como(null);
  const vend = (await api('POST', '/users', { email: `vend.band.${RUN}@formas.ar`, name: `Vera ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const otra = (await api('POST', '/users', { email: `otra.band.${RUN}@formas.ar`, name: `Olga ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.band.${RUN}@formas.ar`, name: `Agente band ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true, directa: false })).status, 200);
  const mcp = mcpDe(await tokenDe(agente));
  const mcpVend = mcpDe(await tokenDe(vend));
  const body = { EmpresaCodigo: 'EMPRE01', TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 10, Precio: 100 }], Cliente: '9997' };
  const tabla = { empresa: 'Formas Publicitarias SA', cliente: 'Cliente de prueba', comprobante: 'Factura A', neto: 1000, iva: 210, percepcion: 0, total: 1210 };
  const nueva = async (nombre) => {
    const p = (await api('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, owner_id: vend.id } })).data;
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 6${String(Date.now()).slice(-6)}') WHERE id = ${Number(p.id)}`);
    assert.equal((await mcpVend('facturar_pedido', { accion: 'pedir', pedido: p.id })).isError, undefined);
    const id = (await api('GET', `/records/order/${p.id}/facturacion`)).data.actual.id;
    await mcp('facturacion_tomar', { id });
    return { pedido: p, id };
  };
  const limpia = await nueva('PDV Bandeja limpia');
  const conAviso = await nueva('PDV Bandeja aviso');
  const conPregunta = await nueva('PDV Bandeja pregunta');
  const enCola = await nueva('PDV Bandeja cola');
  const pLimpia = (await mcp('facturacion_proponer', { id: limpia.id, tabla, body })).structuredContent;
  const pAviso = (await mcp('facturacion_proponer', { id: conAviso.id, tabla, body: { ...body, Cliente: '9996' }, avisos: ['Posible duplicado del PDV 1'] })).structuredContent;
  await mcp('facturacion_preguntar', { id: conPregunta.id, texto: '¿Va con la fecha de hoy?', titulo: 'Fecha de la factura' });
  sql(`UPDATE facturaciones SET estado = 'solicitada', tomada_at = NULL WHERE id = ${enCola.id}`);

  // Quien aprueba (el administrador principal): las tres le tocan; la de la cola, con el agente. Solo la limpia va en lote.
  const b = (await api('GET', '/facturacion/bandeja')).data;
  const de = (id) => b.items.find((i) => i.id === id);
  assert.equal(de(limpia.id).grupo, 'me_toca');
  assert.equal(de(limpia.id).pelota, 'Te toca aprobar');
  assert.equal(de(limpia.id).letra, 'FC A');
  assert.equal(de(limpia.id).total, 1210);
  assert.deepEqual(de(limpia.id).lote, { huella: pLimpia.huella });
  assert.equal(de(conAviso.id).lote, null);
  assert.equal(de(conAviso.id).con_alertas, true);
  assert.equal(de(conPregunta.id).grupo, 'me_toca');
  assert.equal(de(conPregunta.id).pelota, 'Te pregunta: ¿Va con la fecha de hoy?');
  assert.equal(de(enCola.id).grupo, 'agente');
  assert.ok(b.me_toca >= 3);
  assert.equal((await api('GET', '/facturacion/bandeja/cuantos')).data.me_toca, b.me_toca);

  // La vendedora: las suyas, esperando la aprobación; la pregunta le toca a ella. No aprueba en lote.
  como(vend);
  const bv = (await api('GET', '/facturacion/bandeja')).data;
  assert.equal(bv.items.find((i) => i.id === limpia.id).grupo, 'aprobacion');
  assert.match(bv.items.find((i) => i.id === limpia.id).pelota, /^Esperando la aprobación/);
  assert.equal(bv.items.find((i) => i.id === limpia.id).lote, null);
  assert.equal(bv.items.find((i) => i.id === conPregunta.id).grupo, 'me_toca');
  assert.equal(bv.puede_aprobar, false);
  assert.equal((await api('GET', '/facturacion/bandeja/cuantos')).data.me_toca, bv.me_toca);
  assert.equal((await api('POST', '/facturacion/aprobar-lote', { items: [{ id: limpia.id, huella: pLimpia.huella }] })).status, 403);
  // Desde Claude, lo mismo, filtrado por grupo.
  const mv = (await mcpVend('facturacion_bandeja', { grupo: 'me_toca' })).structuredContent;
  assert.deepEqual(mv.items.map((i) => i.id).filter((id) => [limpia.id, conAviso.id, conPregunta.id, enCola.id].includes(id)), [conPregunta.id]);
  // Otra vendedora no ve las de Vera.
  como(otra);
  assert.ok(!(await api('GET', '/facturacion/bandeja')).data.items.some((i) => i.id === limpia.id));

  assert.equal((await api('GET', '/facturacion/bandeja/cuantos')).data.me_toca, 0);

  // Aprobar en lote: la limpia sale; la que tiene un aviso no (hay que mirarla en el pedido).
  como(null);
  const r = (await api('POST', '/facturacion/aprobar-lote', { items: [{ id: limpia.id, huella: pLimpia.huella }, { id: conAviso.id, huella: pAviso.huella }] })).data;
  assert.equal(r.aprobadas, 1);
  assert.deepEqual(r.resultados.map((x) => x.ok), [true, false]);
  const despues = (await api('GET', '/facturacion/bandeja')).data.items;
  assert.equal(despues.find((i) => i.id === limpia.id).grupo, 'agente');
  assert.equal(despues.find((i) => i.id === limpia.id).pelota, 'Aprobada: el agente la emite');
  assert.equal(despues.find((i) => i.id === conAviso.id).grupo, 'me_toca');

  // La que tenía algo para mirar se aprueba desde el pedido o desde el Claude de quien aprueba (15/12/2026), a su nombre.
  const principal = (await api('GET', '/users')).data.find((u) => u.principal);
  const ok = (await mcpDe(await tokenDe(principal))('facturar_pedido', { accion: 'aprobar', solicitud: conAviso.id, huella: pAviso.huella, enviar_mail: false })).structuredContent;
  assert.equal(ok.estado, 'aprobada');
  assert.equal(ok.aprobada.por, principal.name);
  assert.equal(ok.aprobada.enviar_mail, false);

  // Un error queda en «Con error» hasta que se pide de nuevo ese pedido; después, ya no.
  sql(`UPDATE facturaciones SET estado = 'error', error = 'No se grabó nada en Finnegans.', cerrada_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ${enCola.id}`);
  assert.equal((await api('GET', '/facturacion/bandeja')).data.items.find((i) => i.id === enCola.id).grupo, 'error');
  assert.equal((await mcpVend('facturar_pedido', { accion: 'pedir', pedido: enCola.pedido.id })).isError, undefined);
  assert.ok(!(await api('GET', '/facturacion/bandeja')).data.items.some((i) => i.id === enCola.id), 'el error viejo ya no aparece');

  // Un error de un pedido que después se facturó (a mano, directo en Finnegans) ya no aparece (17/12/2026, caso 32087).
  sql(`UPDATE facturaciones SET estado = 'error', error = 'Quedó grabada sin número.', cerrada_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ${conPregunta.id}`);
  assert.equal((await api('GET', '/facturacion/bandeja')).data.items.find((i) => i.id === conPregunta.id).grupo, 'error');
  sql(`UPDATE records SET props = json_set(props, '$.importe_por_facturar', 0) WHERE id = ${Number(conPregunta.pedido.id)}`);
  assert.ok(!(await api('GET', '/facturacion/bandeja')).data.items.some((i) => i.id === conPregunta.id), 'facturado: el error ya no aparece');
});

test('facturación: «Emitidas» y «Todas» traen las facturas pasadas, también las hechas directo en Finnegans', async () => {
  como(null);
  const vend = (await api('POST', '/users', { email: `vend.hist.${RUN}@formas.ar`, name: `Hilda ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const otra = (await api('POST', '/users', { email: `otra.hist.${RUN}@formas.ar`, name: `Olivia ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const p = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Historial ${RUN}`, owner_id: vend.id } })).data;
  const ie = `FC PEDVTASTP-9${RUN} 1`;
  sql(`INSERT INTO files (record_id, kind, name, mime, source, source_ref, meta, created_at) VALUES (${Number(p.id)}, 'factura', 'Factura A-00006-00000001.pdf',
    'application/pdf', 'finnegans', '${ie}', '{"numero":"A-00006-00000001","fecha":"2026-03-10","total":1210}', '2026-03-10T15:00:00.000Z')`);
  const b = (await api('GET', '/facturacion/bandeja')).data;
  const f = b.items.find((i) => i.record_id === p.id);
  assert.ok(f, 'la factura vieja aparece');
  assert.equal(f.grupo, 'emitidas');
  assert.equal(f.origen, 'finnegans');
  assert.equal(f.factura, 'A-00006-00000001');
  assert.equal(f.fecha, '2026-03-10');
  assert.equal(f.total, 1210);
  assert.equal(b.cuantos.emitidas, b.emitidas.total);
  // Con fechas: entra si la fecha de la factura cae adentro.
  assert.ok((await api('GET', '/facturacion/bandeja?desde=2026-03-01&hasta=2026-03-31')).data.items.some((i) => i.record_id === p.id));
  assert.ok(!(await api('GET', '/facturacion/bandeja?desde=2026-04-01&hasta=2026-04-30')).data.items.some((i) => i.record_id === p.id));
  // El menú no carga el historial.
  assert.ok('me_toca' in (await api('GET', '/facturacion/bandeja/cuantos')).data);
  // La vendedora ve la de su pedido; otra vendedora, no.
  como(vend);
  assert.ok((await api('GET', '/facturacion/bandeja')).data.items.some((i) => i.record_id === p.id));
  como(otra);
  assert.ok(!(await api('GET', '/facturacion/bandeja')).data.items.some((i) => i.record_id === p.id));
  // Desde Claude, con fechas.
  como(null);
  const mv = (await mcpDe(await tokenDe(vend))('facturacion_bandeja', { grupo: 'emitidas', desde: '2026-03-10', hasta: '2026-03-10' })).structuredContent;
  assert.deepEqual(mv.items.filter((i) => i.record_id === p.id).map((i) => i.factura), ['A-00006-00000001']);
});
