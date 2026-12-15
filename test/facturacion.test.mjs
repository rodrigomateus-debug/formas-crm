// Facturar un pedido desde el Hub con un agente (facturacion.ts, docs/FACTURACION.md): pedir, que el agente pregunte y proponga
// por el MCP, aprobar en la pantalla (con la huella) y emitir. Permisos por perfil y el interruptor de Configuración.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body, headers = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const como = (u) => { asUser = u?.email ?? u ?? null; };
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const canonico = (v) => (Array.isArray(v) ? `[${v.map(canonico).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
const huella = (b) => createHash('sha256').update(canonico(b)).digest('hex');
// La huella de lo aprobado (15/12/2026): sin número, identificación ni fecha, con el mes de la fecha.
const huellaAprobable = (b) => {
  const { NumeroComprobante: _n, IdentificacionExterna: _i, Fecha: _f, FechaComprobante: _fc, ...resto } = b;
  return huella({ ...resto, _mes: String(b.FechaComprobante ?? b.Fecha ?? '').slice(0, 7) || null });
};

after(async () => { como(null); await api('PUT', '/facturacion/config', { activa: false }); });

test('facturación desde el Hub: pedir, preguntar, proponer, aprobar y emitir', async () => {
  como(null);
  const bo = (await api('POST', '/users', { email: `bo.fact.${RUN}@formas.ar`, name: `Carmen ${RUN}`, perfiles: ['backoffice'], role: 'member' })).data;
  const vend = (await api('POST', '/users', { email: `vend.fact.${RUN}@formas.ar`, name: `Mili ${RUN}`, profile: 'comercial', role: 'member' })).data;
  const prod = (await api('POST', '/users', { email: `prod.fact.${RUN}@formas.ar`, name: `Sole ${RUN}`, profile: 'produccion', role: 'member' })).data;
  const agente = (await api('POST', '/users', { email: `agente.fact.${RUN}@formas.ar`, name: `Agente ${RUN}`, profile: 'comercial', role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${bo.id}`, { ve_usuarios: [vend.id] })).status, 200);
  // Otra back office de la misma vendedora, que no pidió la factura: igual se entera cuando sale.
  const bo2 = (await api('POST', '/users', { email: `bo2.fact.${RUN}@formas.ar`, name: `Paula ${RUN}`, perfiles: ['backoffice'], role: 'member' })).data;
  assert.equal((await api('PATCH', `/users/${bo2.id}`, { ve_usuarios: [vend.id] })).status, 200);
  assert.equal((await api('PATCH', `/users/${agente.id}`, { agente_facturacion: true })).status, 200);
  // Solo un superadmin marca quién aprueba.
  como(bo);
  assert.equal((await api('PATCH', `/users/${bo.id}`, { aprueba_facturas: true })).status, 403);
  como(null);

  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Fact ${RUN}`, owner_id: vend.id } })).data;
  const sinPedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Sin ${RUN}`, owner_id: vend.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 9${RUN.length}${String(Date.now()).slice(-5)}') WHERE id = ${Number(pedido.id)}`);

  // Apagado: no aparece y no se puede pedir.
  assert.equal((await api('PUT', '/facturacion/config', { activa: false })).status, 200);
  let v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.activa, false);
  assert.equal(v.puede_pedir, false);
  assert.equal((await api('POST', `/records/order/${pedido.id}/facturacion`, {})).status, 403);
  // Solo un superadmin lo prende.
  como(bo);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).status, 403);
  como(null);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).data.activa, true);

  // Sin pedido de Finnegans, no, y el recuadro dice por qué.
  assert.equal((await api('GET', `/records/order/${sinPedido.id}/facturacion`)).data.puede_pedir, false);
  assert.match((await api('GET', `/records/order/${sinPedido.id}/facturacion`)).data.motivo_no_pide, /pedido de Finnegans/);
  assert.equal((await api('POST', `/records/order/${sinPedido.id}/facturacion`, {})).status, 400);

  // La vendedora puede pedir la factura de su pedido (07/12/2026), pero no la de un pedido sin propietario ni aprobarla.
  // Producción ve el recuadro y no pide.
  const sinDueno = (await api('POST', '/records/order', { props: { hs_order_name: `PDV SinDueno ${RUN}` } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 8${String(Date.now()).slice(-5)}') WHERE id = ${Number(sinDueno.id)}`);
  como(vend);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.puede_pedir, true, 'la vendedora pide la de su pedido');
  assert.equal(v.puede_aprobar, false);
  const deSinDueno = await api('POST', `/records/order/${sinDueno.id}/facturacion`, {});
  assert.ok([403, 404].includes(deSinDueno.status), `sin propietario no: ${deSinDueno.status}`);
  como(prod);
  assert.equal((await api('GET', `/records/order/${pedido.id}/facturacion`)).status, 200);
  assert.equal((await api('POST', `/records/order/${pedido.id}/facturacion`, {})).status, 403);

  // El back office de la vendedora la pide.
  como(bo);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.puede_pedir, true);
  assert.equal(v.puede_aprobar, false);
  const pedida = await api('POST', `/records/order/${pedido.id}/facturacion`, { nota: 'Parcial: 200 unidades' });
  assert.equal(pedida.status, 201, JSON.stringify(pedida.data));
  const id = pedida.data.id;
  assert.equal(pedida.data.estado, 'solicitada');
  assert.equal((await api('POST', `/records/order/${pedido.id}/facturacion`, {})).status, 409, 'una sola abierta por pedido');

  // El agente, por el MCP.
  como(null);
  const tokenDe = async (u) => (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const mcpDe = (tok) => async (name, args = {}) => {
    const res = await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    return (await res.json()).result;
  };
  const tokAgente = await tokenDe(agente);
  const mcp = mcpDe(tokAgente);
  // Otro usuario cualquiera no trabaja solicitudes.
  assert.equal((await mcpDe(await tokenDe(vend))('facturacion_tomar', { id })).isError, true);
  // La vendedora también pide desde el conector, con los mismos permisos que en la pantalla.
  const mcpVend = mcpDe(await tokenDe(vend));
  const suyo = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Vend ${RUN}`, owner_id: vend.id } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 7${String(Date.now()).slice(-5)}') WHERE id = ${Number(suyo.id)}`);
  const porClaude = await mcpVend('facturar_pedido', { accion: 'pedir', pedido: suyo.id, nota: 'Desde Claude' });
  assert.equal(porClaude.isError, undefined, JSON.stringify(porClaude));
  assert.equal((await mcpVend('facturar_pedido', { accion: 'pedir', pedido: sinDueno.id })).isError, true, 'sin propietario: no');
  como(null);
  const deVend = (await api('GET', `/records/order/${suyo.id}/facturacion`)).data.actual;
  assert.equal(deVend.solicitada_por.id, vend.id);
  assert.equal((await api('POST', `/facturaciones/${deVend.id}/cancelar`, { texto: 'prueba' })).data.estado, 'cancelada');

  const pend = (await mcp('facturacion_pendientes')).structuredContent.results;
  assert.ok(pend.some((p) => p.id === id && p.accion === 'revisar'));
  let r = (await mcp('facturacion_tomar', { id, sesion: 'https://claude.ai/code/session_prueba' })).structuredContent;
  assert.equal(r.accion, 'revisar');
  assert.equal(r.solicitud.estado, 'en_revision');
  assert.equal(r.solicitud.nota, 'Parcial: 200 unidades');
  assert.match(r.pedido.propiedades.pedido_finnegans, /PEDVTASTP/);
  // Tomada hace menos de 30 minutos: otro agente no la toma.
  assert.equal((await mcp('facturacion_tomar', { id })).isError, true);
  assert.equal((await mcp('facturacion_mensaje', { id, texto: 'El cliente es RI en ARCA.' })).isError, undefined);
  // Antes de proponer no se puede marcar como emitiendo.
  assert.equal((await mcp('facturacion_emitiendo', { id, huella: 'x', factura_ie: 'FC X 1' })).isError, true);

  const preg = (await mcp('facturacion_preguntar', { id, texto: '¿Con fecha de este mes o del anterior?', opciones: ['Este mes', 'Mes anterior'] })).structuredContent;
  assert.equal(preg.estado, 'con_preguntas');
  // Le llega a quien la pidió y a quien aprueba (el administrador principal).
  como(bo);
  assert.ok((await api('GET', '/notificaciones')).data.items.some((n) => n.kind === 'facturacion' && n.record_id === pedido.id && /pregunta/.test(n.texto)));
  como(null);
  // Un solo aviso por pedido (pedir no avisó; la pregunta es lo único), en una línea: la pregunta en sí, no el párrafo.
  const deFact = async () => (await api('GET', '/notificaciones?limite=100')).data.items.filter((n) => n.kind === 'facturacion' && n.record_id === pedido.id);
  let mios = await deFact();
  assert.equal(mios.length, 1, 'un solo aviso de facturación por pedido');
  assert.equal(mios[0].texto, 'Te pregunta: ¿Con fecha de este mes o del anterior?');
  assert.equal(mios[0].leido_at, null);
  // Producción no contesta (no la pidió ni puede pedirla); el back office sí.
  como(prod);
  assert.equal((await api('POST', `/facturaciones/${id}/responder`, { texto: 'Este mes' })).status, 403);
  como(bo);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.deepEqual(v.actual.pregunta.opciones, ['Este mes', 'Mes anterior']);
  assert.equal((await api('POST', `/facturaciones/${id}/responder`, { texto: 'Este mes' })).data.estado, 'solicitada');
  como(null);
  assert.ok((await deFact()).every((n) => n.leido_at), 'contestada: el aviso de la pregunta queda leído para todos');
  como(bo);

  // El agente vuelve, lee la respuesta y propone.
  r = (await mcp('facturacion_tomar', { id })).structuredContent;
  assert.equal(r.accion, 'revisar');
  assert.ok(r.solicitud.eventos.some((e) => e.tipo === 'respuesta' && e.texto === 'Este mes'));
  const body = { EmpresaCodigo: 'EMPRE01', TransaccionSubtipoCodigo: 'FCVTAELECT', Productos: [{ ProductoCodigo: 'X', Cantidad: 200, Precio: 100 }], Cliente: '2898',
    NumeroComprobante: 'A-00006-00010998' };
  const { NumeroComprobante: _n, ...sinNumero } = body;
  const tabla = { empresa: 'Formas Publicitarias SA', cliente: 'LABORATORIO CETUS SRL', comprobante: 'Factura A', items: [{ producto: 'X', cantidad: 200, precio: 100, subtotal: 20000 }],
    neto: 20000, iva: 4200, percepcion: 0, total: 24200 };
  assert.equal((await mcp('facturacion_proponer', { id, tabla })).isError, true, 'sin body no');
  const prop = (await mcp('facturacion_proponer', { id, tabla, body, avisos: ['Cliente nuevo'], cambios_ficha: ['Razón social según ARCA'] })).structuredContent;
  assert.equal(prop.estado, 'para_aprobar');
  assert.equal(prop.huella, huellaAprobable(sinNumero), 'la huella es el SHA-256 del JSON canónico, sin el número de comprobante');
  como(null);
  mios = await deFact();
  assert.equal(mios.length, 1, 'la propuesta reemplaza al aviso de la pregunta');
  assert.equal(mios[0].texto, 'Lista para aprobar · FC A · $ 24.200');
  assert.equal(mios[0].leido_at, null);

  // Aprobar: no el back office (ni desde su Claude), no el agente, no una integración (aunque sea del administrador principal),
  // no con una huella vieja ni sin huella; sí el administrador principal, en la pantalla o desde su Claude (15/12/2026).
  const mcpBo = mcpDe(await tokenDe(bo));
  como(bo);
  assert.equal((await api('POST', `/facturaciones/${id}/aprobar`, { huella: prop.huella })).status, 403);
  como(null);
  assert.equal((await mcpBo('facturar_pedido', { accion: 'aprobar', solicitud: id, huella: prop.huella })).isError, true);
  assert.equal((await mcp('facturar_pedido', { accion: 'aprobar', solicitud: id, huella: prop.huella })).isError, true, 'el agente no aprueba');
  const principal = (await api('GET', '/users')).data.find((u) => u.principal);
  const integracion = (await api('POST', '/tokens', { name: `Zapier ${RUN}`, source: 'api', user_id: principal.id })).data.token;
  const conToken = await fetch(`${BASE}/api/facturaciones/${id}/aprobar`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${integracion}` },
    body: JSON.stringify({ huella: prop.huella }) });
  assert.equal(conToken.status, 403);
  const mcpPrincipal = mcpDe(await tokenDe(principal));
  assert.equal((await mcpPrincipal('facturar_pedido', { accion: 'aprobar', solicitud: id })).isError, true, 'sin huella no');
  assert.equal((await mcpPrincipal('facturar_pedido', { accion: 'aprobar', solicitud: id, huella: 'otra' })).isError, true, 'huella vieja no');
  assert.equal((await api('POST', `/facturaciones/${id}/aprobar`, { huella: 'otra' })).status, 409);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.puede_aprobar, true);
  assert.equal(v.actual.propuesta.tabla.total, 24200);
  const ap = await api('POST', `/facturaciones/${id}/aprobar`, { huella: v.actual.huella, enviar_mail: false });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.estado, 'aprobada');
  assert.equal(ap.data.aprobada.enviar_mail, false);

  // Emitir: el agente toma, confirma la huella antes del POST y cierra con el resultado.
  r = (await mcp('facturacion_tomar', { id })).structuredContent;
  assert.equal(r.accion, 'emitir');
  assert.equal(r.aprobada_huella, prop.huella);
  assert.equal((await mcp('facturacion_emitiendo', { id, huella: huella({ ...body, Cliente: 'otro' }), factura_ie: 'FC X 1' })).isError, true, 'otra huella: no se graba');
  assert.equal((await mcp('facturacion_emitiendo', { id, body: { ...body, Cliente: 'otro' }, factura_ie: 'FC X 1' })).isError, true, 'otro body: no se graba');
  // Otro número de comprobante (otra factura se ganó el aprobado): la aprobación sigue valiendo.
  assert.equal((await mcp('facturacion_emitiendo', { id, body: { ...body, NumeroComprobante: 'A-00006-00010999' }, factura_ie: `FC PEDVTASTP-${RUN} 1` })).structuredContent.estado, 'emitiendo');
  // Grabando no se cancela.
  como(bo);
  assert.equal((await api('POST', `/facturaciones/${id}/cancelar`, {})).status, 409);
  // Si la sesión se corta, la siguiente retoma por el GET.
  assert.equal((await mcp('facturacion_tomar', { id })).structuredContent.accion, 'retomar_emision');
  const fin = (await mcp('facturacion_resultado', { id, estado: 'emitida', numero: 'A-00006-00010999', documento: 'FCVTAELECT - 9999', cae: '86400000000001',
    cae_vto: '2026-12-13', total: 24200, razon_social: 'LABORATORIO CETUS SRL' })).structuredContent;
  assert.equal(fin.estado, 'emitida');
  assert.equal(fin.factura.numero, 'A-00006-00010999');
  // El agente informa el mail (antes de eso, el recuadro dice que todavía no lo informó).
  assert.equal(fin.mail, null);
  assert.equal((await mcp('facturacion_mail', { id, enviado: true, texto: 'a la vendedora y a cobranzas, con el PDF' })).isError, undefined);
  // La factura queda en el pedido.
  como(null);
  const files = (await api('GET', `/records/order/${pedido.id}/files`)).data;
  assert.ok(files.some((f) => f.kind === 'factura' && f.meta.numero === 'A-00006-00010999' && f.meta.cae === '86400000000001'));
  assert.equal((await api('GET', `/records/order/${pedido.id}`)).data.record.props.factura_numero, 'A-00006-00010999');
  como(bo);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.actual.estado, 'emitida');
  // Ya facturado (factura adjunta y nada por facturar): no se pide otra. Si Finnegans dice que falta una parte, sí.
  assert.equal(v.puede_pedir, false, 'ya facturado: sin botón Facturar');
  assert.ok((await api('GET', '/notificaciones')).data.items.some((n) => n.kind === 'facturacion' && n.texto === 'Emitida A-00006-00010999 · $ 24.200'));
  como(null);
  assert.ok((await deFact()).every((n) => n.leido_at), 'aprobada y emitida: a quien aprueba no le queda nada pendiente');
  como(bo);
  // La vendedora y su otra back office reciben «Ya está facturado» con el número; quien la pidió ya tiene el aviso de arriba.
  for (const u of [vend, bo2]) {
    como(u);
    const n = (await api('GET', '/notificaciones')).data.items.find((x) => x.kind === 'facturado' && x.record_id === pedido.id);
    assert.ok(n, `aviso de facturado para ${u.email}`);
    assert.match(n.texto, /A-00006-00010999/);
  }
  como(bo);
  assert.ok(!(await api('GET', '/notificaciones')).data.items.some((x) => x.kind === 'facturado' && x.record_id === pedido.id), 'quien la pidió no recibe dos avisos');
  sql(`UPDATE records SET props = json_set(props, '$.importe_por_facturar', 5000) WHERE id = ${Number(pedido.id)}`);
  assert.equal((await api('GET', `/records/order/${pedido.id}/facturacion`)).data.puede_pedir, true, 'se puede pedir otra (por ejemplo, una parcial más)');
  assert.deepEqual((({ enviado, texto }) => ({ enviado, texto }))((await api('GET', `/records/order/${pedido.id}/facturacion`)).data.actual.mail),
    { enviado: true, texto: 'a la vendedora y a cobranzas, con el PDF' });
  // Finnegans todavía no se enteró (dice que falta todo), pero lo emitido desde el Hub cubre el total: no deja pedir otra
  // (07/12/2026: pasó con un pedido real un rato después de emitir). Si el pedido es más grande que lo emitido, sí.
  sql(`UPDATE records SET props = json_set(props, '$.importe_por_facturar', 20000, '$.hs_total_price', 20000) WHERE id = ${Number(pedido.id)}`);
  assert.equal((await api('GET', `/records/order/${pedido.id}/facturacion`)).data.puede_pedir, false, 'lo emitido desde el Hub cubre el total');
  sql(`UPDATE records SET props = json_set(props, '$.importe_por_facturar', 5000, '$.hs_total_price', 25000) WHERE id = ${Number(pedido.id)}`);
  assert.equal((await api('GET', `/records/order/${pedido.id}/facturacion`)).data.puede_pedir, true, 'falta una parte');

  // Otra: se cancela antes de emitir.
  const otra = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data;
  assert.equal((await api('POST', `/facturaciones/${otra.id}/cancelar`, { texto: 'Me equivoqué' })).data.estado, 'cancelada');
  assert.equal((await mcp('facturacion_tomar', { id: otra.id })).structuredContent.accion, 'nada');

  // La aprobación no se pierde (15/12/2026): ni por el día de la fecha, ni por el tiempo, ni por una pregunta.
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const dia1 = `${hoy.slice(0, 7)}-01`;
  const conFecha = (fecha, extra = {}) => ({ ...body, Fecha: fecha, FechaComprobante: fecha, IdentificacionExterna: `FC Y ${fecha}`, ...extra });
  const tercera = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data;
  await mcp('facturacion_tomar', { id: tercera.id });
  const p3 = (await mcp('facturacion_proponer', { id: tercera.id, tabla, body: conFecha(dia1) })).structuredContent;
  como(null);
  assert.equal((await api('POST', `/facturaciones/${tercera.id}/aprobar`, { huella: p3.huella })).status, 200);
  // Aprobada hace días: ya no vence.
  sql(`UPDATE facturaciones SET aprobada_at = '${dia1}T12:00:00.000Z' WHERE id = ${Number(tercera.id)}`);
  r = (await mcp('facturacion_tomar', { id: tercera.id })).structuredContent;
  assert.equal(r.accion, 'emitir', 'la aprobación no vence a las 24 horas');
  // El agente pregunta algo estando aprobada: la aprobación no se borra.
  assert.equal((await mcp('facturacion_preguntar', { id: tercera.id, texto: '¿Va con mail?' })).structuredContent.estado, 'con_preguntas');
  assert.equal((await api('POST', `/facturaciones/${tercera.id}/responder`, { texto: 'Sí' })).data.estado, 'solicitada');
  await mcp('facturacion_tomar', { id: tercera.id });
  // Vuelve a proponer lo mismo con la fecha de hoy y otro número: sigue aprobada, sin pedir de nuevo.
  const misma = (await mcp('facturacion_proponer', { id: tercera.id, tabla, body: conFecha(hoy, { NumeroComprobante: 'A-00006-00011000' }) })).structuredContent;
  assert.equal(misma.estado, 'aprobada', 'cambió solo la fecha del mismo mes y el número: sigue aprobada');
  assert.equal(misma.sigue_aprobada, true);
  // Al grabar: con fecha futura no; con otro cliente no; con la de hoy sí.
  const manana = new Date(Date.parse(hoy) + 86_400_000).toISOString().slice(0, 10);
  if (manana.slice(0, 7) === hoy.slice(0, 7)) {
    assert.equal((await mcp('facturacion_emitiendo', { id: tercera.id, body: conFecha(manana), factura_ie: 'FC Y 1' })).isError, true, 'fecha futura: no se graba');
  }
  assert.equal((await mcp('facturacion_emitiendo', { id: tercera.id, body: conFecha(hoy, { Cliente: 'otro' }), factura_ie: 'FC Y 1' })).isError, true);
  assert.equal((await mcp('facturacion_emitiendo', { id: tercera.id, body: conFecha(dia1), factura_ie: 'FC Y 1' })).structuredContent.estado, 'emitiendo',
    'la fecha del mismo mes no cambia lo aprobado');
  sql(`UPDATE facturaciones SET estado = 'aprobada' WHERE id = ${Number(tercera.id)}`);
  // Otro mes sí cambia lo aprobado: hay que proponer y aprobar de nuevo.
  const otroMes = new Date(Date.parse(dia1) - 86_400_000).toISOString().slice(0, 10);
  assert.equal((await mcp('facturacion_emitiendo', { id: tercera.id, body: conFecha(otroMes), factura_ie: 'FC Y 1' })).isError, true, 'otro mes: no se graba');
  assert.equal((await mcp('facturacion_proponer', { id: tercera.id, tabla, body: conFecha(otroMes) })).structuredContent.estado, 'para_aprobar');
  // El agente puede cerrar con error.
  await api('POST', `/facturaciones/${tercera.id}/cancelar`, {});

  // Apagado, el agente no toma nada.
  como(bo);
  const cuarta = (await api('POST', `/records/order/${pedido.id}/facturacion`, {})).data;
  como(null);
  await api('PUT', '/facturacion/config', { activa: false });
  assert.equal((await mcp('facturacion_tomar', { id: cuarta.id })).isError, true);
  await api('PUT', '/facturacion/config', { activa: true });
  await mcp('facturacion_tomar', { id: cuarta.id });
  const err = (await mcp('facturacion_resultado', { id: cuarta.id, estado: 'error', detalle: 'El pedido ya estaba facturado (Finalizado).' })).structuredContent;
  // Sin nada grabado, el error no cierra la solicitud (15/12/2026): queda con «Reintentar» (o se cancela).
  assert.equal(err.estado, 'con_preguntas');
  assert.equal(err.pregunta.error, true);
  assert.equal((await api('POST', `/facturaciones/${cuarta.id}/cancelar`, { texto: 'Ya estaba facturado' })).data.estado, 'cancelada');
});

test('facturación: un pedido ya facturado (factura adjunta y nada por facturar) no muestra Facturar ni deja pedir', async () => {
  como(null);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).data.activa, true);
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Facturado ${RUN}` } })).data;
  const id = Number(pedido.id);
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - 8${String(Date.now()).slice(-6)}') WHERE id = ${id}`);
  assert.equal((await api('GET', `/records/order/${id}/facturacion`)).data.puede_pedir, true);

  // Con la factura de Finnegans adjunta: sin botón y la API lo rechaza (el conector pasa por la misma ruta).
  sql(`INSERT INTO files (record_id, kind, name, mime, source, source_ref, meta) VALUES (${id}, 'factura', 'Factura prueba.pdf', 'application/pdf', 'finnegans', 'prueba-${RUN}', '{}')`);
  let v = (await api('GET', `/records/order/${id}/facturacion`)).data;
  assert.equal(v.puede_pedir, false);
  assert.equal(v.ya_facturado, true);
  assert.equal((await api('POST', `/records/order/${id}/facturacion`, {})).status, 409);

  // Factura parcial: si Finnegans dice que falta facturar una parte, se puede pedir la siguiente.
  sql(`UPDATE records SET props = json_set(props, '$.importe_por_facturar', 1000) WHERE id = ${id}`);
  v = (await api('GET', `/records/order/${id}/facturacion`)).data;
  assert.equal(v.puede_pedir, true);
  assert.equal(v.ya_facturado, false);
});

test('facturación: próxima tanda según el horario de Configuración y quién autoriza', async () => {
  como(null);
  assert.equal((await api('PUT', '/facturacion/config', { activa: true })).data.activa, true);
  // Horario por defecto: cada hora, lunes a viernes de 9 a 19 (hora de Argentina).
  let cfg = (await api('GET', '/facturacion/config')).data;
  assert.deepEqual(cfg.horario, { dias: [1, 2, 3, 4, 5], desde: 9, hasta: 19, minuto: 0 });
  // Validaciones y permisos: solo superadmin, con días y horas válidas.
  assert.equal((await api('PUT', '/facturacion/config', { horario: { dias: [], desde: 9, hasta: 19 } })).status, 400);
  assert.equal((await api('PUT', '/facturacion/config', { horario: { dias: [1], desde: 20, hasta: 9 } })).status, 400);
  const bo = (await api('POST', '/users', { email: `bo.tanda.${RUN}@formas.ar`, name: `Tanda ${RUN}`, perfiles: ['backoffice'], role: 'member' })).data;
  como(bo);
  assert.equal((await api('PUT', '/facturacion/config', { horario: { dias: [1], desde: 9, hasta: 9 } })).status, 403);
  como(null);
  // Todos los días, todas las horas, a los 30: la próxima es dentro de una hora como mucho, en el minuto 30.
  cfg = (await api('PUT', '/facturacion/config', { horario: { dias: [0, 1, 2, 3, 4, 5, 6], desde: 0, hasta: 23, minuto: 30 } })).data;
  assert.equal(cfg.horario.minuto, 30);
  const pedido = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Tanda ${RUN}` } })).data;
  let v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  const prox = new Date(v.agente.proxima);
  assert.equal(prox.getUTCMinutes(), 30);
  assert.ok(prox.getTime() > Date.now() && prox.getTime() - Date.now() <= 3600_000);
  assert.ok(Array.isArray(v.aprobadores) && v.aprobadores.length >= 1, 'el administrador principal aprueba siempre');
  // Apagado: sin próxima tanda.
  assert.equal((await api('PUT', '/facturacion/config', { activa: false })).status, 200);
  v = (await api('GET', `/records/order/${pedido.id}/facturacion`)).data;
  assert.equal(v.agente.activa, false);
  assert.equal(v.agente.proxima, null);
  // Vuelve al horario por defecto.
  assert.equal((await api('PUT', '/facturacion/config', { activa: true, horario: { dias: [1, 2, 3, 4, 5], desde: 9, hasta: 19, minuto: 0 } })).status, 200);
});
