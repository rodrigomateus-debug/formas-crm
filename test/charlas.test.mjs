// Charla semanal con la IA (src/worker/charlas.ts, docs/CHARLAS.md): la agenda con lo trabado de la vendedora, la conexión
// firmada de ElevenLabs, la transcripción, las propuestas de Claude (solo de lo de la agenda), aprobar con correcciones,
// descartar, aprobar todas, quién ve qué y el conector. ElevenLabs y Claude simulados en el puerto 8797
// (ELEVENLABS_API_URL y ANTHROPIC_BASE_URL de .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const st = {};
const el = { firmadas: [], conversaciones: new Map() };
const claude = { pedidos: [] };
let server;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/elevenlabs/')) {
      if (req.headers['xi-api-key'] !== 'prueba') { res.statusCode = 401; return res.end('{}'); }
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/elevenlabs/v1/convai/conversation/get-signed-url') {
        el.firmadas.push(u.searchParams.get('agent_id'));
        return res.end(JSON.stringify({ signed_url: `wss://simulado/${u.searchParams.get('agent_id')}` }));
      }
      const m = u.pathname.match(/^\/elevenlabs\/v1\/convai\/conversations\/([^/]+)$/);
      if (m && el.conversaciones.has(m[1])) return res.end(JSON.stringify(el.conversaciones.get(m[1])));
      res.statusCode = 404; return res.end('{}');
    }
    if (!req.url.startsWith('/anthropic/v1/messages')) { res.statusCode = 404; return res.end('{}'); }
    const p = JSON.parse(body);
    const datos = p.messages[0].content;
    claude.pedidos.push({ datos, system: p.system });
    const nuestro = datos.includes(`Cotización ${RUN}`);
    const out = nuestro ? {
      resumen: `Contó que el negocio Cotización ${RUN} se cierra la semana que viene y que ya llamó al cliente.`,
      propuestas: [
        { tipo: 'cierre', record_id: st.deal, tarea_id: null, stage_id: '', fecha: '2099-01-15', monto: null, texto: '', titulo: '', motivo: 'Dijo que cierra la semana que viene' },
        { tipo: 'etapa', record_id: st.deal, tarea_id: null, stage_id: st.etapa2, fecha: '', monto: null, texto: '', titulo: '', motivo: 'Ya mandó la propuesta' },
        { tipo: 'etapa', record_id: st.perdido, tarea_id: null, stage_id: st.perdida, fecha: '', monto: null, texto: '', titulo: '', motivo: 'Se lo ganó otro por precio',
          datos_etapa: [{ campo: 'motivo_de_cierre_perdido', valor: 'precio del producto' }, { campo: 'dealname', valor: 'no' }] },
        { tipo: 'tarea_hecha', record_id: null, tarea_id: st.tarea, stage_id: '', fecha: '', monto: null, texto: '', titulo: '', motivo: 'Ya llamó' },
        { tipo: 'nota', record_id: st.deal, tarea_id: null, stage_id: '', fecha: '', monto: null, texto: 'Prefieren botellas negras', titulo: '', motivo: 'Lo dijo' },
        { tipo: 'tarea', record_id: null, tarea_id: null, stage_id: '', fecha: '2099-01-10', monto: null, texto: '', titulo: `Cotizar mochilas a cliente nuevo ${RUN}`, motivo: 'Cliente nuevo' },
        // Estas no pasan: un registro que no está en la agenda, una etapa inventada y una fecha pasada.
        { tipo: 'nota', record_id: 1, tarea_id: null, stage_id: '', fecha: '', monto: null, texto: 'otra cosa', titulo: '', motivo: '' },
        { tipo: 'etapa', record_id: st.deal, tarea_id: null, stage_id: 'no-existe', fecha: '', monto: null, texto: '', titulo: '', motivo: '' },
        { tipo: 'cierre', record_id: st.deal, tarea_id: null, stage_id: '', fecha: '2001-01-01', monto: null, texto: '', titulo: '', motivo: '' },
      ],
    } : { resumen: '', propuestas: [] };
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify(out) }] }));
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server?.close());

test('charla semanal: agenda, voz, propuestas y revisión', async () => {
  const vera = await usuario('vera-charla', { profile: 'comercial' });
  const otra = await usuario('otra-charla', { profile: 'comercial' });
  const comoVera = { 'x-dev-user': vera.email };
  const comoOtra = { 'x-dev-user': otra.email };
  const meta = (await call('GET', '/meta')).data;
  const etapas = meta.pipelines.find((p) => p.id === 'default').stages.filter((s) => !s.is_closed);
  st.etapa2 = etapas[1].id;
  // Cierre perdido pide el motivo (como en la pantalla).
  st.perdida = meta.pipelines.find((p) => p.id === 'default').stages.find((s) => s.is_closed && !s.is_won && s.config?.required_props?.includes('motivo_de_cierre_perdido'))?.id;
  assert.ok(st.perdida, 'el pipeline tiene una etapa perdida que pide el motivo');

  // Lo trabado de Vera: un negocio con la fecha de cierre vencida y una tarea vencida.
  const deal = await call('POST', '/records/deal', { props: { dealname: `Cotización ${RUN}`, pipeline: 'default', dealstage: etapas[0].id, amount: 500000, closedate: '2026-01-10', owner_id: vera.id } });
  assert.equal(deal.status, 201, JSON.stringify(deal.data));
  st.deal = deal.data.id;
  const perdido = await call('POST', '/records/deal', { props: { dealname: `Perdido ${RUN}`, pipeline: 'default', dealstage: etapas[0].id, amount: 90000, closedate: '2026-01-12', owner_id: vera.id } });
  assert.equal(perdido.status, 201, JSON.stringify(perdido.data));
  st.perdido = perdido.data.id;
  const tarea = await call('POST', '/activities', { type: 'task', subject: `Llamar ${RUN}`, owner_id: vera.id, due_at: '2026-01-05T15:00:00.000Z', links: [st.deal] });
  assert.equal(tarea.status, 201, JSON.stringify(tarea.data));
  st.tarea = tarea.data.id;
  // Una vencida más reciente pero sin prioridad alta: la de prioridad alta va primero.
  const urgente = await call('POST', '/activities', { type: 'task', subject: `Urgente ${RUN}`, owner_id: vera.id, priority: 'high', due_at: '2026-01-02T15:00:00.000Z' });
  assert.equal(urgente.status, 201, JSON.stringify(urgente.data));
  await call('POST', '/activities', { type: 'task', subject: `Reciente ${RUN}`, owner_id: vera.id, priority: 'medium', due_at: '2026-01-07T15:00:00.000Z' });

  // Sin agente configurado no arranca.
  const mia = await call('GET', '/charlas/mia', undefined, comoVera);
  assert.equal(mia.status, 200, JSON.stringify(mia.data));
  assert.ok(mia.data.agenda.some((t) => t.tipo === 'negocio' && t.id === st.deal && /fecha de cierre/.test(t.detalle)), JSON.stringify(mia.data.agenda));
  assert.ok(mia.data.agenda.some((t) => t.tipo === 'tarea' && t.id === st.tarea && t.record_id === st.deal), JSON.stringify(mia.data.agenda));
  assert.equal(mia.data.agenda.find((t) => t.tipo === 'tarea')?.nombre, `Urgente ${RUN}`, 'la de prioridad alta, primero');
  st.charla = mia.data.id;

  // La configuración es de los administradores.
  assert.equal((await call('PUT', '/charlas/config', { agent_id: 'agent_x' }, comoVera)).status, 403);
  assert.equal((await call('PUT', '/charlas/config', { activa: true, agent_id: '' })).status, 400, 'activa sin agente');
  const cfg = await call('PUT', '/charlas/config', { agent_id: `agent_prueba_${RUN}`, participantes: [vera.id], dia: 1, hora: 9 });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.equal(cfg.data.clave_elevenlabs, true);

  // Inicio: la tarjeta con el botón, solo a quien participa (a otra no le arma charla).
  const ini0 = await call('GET', '/charlas/inicio', undefined, comoVera);
  assert.equal(ini0.status, 200);
  assert.deepEqual([ini0.data.mostrar, ini0.data.id, ini0.data.estado], [true, st.charla, 'pendiente']);
  assert.ok(ini0.data.temas >= 2);
  assert.equal((await call('GET', '/charlas/inicio', undefined, comoOtra)).data.mostrar, false);
  assert.equal((await call('GET', `/charlas?user_id=${otra.id}`)).data.results?.length ?? 0, 0, 'no se creó charla para otra');

  // Ver: la dueña y los administradores; otra vendedora, no. Empezar: solo la dueña.
  assert.equal((await call('GET', `/charlas/${st.charla}`, undefined, comoOtra)).status, 403);
  assert.equal((await call('GET', `/charlas/${st.charla}`)).status, 200);
  assert.equal((await call('POST', `/charlas/${st.charla}/iniciar`)).status, 403, 'un admin no habla por ella');
  const ini = await call('POST', `/charlas/${st.charla}/iniciar`, undefined, comoVera);
  assert.equal(ini.status, 200, JSON.stringify(ini.data));
  assert.equal(ini.data.signed_url, `wss://simulado/agent_prueba_${RUN}`);
  assert.equal(ini.data.dynamic_variables.charla_id, String(st.charla));
  assert.match(ini.data.dynamic_variables.agenda, new RegExp(`Cotización ${RUN}`));
  assert.match(ini.data.dynamic_variables.agenda, /Pregunta:/);

  // ElevenLabs todavía procesando: queda «procesando» y se reintenta.
  const conv = `conv_${RUN}`;
  el.conversaciones.set(conv, { agent_id: `agent_prueba_${RUN}`, status: 'processing' });
  const fin = await call('POST', `/charlas/${st.charla}/terminar`, { conversation_id: conv }, comoVera);
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  await espera(500);
  assert.equal((await call('GET', `/charlas/${st.charla}`, undefined, comoVera)).data.estado, 'procesando');

  // Terminar dos veces, no.
  assert.equal((await call('POST', `/charlas/${st.charla}/terminar`, { conversation_id: conv }, comoVera)).status, 409);

  // Lista: la conversación de esta charla, con lo que dijo.
  el.conversaciones.set(conv, {
    agent_id: `agent_prueba_${RUN}`, status: 'done', metadata: { call_duration_secs: 312 },
    conversation_initiation_client_data: { dynamic_variables: { charla_id: String(st.charla) } },
    transcript: [
      { role: 'agent', message: `Hola Vera, ¿cómo viene Cotización ${RUN}?`, time_in_call_secs: 0 },
      { role: 'user', message: 'Bien, cierra la semana que viene, ya mandé la propuesta.', time_in_call_secs: 5 },
      { role: 'agent', message: '¿Y la llamada pendiente?', time_in_call_secs: 12 },
      { role: 'user', message: 'Ya llamé. Prefieren botellas negras. Ah, y tengo un cliente nuevo que quiere mochilas.', time_in_call_secs: 15 },
    ],
  });
  // La pantalla pregunta cada 5 segundos y, cada 15, se vuelve a probar (además de la corrida de cada 10 minutos).
  const yo = (await call('GET', '/me')).data;
  const deAdmin = herramienta(await tokenDe({ id: yo.id, name: 'admin' }));
  let charla;
  for (let i = 0; i < 25; i++) {
    charla = (await call('GET', `/charlas/${st.charla}`, undefined, comoVera)).data;
    if (charla.estado !== 'procesando') break;
    await espera(1000);
  }
  assert.equal(charla.estado, 'para_revisar', JSON.stringify(charla));
  assert.equal(charla.duracion_seg, 312);
  assert.equal(charla.transcripcion.length, 4);
  assert.match(charla.resumen, /semana que viene/);
  const tipos = charla.propuestas.map((p) => p.tipo).sort();
  assert.deepEqual(tipos, ['cierre', 'etapa', 'etapa', 'nota', 'tarea', 'tarea_hecha'], 'solo las válidas');
  assert.ok(claude.pedidos.some((p) => p.datos.includes(`record_id ${st.deal}`) && p.datos.includes(`tarea_id ${st.tarea}`)));
  // Claude ve lo que pide cada etapa, con las opciones.
  assert.ok(claude.pedidos.some((p) => p.datos.includes('[pide motivo_de_cierre_perdido') && p.datos.includes('"Precio"')), 'la etapa perdida dice qué pide');

  // Pasar a perdido: el motivo que dijo ya viene propuesto (por el nombre de la opción); lo que la etapa no pide, no.
  const aPerdido = charla.propuestas.find((p) => p.tipo === 'etapa' && p.record_id === st.perdido);
  assert.deepEqual(aPerdido.datos.extra, { motivo_de_cierre_perdido: 'Precio' });
  // Sin motivo no pasa (el mismo control que la pantalla) y queda con error para corregir.
  const sin = await call('POST', `/charlas/propuestas/${aPerdido.id}`, { accion: 'aprobar', datos: { extra: { motivo_de_cierre_perdido: '' } } }, comoVera);
  assert.equal(sin.status, 400);
  assert.match(sin.data.error, /Motivo de cierre perdido/);
  // Con otro motivo elegido al revisar, pasa.
  const con = await call('POST', `/charlas/propuestas/${aPerdido.id}`, { accion: 'aprobar', datos: { extra: { motivo_de_cierre_perdido: 'Sin respuesta' } } }, comoVera);
  assert.equal(con.status, 200, JSON.stringify(con.data));
  const dp = (await call('GET', `/records/deal/${st.perdido}`)).data.record;
  assert.deepEqual([dp.props.dealstage, dp.props.motivo_de_cierre_perdido], [st.perdida, 'Sin respuesta']);

  // Otra vendedora no puede aprobar lo de Vera.
  const cierre = charla.propuestas.find((p) => p.tipo === 'cierre');
  assert.equal((await call('POST', `/charlas/propuestas/${cierre.id}`, { accion: 'aprobar' }, comoOtra)).status, 403);
  // Vera la corrige y la aprueba: el negocio cambia, a su nombre.
  const ap = await call('POST', `/charlas/propuestas/${cierre.id}`, { accion: 'aprobar', datos: { fecha: '2099-02-01' } }, comoVera);
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.propuestas.find((p) => p.id === cierre.id).estado, 'aprobada');
  const d1 = (await call('GET', `/records/deal/${st.deal}`)).data.record;
  assert.equal(String(d1.props.closedate).slice(0, 10), '2099-02-01');
  // Descarta la nota.
  const nota = charla.propuestas.find((p) => p.tipo === 'nota');
  assert.equal((await call('POST', `/charlas/propuestas/${nota.id}`, { accion: 'descartar' }, comoVera)).status, 200);

  // El resto, por el conector de Vera (mismos permisos que la pantalla).
  const deVera = herramienta(await tokenDe(vera));
  const r = await deVera('charla_aprobar_todas', { id: st.charla });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.deepEqual(r.structuredContent.errores, []);
  assert.equal(r.structuredContent.estado, 'revisada');
  const d2 = (await call('GET', `/records/deal/${st.deal}`)).data.record;
  assert.equal(d2.props.dealstage, st.etapa2);
  const t = (await call('GET', `/activities/${st.tarea}`)).data;
  assert.equal(t.status, 'COMPLETED');
  const nuevas = (await call('GET', `/tasks?owner=${vera.id}&status=open&limit=50`)).data;
  assert.ok(nuevas.results.some((x) => x.subject === `Cotizar mochilas a cliente nuevo ${RUN}`), JSON.stringify(nuevas.results.map((x) => x.subject)));

  // Conector: la lista y la configuración (esta, solo administradores).
  const lista = await deVera('charlas', {});
  assert.ok(lista.structuredContent.charlas.some((c) => c.id === st.charla));
  const deOtra = herramienta(await tokenDe(otra));
  assert.ok(!(await deOtra('charlas', {})).structuredContent.charlas.some((c) => c.id === st.charla));
  assert.equal((await deOtra('charla', { id: st.charla })).isError, true);
  assert.equal((await deVera('charlas_config', {})).isError, true);
  assert.equal((await deAdmin('charlas_config', {})).structuredContent.agent_id, `agent_prueba_${RUN}`);
  // La campanita de Vera avisa que hay cambios para revisar.
  const av = (await call('GET', '/notificaciones', undefined, comoVera)).data;
  assert.ok(av.items.some((n) => n.kind === 'charla'), JSON.stringify(av.items));
  // Sin micrófono: ElevenLabs anota «...» como respuesta. Eso no cuenta: queda «sin datos» y se vuelve a hacer.
  const suya = (await call('GET', '/charlas/mia', undefined, comoOtra)).data;
  assert.equal((await call('POST', `/charlas/${suya.id}/iniciar`, undefined, comoOtra)).status, 200);
  const muda = `conv_muda_${RUN}`;
  el.conversaciones.set(muda, { agent_id: `agent_prueba_${RUN}`, status: 'done', conversation_initiation_client_data: { dynamic_variables: { charla_id: String(suya.id) } },
    transcript: [{ role: 'agent', message: '¡Hola! ¿Arrancamos?' }, { role: 'user', message: '...' }, { role: 'agent', message: '¿Estás ahí?' }, { role: 'user', message: '...' }] });
  assert.equal((await call('POST', `/charlas/${suya.id}/terminar`, { conversation_id: muda }, comoOtra)).status, 200);
  let c2;
  for (let i = 0; i < 15; i++) { c2 = (await call('GET', `/charlas/${suya.id}`, undefined, comoOtra)).data; if (c2.estado !== 'procesando') break; await espera(1000); }
  assert.equal(c2.estado, 'sin_datos', JSON.stringify(c2));
  // Otra vez, ahora con respuestas pero sin nada para cambiar: queda «Lista» sin propuestas, y se puede volver a hacer.
  assert.equal((await call('POST', `/charlas/${suya.id}/iniciar`, undefined, comoOtra)).status, 200);
  const vacia = `conv_vacia_${RUN}`;
  el.conversaciones.set(vacia, { agent_id: `agent_prueba_${RUN}`, status: 'done', conversation_initiation_client_data: { dynamic_variables: { charla_id: String(suya.id) } },
    transcript: [{ role: 'agent', message: '¡Hola!' }, { role: 'user', message: 'Hola, todo tranquilo esta semana.' }, { role: 'agent', message: '¿Algo nuevo?' }, { role: 'user', message: 'Nada por ahora, gracias.' }] });
  assert.equal((await call('POST', `/charlas/${suya.id}/terminar`, { conversation_id: vacia }, comoOtra)).status, 200);
  for (let i = 0; i < 15; i++) { c2 = (await call('GET', `/charlas/${suya.id}`, undefined, comoOtra)).data; if (c2.estado !== 'procesando') break; await espera(1000); }
  assert.equal(c2.estado, 'revisada', JSON.stringify(c2));
  assert.equal((await call('POST', `/charlas/${suya.id}/iniciar`, undefined, comoOtra)).status, 200, 'sin cambios propuestos se puede rehacer');
  // La de Vera, con cambios ya guardados, no.
  assert.equal((await call('POST', `/charlas/${st.charla}/iniciar`, undefined, comoVera)).status, 409);

  // Dejar la configuración apagada para las otras pruebas.
  await call('PUT', '/charlas/config', { activa: false, participantes: [] });
});
