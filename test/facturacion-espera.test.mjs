// Facturas «en espera» de algo de afuera (15/12/2026; facturacion.ts, docs/FACTURACION.md): el agente deja la solicitud esperando
// un bloqueo (por ejemplo, una factura anterior sin CAE) en vez de cerrarla con error; la aprobación se guarda, varias
// solicitudes comparten el bloqueo y siguen solas cuando alguien lo marca resuelto. Y un error sin nada grabado no cierra la
// solicitud: queda con «Reintentar».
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

test('facturación: en espera de un bloqueo y error sin grabar que no cierra', async () => {
  como(null);
  const vend = (await api('POST', '/users', { email: `vend.esp.${RUN}@formas.ar`, name: `Eva ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const prod = (await api('POST', '/users', { email: `prod.esp.${RUN}@formas.ar`, name: `Pía ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.esp.${RUN}@formas.ar`, name: `Agente esp ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true, directa: false })).status, 200);
  const mcp = mcpDe(await tokenDe(agente));
  const mcpVend = mcpDe(await tokenDe(vend));
  const body = { EmpresaCodigo: 'EMPRE01', TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 10, Precio: 100 }], Cliente: '9998' };
  const tabla = { empresa: 'Formas Publicitarias SA', cliente: 'Cliente de prueba', comprobante: 'Factura A', neto: 1000, iva: 210, percepcion: 0, total: 1210 };
  // Pide la vendedora (desde Claude, como en la pantalla); el agente propone; aprueba el administrador principal.
  const nueva = async (nombre) => {
    const p = (await api('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, owner_id: vend.id } })).data;
    sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 5${String(Date.now()).slice(-6)}') WHERE id = ${Number(p.id)}`);
    assert.equal((await mcpVend('facturar_pedido', { accion: 'pedir', pedido: p.id })).isError, undefined);
    const id = (await api('GET', `/records/order/${p.id}/facturacion`)).data.actual.id;
    await mcp('facturacion_tomar', { id });
    const prop = (await mcp('facturacion_proponer', { id, tabla, body })).structuredContent;
    assert.equal((await api('POST', `/facturaciones/${id}/aprobar`, { huella: prop.huella })).status, 200);
    assert.equal((await mcp('facturacion_tomar', { id })).structuredContent.accion, 'emitir');
    return { pedido: p, id };
  };
  const a = await nueva('PDV Espera A');
  const b = await nueva('PDV Espera B');

  // Falta el CAE de una factura anterior: la primera abre el bloqueo; la segunda lo reusa por la clave.
  const ea = (await mcp('facturacion_esperar', { id: a.id, titulo: 'Falta el CAE de la A-00006-00099999', clave: `A-00006-00099999-${RUN}`,
    responsable: 'Administración', detalle: 'La factura anterior del talonario no tiene CAE: hasta que lo tenga, ARCA rechaza las siguientes.' })).structuredContent;
  assert.equal(ea.bloqueo.nuevo, true);
  assert.equal(ea.estado, 'aprobada', 'sigue aprobada');
  const eb = (await mcp('facturacion_esperar', { id: b.id, clave: `A-00006-00099999-${RUN}`, titulo: 'Otro título' })).structuredContent;
  assert.equal(eb.bloqueo.id, ea.bloqueo.id, 'mismo bloqueo');
  assert.equal(eb.bloqueo.nuevo, false);
  // En espera: el agente no la ve como pendiente, y tomarla no hace nada.
  const pend = (await mcp('facturacion_pendientes')).structuredContent.results;
  assert.ok(!pend.some((p) => p.id === a.id || p.id === b.id));
  assert.ok(pend.some((p) => p.accion === 'revisar_bloqueo' && p.bloqueo_id === ea.bloqueo.id && p.esperando === 2));
  assert.equal((await mcp('facturacion_tomar', { id: a.id })).structuredContent.accion, 'nada');
  // El recuadro dice qué falta y quién lo resuelve.
  const v = (await api('GET', `/records/order/${a.pedido.id}/facturacion`)).data.actual;
  assert.equal(v.en_espera.titulo, 'Falta el CAE de la A-00006-00099999');
  assert.equal(v.en_espera.responsable, 'Administración');
  // Un solo aviso a quien aprueba por el bloqueo; a la vendedora, el de cada pedido.
  const notif = (await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.kind === 'facturacion' && [a.pedido.id, b.pedido.id].includes(n.record_id) && !n.leido_at);
  assert.deepEqual(notif.map((n) => n.texto), ['En espera: Falta el CAE de la A-00006-00099999']);
  como(vend);
  assert.equal((await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.kind === 'facturacion' && n.texto.startsWith('En espera')).length, 2);

  // Quién lo ve y lo resuelve: no la vendedora ni Producción (ni desde Claude); sí quien aprueba.
  assert.equal((await api('GET', '/facturacion/bloqueos')).status, 403);
  assert.equal((await mcpVend('facturacion_bloqueos', { accion: 'resolver', bloqueo_id: ea.bloqueo.id })).isError, true);
  como(prod);
  assert.equal((await api('POST', `/facturacion/bloqueos/${ea.bloqueo.id}/resolver`, {})).status, 403);
  como(null);
  const lista = (await api('GET', '/facturacion/bloqueos')).data;
  assert.deepEqual(lista.find((x) => x.id === ea.bloqueo.id).esperando.map((e) => e.id).sort(), [a.id, b.id].sort());
  const res = (await api('POST', `/facturacion/bloqueos/${ea.bloqueo.id}/resolver`, { como: 'Administración pidió el CAE' })).data;
  assert.equal(res.siguen, 2);
  // Siguen solas, aprobadas: el agente las emite sin pedir nada de nuevo.
  assert.equal((await mcp('facturacion_tomar', { id: a.id })).structuredContent.accion, 'emitir');
  assert.equal((await api('GET', `/records/order/${b.pedido.id}/facturacion`)).data.actual.en_espera, null);
  como(vend);
  assert.ok((await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.kind === 'facturacion' && [a.pedido.id, b.pedido.id].includes(n.record_id)).every((n) => n.leido_at),
    'resuelto: el aviso de espera queda leído');
  como(null);

  // Un error sin nada grabado no cierra: queda con «Reintentar» y la aprobación guardada.
  const err = (await mcp('facturacion_resultado', { id: a.id, estado: 'error', detalle: 'Finnegans no respondió.', resumen: 'Finnegans no respondió: reintentá más tarde' })).structuredContent;
  assert.equal(err.estado, 'con_preguntas');
  assert.equal(err.pregunta.error, true);
  assert.equal(err.aprobada.por != null, true, 'la aprobación sigue');
  assert.equal((await api('POST', `/facturaciones/${err.id}/responder`, { texto: 'Ya está resuelto: reintentá' })).data.estado, 'solicitada');
  // Grabando, sin decir que no se grabó nada: se cierra con error como siempre.
  await mcp('facturacion_tomar', { id: b.id });
  assert.equal((await mcp('facturacion_emitiendo', { id: b.id, body, factura_ie: `FC ESP-${RUN} 1` })).structuredContent.estado, 'emitiendo');
  assert.equal((await mcp('facturacion_esperar', { id: b.id, bloqueo_id: ea.bloqueo.id })).isError, true, 'emitiendo y sin grabado: false, no');
  assert.equal((await mcp('facturacion_resultado', { id: b.id, estado: 'error', detalle: 'Quedó a medias en Finnegans.' })).structuredContent.estado, 'error');
});
