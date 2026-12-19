// Prioridades: pestañas Decisiones / Tareas / Plata, el WhatsApp que escribe Claude y sale por Darwin, y las acciones de un
// negocio frenado (src/worker/bandeja.ts, bandejaPlata.ts, bandejaWhatsapp.ts). Claude y Darwin simulados en el 8797
// (ANTHROPIC_BASE_URL y DARWIN_API_URL de .dev.vars). Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}${path.startsWith('/hooks') ? '' : '/api'}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const horas = (n) => new Date(Date.now() - n * 3600_000).toISOString();
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcpDe = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

// Los importes de Finnegans y las fechas viejas no se escriben por la API: van directo a la base local.
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });

const aClaude = [];
const aDarwin = [];
let falso;
before(async () => {
  falso = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/darwin/')) {
      aDarwin.push({ url: req.url, body: JSON.parse(body || '{}') });
      return res.end(JSON.stringify({ channelId: 15552 }));
    }
    const p = JSON.parse(body);
    aClaude.push(p.messages[0].content);
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ texto: 'Hola Ana, sí, tenemos las botellas. Hoy te paso el precio por 300.' }) }] }));
  });
  await new Promise((r) => falso.listen(8797, r));
});
after(() => falso?.close());

test('prioridades: WhatsApp que espera respuesta, Claude lo escribe y sale por Darwin desde el mismo canal', async () => {
  const vera = await usuario('vera-wa', { profile: 'comercial' });
  const otra = await usuario('otra-wa', { profile: 'comercial' });
  const darwin = (await call('POST', '/tokens', { name: `Darwin ${RUN}`, source: 'darwin' })).data;
  const h = { authorization: `Bearer ${darwin.token}` };
  const conv = async (tel, asignada, respondio, resumen) => {
    const base = { conversationId: `15552-${tel}`, sessionId: Number(tel.slice(-6)), channelFamily: 'wa', channelType: 'wa-cloud', phoneNumber: `+${tel}`,
      conversationThreadId: tel, conversationTitle: `Ana ${RUN} ${tel.slice(-3)}` };
    for (const e of [
      { evento: 'session.forwarded.qualified', timestamp: asignada, data: { ...base, forwardedToEmail: vera.email, forwardedToName: vera.name, forwardType: 'qualified', forwardedAt: asignada, summary: resumen } },
      { evento: 'session.replied', timestamp: respondio, data: base },
    ]) assert.equal((await call('POST', '/hooks/darwin/evento', e, h)).status, 200);
    return `whatsapp:15552-${tel}`;
  };
  const tel = `549114${String(Date.now()).slice(-7)}`;
  const enVentana = await conv(tel, horas(5), horas(3), `Ana ${RUN} quiere 300 botellas con logo`);
  const vieja = await conv(`549115${String(Date.now()).slice(-7)}`, horas(40), horas(30), `Pidió precio de mochilas ${RUN}`);

  const b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  const it = b.items.find((i) => i.clave === enVentana);
  assert.ok(it, 'aparece pasada una hora, no a las 24');
  assert.equal(it.pestana, 'tareas');
  assert.equal(it.recomendada, 'whatsapp');
  assert.match(it.acciones[0].etiqueta, /^Contestarle a Ana/);
  assert.match(it.deduccion, /300 botellas/, 'dice qué pidió');
  const fuera = b.items.find((i) => i.clave === vieja);
  assert.equal(fuera.recomendada, 'abrir', 'pasadas 24 horas WhatsApp solo deja plantillas');
  assert.ok(!fuera.acciones.some((a) => a.clave === 'whatsapp'));

  // Borrador: Claude escribe con el resumen de Darwin; no sale nada.
  const br = await call('POST', '/bandeja/whatsapp/borrador', { clave: enVentana }, como(vera));
  assert.equal(br.status, 200, JSON.stringify(br.data));
  assert.match(br.data.texto, /botellas/);
  assert.match(aClaude.at(-1), /300 botellas con logo/);
  assert.equal(aDarwin.length, 0);
  assert.equal((await call('POST', '/bandeja/whatsapp/borrador', { clave: enVentana }, como(otra))).status, 404, 'la de otra no');

  // Mandar: por el canal de la conversación, al número; sale de la lista. Fuera de ventana no se manda.
  assert.equal((await call('POST', '/bandeja/whatsapp/mandar', { clave: vieja, texto: 'Hola' }, como(vera))).status, 409);
  assert.equal((await call('POST', '/bandeja/whatsapp/mandar', { clave: enVentana, texto: '  ' }, como(vera))).status, 400);
  const m = await call('POST', '/bandeja/whatsapp/mandar', { clave: enVentana, texto: 'Hola Ana, hoy te paso el precio.' }, como(vera));
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.equal(aDarwin.length, 1);
  assert.equal(aDarwin[0].url, `/darwin/v1/thread/${tel}/messages/outbound`);
  assert.deepEqual(aDarwin[0].body, { channel: 15552, message: 'Hola Ana, hoy te paso el precio.' });
  const despues = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!despues.items.some((i) => i.clave === enVentana), 'ya no espera respuesta');

  // Desde Claude, las mismas herramientas.
  const r = await mcpDe(await tokenDe(vera))('bandeja_whatsapp_borrador', { clave: vieja });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
});

test('prioridades: negocio frenado se resuelve con un toque (seguimiento o cierre) y Plata muestra lo de cada uno', async () => {
  const vera = await usuario('vera-plata', { profile: 'comercial' });
  const otra = await usuario('otra-plata', { profile: 'comercial' });
  const deal = (await call('POST', '/records/deal', { props: { dealname: `Botellas ${RUN}`, amount: 500000, owner_id: vera.id } }, como(vera))).data;
  assert.ok(deal?.id, JSON.stringify(deal));
  // Frenado: 30 días en la etapa y 20 sin actividad, sin tareas. Va a Decisiones con seguimiento recomendado.
  const viejo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
  sql(`UPDATE records SET stage_entered_at = '${viejo(30)}', last_activity_at = '${viejo(20)}', created_at = '${viejo(40)}' WHERE id = ${deal.id}`);
  const fr = (await call('GET', '/bandeja', undefined, como(vera))).data.items.find((i) => i.clave === `negocio:${deal.id}`);
  assert.ok(fr, 'aparece el negocio frenado');
  assert.equal(fr.pestana, 'decisiones');
  assert.equal(fr.recomendada, 'seguimiento');
  assert.match(fr.deduccion, /20 días/);
  assert.ok(!(await call('GET', '/bandeja', undefined, como(otra))).data.items.some((i) => i.clave === `negocio:${deal.id}`), 'a otra no le aparece');

  assert.equal((await call('POST', '/bandeja/negocio', { clave: `negocio:${deal.id}`, accion: 'otra' }, como(vera))).status, 400);
  assert.equal((await call('POST', '/bandeja/negocio', { clave: `negocio:${deal.id}`, accion: 'cierre' }, como(otra))).status, 403, 'el de otra no');
  const s = await call('POST', '/bandeja/negocio', { clave: `negocio:${deal.id}`, accion: 'seguimiento' }, como(vera));
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.ok(!(await call('GET', '/bandeja', undefined, como(vera))).data.items.some((i) => i.clave === `negocio:${deal.id}`), 'con la tarea abierta ya no está frenado');
  const tareas = (await call('GET', `/records/deal/${deal.id}/timeline?types=task`, undefined, como(vera))).data.activities;
  assert.ok(tareas.some((t) => t.subject === `Seguimiento: Botellas ${RUN}` && t.status !== 'COMPLETED'), 'tarea de seguimiento vinculada');
  const c = await call('POST', '/bandeja/negocio', { clave: `negocio:${deal.id}`, accion: 'cierre' }, como(vera));
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const d = (await call('GET', `/records/deal/${deal.id}`, undefined, como(vera))).data.record;
  const en14 = new Date(Date.now() + 14 * 86_400_000 - 3 * 3600_000).toISOString().slice(0, 10);
  assert.equal(String(d.props.closedate).slice(0, 10), en14);

  // Plata: el pedido de Vera con saldo y por facturar; el de otra, no.
  const pedido = async (owner, finnegans) => {
    const r = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido plata ${RUN} ${owner.id}`, owner_id: owner.id, hs_total_price: 1000000 } })).data;
    sql(`UPDATE records SET props = json_set(props, ${Object.entries(finnegans).map(([k, v]) => `'$.${k}', ${v}`).join(', ')}) WHERE id = ${r.id}`);
  };
  await pedido(vera, { saldo_pendiente_de_pago_mxn: 600000, importe_por_facturar: 250000 });
  await pedido(otra, { saldo_pendiente_de_pago_mxn: 999999 });
  const p = await call('GET', '/bandeja/plata', undefined, como(vera));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.deepEqual(p.data.cobrar.pedidos.map((x) => x.monto), [600000]);
  assert.equal(p.data.cobrar.total, 600000);
  assert.deepEqual(p.data.facturar.pedidos.map((x) => x.monto), [250000]);
  assert.match(p.data.cobrar.pedidos[0].link, /^\/orders\/\d+$/);
  const prod = await usuario('prod-plata', { profile: 'produccion' });
  assert.equal((await call('GET', '/bandeja/plata', undefined, como(prod))).status, 403, 'Producción no ve la plata');

  const r = await mcpDe(await tokenDe(vera))('bandeja_plata');
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.match(r.content[0].text, /600000/);
});

test('prioridades: sugerencia de mover un negocio (lo que leyó tu Claude) se hace al tocarla', async () => {
  const vera = await usuario('vera-mover', { profile: 'comercial' });
  const deal = (await call('POST', '/records/deal', { props: { dealname: `Gorras ${RUN}`, amount: 200000, owner_id: vera.id } }, como(vera))).data;
  const pipe = (await call('GET', '/meta', undefined, como(vera))).data.pipelines.find((p) => p.id === deal.props.pipeline);
  const otra = pipe.stages.find((s) => !s.is_closed && s.id !== deal.props.dealstage);
  assert.ok(otra, 'hay otra etapa abierta');

  assert.equal((await call('POST', '/bandeja/cargar', { items: [{ origen: 'negocio', clave: 'x', titulo: 'Mal', opciones: [{ texto: 'Mover', negocio: deal.id }] }] }, como(vera))).status, 400, 'sin etapa no');
  const c = await call('POST', '/bandeja/cargar', { items: [{ origen: 'negocio', clave: `mail-${RUN}`, titulo: `Pasar «Gorras ${RUN}» a ${otra.label}`,
    deduccion: 'En el mail de ayer pidió la cotización de 200 gorras.', opciones: [{ texto: `Pasar a ${otra.label}`, negocio: deal.id, etapa: otra.id }, 'Dejarlo como está'] }] }, como(vera));
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const it = (await call('GET', '/bandeja', undefined, como(vera))).data.items.find((i) => i.titulo.includes(`Gorras ${RUN}`));
  assert.equal(it.pestana, 'decisiones');
  assert.equal(it.origen, 'Negocio');
  assert.equal(it.acciones[0].etiqueta, `Pasar a ${otra.label}`);

  const e = await call('POST', '/bandeja/elegir', { clave: it.clave, opcion: 0 }, como(vera));
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(e.data.hecho, true);
  assert.equal((await call('GET', `/records/deal/${deal.id}`, undefined, como(vera))).data.record.props.dealstage, otra.id, 'el negocio pasó de etapa');
  const b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.clave === it.clave), 'sale de la lista');
  assert.ok(!b.decididos.some((d) => d.clave === it.clave), 'no queda para tu Claude: ya está hecho');
});
