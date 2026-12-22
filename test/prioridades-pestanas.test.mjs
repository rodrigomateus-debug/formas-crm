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
const SHOP = 57132078, NOESTRES = 57393663, CORPORATE = 58079782;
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
  await mcpDe(await tokenDe(vera))('bandeja');   // su Claude pasa por Prioridades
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
  assert.equal(fuera.recomendada, 'claude', 'pasadas 24 horas, lo resuelve Claude (plantilla o mail para aprobar), no «Abrir en Darwin»');
  assert.ok(fuera.acciones.some((a) => a.clave === 'abrir'), 'Darwin queda como enlace');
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

  // La de más de 24 horas se le pasa a Claude: sale de la lista y le llega en «decididos». La de otra, no.
  assert.equal((await call('POST', '/bandeja/delegar', { clave: vieja }, como(otra))).status, 404);
  const dw = await call('POST', '/bandeja/delegar', { clave: vieja }, como(vera));
  assert.equal(dw.status, 200, JSON.stringify(dw.data));
  const tras = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!tras.items.some((i) => i.clave === vieja), 'delegada, no se muestra');
  assert.ok(tras.decididos.some((d) => d.clave_origen === vieja && d.origen === 'whatsapp'));
  assert.equal((await call('POST', '/bandeja/deshacer', { clave: dw.data.aviso }, como(vera))).status, 200);

  // Desde Claude, las mismas herramientas.
  const r = await mcpDe(await tokenDe(vera))('bandeja_whatsapp_borrador', { clave: vieja });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
});

test('prioridades: negocio frenado se resuelve con un toque (seguimiento o cierre) y Plata muestra lo de cada uno', async () => {
  const vera = await usuario('vera-plata', { profile: 'comercial', teams: [SHOP] });
  const otra = await usuario('otra-plata', { profile: 'comercial', teams: [SHOP] });
  await mcpDe(await tokenDe(vera))('bandeja');   // su Claude pasa por Prioridades
  const deal = (await call('POST', '/records/deal', { props: { dealname: `Botellas ${RUN}`, amount: 500000, owner_id: vera.id } }, como(vera))).data;
  assert.ok(deal?.id, JSON.stringify(deal));
  // Frenado: 30 días en la etapa y 20 sin actividad, sin tareas. Va a Decisiones con seguimiento recomendado.
  const viejo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
  sql(`UPDATE records SET stage_entered_at = '${viejo(30)}', last_activity_at = '${viejo(20)}', created_at = '${viejo(40)}' WHERE id = ${deal.id}`);
  const fr = (await call('GET', '/bandeja', undefined, como(vera))).data.items.find((i) => i.clave === `negocio:${deal.id}`);
  assert.ok(fr, 'aparece el negocio frenado');
  assert.equal(fr.pestana, 'decisiones');
  assert.equal(fr.recomendada, 'claude', 'lo recomendado es que lo haga Claude');
  assert.deepEqual(fr.acciones.map((x) => x.clave), ['claude', 'seguimiento', 'cierre', 'abrir']);
  assert.match(fr.deduccion, /20 días/);
  assert.ok(!(await call('GET', '/bandeja', undefined, como(otra))).data.items.some((i) => i.clave === `negocio:${deal.id}`), 'a otra no le aparece');

  // «Que lo haga Claude»: el de otra no se puede; el propio sale de la lista y queda en «decididos» para su Claude.
  assert.notEqual((await call('POST', '/bandeja/delegar', { clave: `negocio:${deal.id}` }, como(otra))).status, 200);
  assert.equal((await call('POST', '/bandeja/delegar', { clave: `negocio:${deal.id}` }, como(vera))).status, 200);
  let bd = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!bd.items.some((i) => i.clave === `negocio:${deal.id}`));
  const del = bd.decididos.find((x) => x.clave_origen === `negocio:${deal.id}`);
  assert.equal(del.origen, 'frenado');
  assert.equal(del.titulo, `Botellas ${RUN}`);
  assert.equal((await call('POST', '/bandeja/resolver', { clave: del.clave }, como(vera))).status, 200);
  assert.ok(!(await call('GET', '/bandeja', undefined, como(vera))).data.items.some((i) => i.clave === `negocio:${deal.id}`), 'atendido por Claude: no vuelve en la semana');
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
    const r = (await call('POST', '/records/order', { props: { hs_order_name: `Pedido plata ${RUN} ${owner.id}`, owner_id: owner.id, hs_total_price: 1000000, unidad_de_negocio: 'FORMAS SHOP' } })).data;
    sql(`UPDATE records SET props = json_set(props, ${Object.entries(finnegans).map(([k, v]) => `'$.${k}', ${v}`).join(', ')}) WHERE id = ${r.id}`);
  };
  await pedido(vera, { saldo_pendiente_de_pago_mxn: 600000, importe_por_facturar: 250000 });
  await pedido(otra, { saldo_pendiente_de_pago_mxn: 999999 });
  const p = await call('GET', '/bandeja/plata', undefined, como(vera));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  // Una vendedora de Formas Shop ve solo su unidad, lo suyo, sin objetivo (es de la unidad entera) ni total.
  assert.deepEqual(p.data.unidades.map((u) => u.unidad), ['shop']);
  assert.equal(p.data.total, null);
  const shop = p.data.unidades[0];
  assert.deepEqual(shop.cobrar.pedidos.map((x) => x.monto), [600000]);
  assert.equal(shop.cobrar.total, 600000);
  assert.deepEqual(shop.facturar.pedidos.map((x) => x.monto), [250000]);
  assert.match(shop.cobrar.pedidos[0].link, /^\/orders\/\d+$/);
  assert.equal(shop.mes.objetivo, null);
  assert.equal(shop.vendedoras, undefined, 'la venta por vendedora es para quien ve la unidad entera');
  const prod = await usuario('prod-plata', { profile: 'produccion' });
  assert.equal((await call('GET', '/bandeja/plata', undefined, como(prod))).status, 403, 'Producción no ve la plata');

  const r = await mcpDe(await tokenDe(vera))('bandeja_plata');
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.match(r.content[0].text, /600000/);
});

test('Plata por unidad: Formas Shop primero con objetivo de Finnegans, ritmo y vendedoras; Corporate, NoEstrés y el total', async () => {
  const dire = await usuario('dire-plata', { profile: 'comercial', teams: [SHOP] });
  sql(`UPDATE users SET direccion = 1 WHERE id = ${dire.id}`);
  const ana = await usuario('ana-plata', { profile: 'comercial', teams: [SHOP] });
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const mes = hoy.slice(0, 7);
  // El objetivo llega con la corrida de Finnegans (scripts/pedidos-totales.mjs); el de Corporate no está cargado.
  sql("DELETE FROM settings WHERE key = 'objetivos_venta'");
  const tok = (await call('POST', '/tokens', { name: `Plata ${RUN}`, source: 'api' })).data.token;
  const h = await (await fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: {}, objetivos: { shop: { [mes]: 90_000_000 }, noestres: { [mes]: 30_000_000 }, otra: { [mes]: 5 }, corporate: { 'mal': 3 } } }) })).json();
  assert.equal(h.objetivos?.meses, 2, JSON.stringify(h));

  const antes = (await call('GET', '/bandeja/plata', undefined, como(dire))).data;
  assert.deepEqual(antes.unidades.map((u) => u.unidad), ['shop', 'corporate', 'noestres'], 'Formas Shop primero');
  const pedido = async (owner, unidad, monto, extra = '') => {
    const r = (await call('POST', '/records/order', { props: { hs_order_name: `Mes ${RUN} ${unidad}`, owner_id: owner.id, hs_total_price: monto, unidad_de_negocio: unidad } })).data;
    sql(`UPDATE records SET amount = ${monto}, props = json_set(props, '$.fecha_pedido', '${hoy}'${extra}) WHERE id = ${r.id}`);
  };
  await pedido(ana, 'FORMAS SHOP', 3_000_000, `, '$.saldo_pendiente_de_pago_mxn', 1200000`);
  await pedido(ana, 'FORMAS SHOP', 1_000_000);
  await pedido(ana, 'CORPORATE', 7_000_000, `, '$.importe_por_facturar', 7000000`);
  const p = (await call('GET', '/bandeja/plata', undefined, como(dire))).data;
  const de = (k, d = p) => d.unidades.find((u) => u.unidad === k);
  const shop = de('shop');
  assert.equal(shop.mes.venta - de('shop', antes).mes.venta, 4_000_000);
  assert.equal(shop.mes.pedidos - de('shop', antes).mes.pedidos, 2);
  // La venta de hoy, en vivo (los pedidos son de hoy).
  assert.equal(shop.hoy.monto - de('shop', antes).hoy.monto, 4_000_000);
  assert.equal(shop.hoy.n - de('shop', antes).hoy.n, 2);
  assert.ok('monto' in shop.semana_pasada_dia);
  assert.ok(Date.parse(p.al) > 0, 'dice a qué hora');
  assert.equal(shop.mes.objetivo, 90_000_000);
  const [a, m] = mes.split('-').map(Number);
  assert.equal(shop.mes.exigible, Math.round(90_000_000 * Number(hoy.slice(8)) / new Date(Date.UTC(a, m, 0)).getUTCDate()), 'objetivo × día / días del mes');
  assert.ok(['verde', 'amarillo', 'rojo'].includes(shop.mes.estado));
  if (p.habiles.pasados >= 5) assert.equal(shop.mes.ritmo, Math.round(shop.mes.venta / p.habiles.pasados * p.habiles.mes));
  else assert.equal(shop.mes.ritmo, null, 'antes del 5.° hábil no se proyecta');
  assert.equal(shop.vendedoras.find((v) => v.id === ana.id)?.venta, 4_000_000, 'Formas Shop: venta del mes por vendedora');
  assert.equal(shop.cobrar.total - de('shop', antes).cobrar.total, 1_200_000);
  assert.equal(de('corporate').mes.objetivo, null, 'Corporate sin objetivo cargado');
  assert.equal(de('corporate').mes.venta - de('corporate', antes).mes.venta, 7_000_000);
  assert.equal(de('corporate').facturar.total - de('corporate', antes).facturar.total, 7_000_000);
  assert.equal(de('corporate').vendedoras, undefined);
  assert.equal(de('noestres').mes.objetivo, 30_000_000);
  // El total suma las tres; el objetivo, los cargados, y dice cuáles faltan.
  assert.equal(p.total.mes.venta, p.unidades.reduce((s, u) => s + u.mes.venta, 0));
  assert.equal(p.total.hoy.monto, p.unidades.reduce((s, u) => s + u.hoy.monto, 0));
  assert.equal(p.total.mes.objetivo, 120_000_000);
  assert.deepEqual(p.total.mes.sin_objetivo, ['Corporate']);
  assert.equal(p.total.cobrar.total, p.unidades.reduce((s, u) => s + u.cobrar.total, 0));

  // Ana (vendedora de Shop) ve lo suyo de Shop, sin objetivo ni vendedoras; lo de Corporate no le aparece.
  const pa = (await call('GET', '/bandeja/plata', undefined, como(ana))).data;
  assert.deepEqual(pa.unidades.map((u) => u.unidad), ['shop']);
  assert.equal(pa.unidades[0].mes.venta, 4_000_000);
  assert.equal(pa.unidades[0].mes.objetivo, null);

  // Lo mismo desde el conector.
  const r = await mcpDe(await tokenDe(dire))('bandeja_plata');
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  const pm = JSON.parse(r.content[0].text);
  assert.equal(pm.unidades[0].unidad, 'shop');
  assert.ok(pm.unidades[0].cobrar.pedidos.every((x) => /^https?:\/\/.+\/orders\/\d+$/.test(x.link)), 'links completos');
});

test('Plata en Corporate: el objetivo de la unidad y el de cada vendedora, también para ella misma', async () => {
  const dire = await usuario('dire-corp', { profile: 'comercial', teams: [SHOP] });
  sql(`UPDATE users SET direccion = 1 WHERE id = ${dire.id}`);
  const carla = await usuario('carla-corp', { profile: 'comercial', teams: [CORPORATE] });
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const mes = hoy.slice(0, 7);
  const [a, m] = mes.split('-').map(Number);
  const aHoy = (o) => Math.round(o * Number(hoy.slice(8)) / new Date(Date.UTC(a, m, 0)).getUTCDate());
  sql("DELETE FROM settings WHERE key = 'objetivos_venta'");
  const tok = (await call('POST', '/tokens', { name: `Corp ${RUN}`, source: 'api' })).data.token;
  // Como los manda la corrida de Finnegans: el de la unidad es la suma, y cada vendedora con su nombre de Finnegans.
  const h = await (await fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: {}, objetivos: { corporate: { [mes]: 50_000_000 },
      vendedoras: { corporate: { [carla.name]: { [mes]: 30_000_000, [`${Number(a) - 1}-12`]: 99 }, 'Nadie Conocida': { [mes]: 20_000_000 }, '': { [mes]: 1 }, otra: { mal: 3 } } } } }) })).json();
  assert.deepEqual(h.objetivos, { meses: 1, vendedoras: 2 });
  // Un negocio abierto suyo de Corporate (va a «Por cerrar») y uno de otra vendedora (no).
  const empresa = (await call('POST', '/records/company', { props: { name: `Empresa por cerrar ${RUN}` } })).data;
  const negocio = async (owner, monto) => {
    const x = await call('POST', '/records/deal', { props: { dealname: `Por cerrar ${RUN} ${owner}`, owner_id: owner, pipeline: '674405796', amount: monto }, associations: [empresa.id] });
    assert.ok(x.status < 300, JSON.stringify(x.data));
    return x.data;
  };
  const suyoNeg = await negocio(carla.id, 4_000_000);
  await negocio(dire.id, 9_000_000);
  const r = (await call('POST', '/records/order', { props: { hs_order_name: `Corp ${RUN}`, owner_id: carla.id, hs_total_price: 6_000_000, unidad_de_negocio: 'CORPORATE' } })).data;
  sql(`UPDATE records SET amount = 6000000, props = json_set(props, '$.fecha_pedido', '${hoy}') WHERE id = ${r.id}`);

  const corp = (await call('GET', '/bandeja/plata', undefined, como(dire))).data.unidades.find((u) => u.unidad === 'corporate');
  assert.equal(corp.mes.objetivo, 50_000_000, 'Corporate: la suma de los personales');
  const c = corp.vendedoras.find((v) => v.id === carla.id);
  assert.equal(c.venta, 6_000_000);
  assert.equal(c.objetivo, 30_000_000);
  assert.equal(c.exigible, aHoy(30_000_000));
  assert.equal(c.estado, 6_000_000 >= c.exigible ? 'verde' : 6_000_000 >= c.exigible * 0.85 ? 'amarillo' : 'rojo');
  assert.ok(corp.vendedoras.every((v) => v.id !== null || v.venta > 0), 'una objetivo sin usuario del Hub no aparece vacía');

  // Ella ve su propio objetivo contra lo suyo.
  const suyo = (await call('GET', '/bandeja/plata', undefined, como(carla))).data.unidades.find((u) => u.unidad === 'corporate');
  assert.equal(suyo.mes.objetivo, 30_000_000);
  assert.equal(suyo.mes.exigible, aHoy(30_000_000));
  assert.equal(suyo.mes.venta, 6_000_000);
  assert.equal(suyo.vendedoras, undefined);
  // Año a hoy (22/12/2026): sin la venta por vendedora de Finnegans no se muestra (con los pedidos del Hub solos, que
  // empiezan en marzo de 2026, el cumplimiento saldría más bajo que el real). En enero, el mes es el año.
  if (!mes.endsWith('-01')) assert.equal(suyo.anio, undefined);
  // A ella no le va «por cobrar»: va lo que tiene por cerrar, solo sus negocios.
  assert.equal(suyo.cobrar, undefined, 'una vendedora de Corporate no ve por cobrar');
  assert.equal(suyo.por_cerrar.total, 4_000_000);
  assert.deepEqual(suyo.por_cerrar.negocios.map((x) => x.id), [suyoNeg.id]);
  assert.equal(suyo.por_cerrar.negocios[0].link, `/deals/${suyoNeg.id}`);
  // Con la venta por vendedora de Finnegans: los meses cerrados de ahí y el mes en curso, del Hub (el Hub tiene los pedidos
  // recién desde marzo de 2026).
  const enviar = (ventas) => fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: {}, ventas }) }).then((x) => x.json());
  const anioHoy = hoy.slice(0, 4), cerrado = `${anioHoy}-01`;
  const v1 = await enviar({ desde: `${Number(anioHoy) - 1}-12-01`, hasta: hoy, dias: {}, vendedoras: { corporate: { [carla.name]: { [cerrado]: { monto: 10_000_000, pedidos: 2 }, [mes]: { monto: 999, pedidos: 1 } } } } });
  assert.equal(v1.ventas.vendedoras, mes === cerrado ? 1 : 2);
  const conFin = (await call('GET', '/bandeja/plata', undefined, como(carla))).data.unidades.find((u) => u.unidad === 'corporate');
  if (mes !== cerrado) {
    assert.equal(conFin.anio.venta, 16_000_000, 'enero de Finnegans más el mes en curso del Hub');
    // Contra la suma de sus objetivos del año (el del año pasado no cuenta).
    assert.equal(conFin.anio.objetivo, 30_000_000);
    assert.equal(conFin.anio.meses_con_objetivo, 1);
    assert.equal(conFin.anio.exigible, aHoy(30_000_000));
    assert.equal(conFin.anio.pedidos, 3);
    // La corrida de cada hora empieza a mitad de un mes: ese mes no se toca.
    const v2 = await enviar({ desde: `${cerrado}-15`, hasta: hoy, dias: {}, vendedoras: {} });
    assert.equal(v2.ventas.vendedoras, 0);
    assert.equal((await call('GET', '/bandeja/plata', undefined, como(carla))).data.unidades.find((u) => u.unidad === 'corporate').anio.venta, 16_000_000);
  }
  sql("DELETE FROM settings WHERE key = 'ventas_vendedoras'");
  // Dirección sigue viendo cobrar, sin «por cerrar».
  assert.ok(corp.cobrar);
  assert.equal(corp.por_cerrar, undefined);
  sql("DELETE FROM settings WHERE key = 'objetivos_venta'");
});

test('venta por vendedora: la corrida de Finnegans la separa por unidad, vendedora y mes, sin anulados (scripts/pedidos-totales.mjs)', async () => {
  const { ventasPorVendedora } = await import('../scripts/pedidos-totales.mjs');
  const f = (doc, fecha, imp, extra = {}) => ({ DOCNROINT: doc, FECHA: fecha, IMPORTEMONPRINCIPAL: imp, ...extra });
  const o = ventasPorVendedora([[
    f('PEDVTAFP - 1', '2026-03-10', 100, { VENDEDOR: 'Ana Prueba' }), f('PEDVTAFP - 1', '2026-03-11', 50, { VENDEDOR: 'Ana Prueba' }),
    f('PEDVTAFP - 2', '2026-04-02', 70, { VENDEDOR: 'Ana Prueba' }),
    f('PEDVTAFP - 3', '2026-04-02', 999, { VENDEDOR: 'Ana Prueba', ESTADO: 'Anulado' }),
    f('PEDVTASTP - 9', '2026-04-05', 30, { VENDEDOR: 'Bea Prueba' }),
    f('PEDVTASTP - 10', '2026-04-05', 5, {}),
  ]]);
  assert.deepEqual(o, { corporate: { 'Ana Prueba': { '2026-03': { monto: 150, pedidos: 1 }, '2026-04': { monto: 70, pedidos: 1 } } },
    shop: { 'Bea Prueba': { '2026-04': { monto: 30, pedidos: 1 } } } });
});

test('objetivos de venta: la corrida de Finnegans los separa por unidad y mes (scripts/pedidos-totales.mjs)', async () => {
  const { objetivosPorMes } = await import('../scripts/pedidos-totales.mjs');
  const fila = (doc, fecha, importe, extra = {}) => ({ DOCNROINT: doc, FECHA: fecha, IMPORTE: importe, ESTADO: 'Activa', ...extra });
  const o = objetivosPorMes([[
    fila('PDVOBJETIVOS - 1', '2026-12-01', 80, { PRODUCTO: 'Objetivos de ventas Formas.Shop', TRANSACCONSUBTIPONOMBRE: 'OBJETIVOS DE VENTA' }),
    fila('PDVOBJETIVOS - 2', '01/12/2026', 10, { PRODUCTO: 'Objetivo Formas Shop extra' }),
    fila('PEDVTANOE - 3', '2026-12-01', 30, { PRODUCTO: 'Objetivo mensual', TRANSACCONSUBTIPONOMBRE: 'OBJETIVOS DE VENTA' }),
    fila('PDVOBJETIVOS - 4', '2026-11-01', 25, { PRODUCTO: 'Objetivo No Estrés' }),
    fila('PDVOBJETIVOS - 5', '2026-12-01', 99, { PRODUCTO: 'Formas.Shop', ESTADO: 'Anulado' }),
    fila('PDVOBJETIVOS - 6', '2026-12-01', 7, { PRODUCTO: 'Sin unidad' }),
    fila('PEDVTASTP - 31277', '2026-12-02', 5000, { PRODUCTO: 'Botella Formas Shop' }),
  ], [fila('PDVOBJETIVOS - 7', '2026-12-01', 40, { PRODUCTO: 'Objetivo Corporate' }),
    fila('PDVOBJETIVOS - 8', '2026-12-01', 15, { PRODUCTO: 'Objetivos de ventas', VENDEDOR: 'Ana Prueba' }),
    fila('PDVOBJETIVOS - 9', '2026-11-01', 12, { PRODUCTO: 'Objetivos de ventas', VENDEDOR: 'Ana Prueba' })]]);
  // Lo que no es de Formas Shop ni de No Estrés es Corporate (los personales de sus vendedoras, como en el tablero).
  assert.deepEqual(o, { shop: { '2026-12': 90 }, noestres: { '2026-12': 30, '2026-11': 25 }, corporate: { '2026-12': 62, '2026-11': 12 },
    vendedoras: { corporate: { 'Ana Prueba': { '2026-12': 15, '2026-11': 12 } } } });
});

test('Plata contra el año pasado: venta por día de Finnegans, en pesos de hoy (IPC) y en dólar MEP', async () => {
  const dire = await usuario('dire-anio', { profile: 'comercial', teams: [SHOP] });
  sql(`UPDATE users SET direccion = 1 WHERE id = ${dire.id}`);
  const vende = await usuario('vende-anio', { profile: 'comercial', teams: [SHOP] });
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const [a, mm] = hoy.split('-');
  const mes = `${a}-${mm}`, mesAnt = `${Number(a) - 1}-${mm}`;
  const previo = new Date(Date.UTC(Number(a), Number(mm) - 2, 1)).toISOString().slice(0, 7);
  // Índices fijos (si no, el Worker los pide a ArgentinaDatos): el mes del año pasado vale 100 y el último IPC publicado, 125.
  const ix = { at: new Date().toISOString(), ipc: { [mesAnt]: 100, [previo]: 125 }, mep: { [`${mesAnt}-01`]: 1000, [`${mes}-01`]: 2000 } };
  sql(`INSERT INTO settings (key, value) VALUES ('indices_plata', '${JSON.stringify(ix)}') ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  const tok = (await call('POST', '/tokens', { name: `Anio ${RUN}`, source: 'api' })).data.token;
  const mandar = async (ventas) => (await fetch(`${CRM}/hooks/pedidos/totales`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ totales: {}, ventas }) })).json();
  const h = await mandar({ desde: `${Number(a) - 1}-01-01`, hasta: hoy, dias: {
    shop: { [`${mesAnt}-01`]: { monto: 1_000_000, pedidos: 2 }, [`${mes}-01`]: { monto: 2_000_000, pedidos: 3 }, '1999-01-01': { monto: 9, pedidos: 1 } },
    corporate: { [`${mes}-01`]: { monto: 500_000, pedidos: 1 } }, otra: { [`${mes}-01`]: { monto: 7, pedidos: 1 } } } });
  assert.equal(h.ventas?.dias, 3, JSON.stringify(h.ventas));
  const p = (await call('GET', '/bandeja/plata', undefined, como(dire))).data;
  const shop = p.unidades.find((u) => u.unidad === 'shop').comparar;
  assert.deepEqual(shop.mes.actual, { ars: 2_000_000, ipc: 2_000_000, usd: 1000, pedidos: 3 }, 'este mes, sin IPC todavía: cuenta como el último');
  assert.deepEqual(shop.mes.anterior, { ars: 1_000_000, ipc: 1_250_000, usd: 1000, pedidos: 2 }, 'el año pasado, a pesos del último IPC');
  assert.equal(shop.anio.anterior.ipc, 1_250_000);
  assert.equal(shop.mes.desde_anterior, `${mesAnt}-01`);
  // Corporate tiene venta de este año pero no la del año pasado: sin comparación (antes decía «sin ventas», que parecía un dato).
  assert.equal(p.unidades.find((u) => u.unidad === 'corporate').comparar, undefined);
  assert.equal(p.unidades.find((u) => u.unidad === 'noestres').comparar, undefined, 'sin ventas cargadas, sin comparación');
  assert.equal(p.total.comparar, undefined, 'el total solo si todas las unidades tienen datos');
  assert.equal(p.indices.ipc_hasta, previo);
  // El año a hoy de la unidad entera sale de la venta por día de Finnegans, más los pedidos del Hub de los días que la lectura
  // todavía no trajo.
  const filas = (q) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', q], { stdio: 'pipe' }).toString())[0].results;
  const hubDespues = Number(filas(`SELECT COALESCE(SUM(amount), 0) AS m FROM records WHERE object_type = 'order' AND archived = 0
    AND UPPER(COALESCE(json_extract(props, '$.unidad_de_negocio'), '')) = 'FORMAS SHOP' AND COALESCE(json_extract(props, '$.hs_pipeline_stage'), '') != '3c85a297-e9ce-400b-b42e-9f16853d69d6'
    AND COALESCE(json_extract(props, '$.fecha_pedido'), CASE WHEN COALESCE(source, '') NOT LIKE 'clickup%' THEN substr(datetime(created_at, '-3 hours'), 1, 10) END) > '${mes}-01'
    AND COALESCE(json_extract(props, '$.fecha_pedido'), CASE WHEN COALESCE(source, '') NOT LIKE 'clickup%' THEN substr(datetime(created_at, '-3 hours'), 1, 10) END) <= '${hoy}'`)[0]?.m ?? 0);
  assert.equal(p.unidades.find((u) => u.unidad === 'shop').anio.venta, Math.round(2_000_000 + hubDespues));
  assert.deepEqual(p.indices.mep, { valor: 2000, fecha: `${mes}-01` });
  // Una vendedora no ve la unidad entera: sin comparación.
  const pv = (await call('GET', '/bandeja/plata', undefined, como(vende))).data;
  assert.equal(pv.unidades[0].comparar, undefined);
  assert.equal(pv.indices, null);
  // La corrida de cada hora trae 120 días: reemplaza esos días (el pedido anulado deja de contar).
  await mandar({ desde: `${mes}-01`, hasta: hoy, dias: { shop: {} } });
  const p2 = (await call('GET', '/bandeja/plata', undefined, como(dire))).data;
  assert.equal(p2.unidades.find((u) => u.unidad === 'shop').comparar.mes.actual.ars, 0);
  assert.equal(p2.unidades.find((u) => u.unidad === 'shop').comparar.mes.anterior.ars, 1_000_000);
  // Desde el conector, lo mismo.
  const r = await mcpDe(await tokenDe(dire))('bandeja_plata');
  assert.equal(JSON.parse(r.content[0].text).unidades[0].comparar.mes.anterior.ipc, 1_250_000);
});

test('venta por día: la corrida de Finnegans suma cada pedido en su unidad y su día, sin anulados (scripts/pedidos-totales.mjs)', async () => {
  const { ventasPorDia } = await import('../scripts/pedidos-totales.mjs');
  const fila = (doc, fecha, importe, extra = {}) => ({ DOCNROINT: doc, FECHA: fecha, IMPORTEMONPRINCIPAL: importe, ESTADO: 'Activa', ...extra });
  const v = ventasPorDia([[
    fila('PEDVTASTP - 00031277', '02/12/2025', 100), fila('PEDVTASTP - 31277', '03/12/2025', 50),
    fila('PEDVTASTP - 31278', '2025-12-02', 30),
    fila('PEDVTAFP - 900', '2025-12-02', 1000),
    fila('PEDVTANE - 12', '2025-12-05', 70), fila('PEDVTANE - 13', '2025-12-05', 80, { ESTADO: 'Anulado' }),
    fila('PDVOBJETIVOS - 1', '2025-12-01', 999), fila('PEDVTANOE - 3', '2025-12-01', 999),
  ], [fila('PEDVTASTP - 40000', '2025-12-02', 5)]]);
  assert.deepEqual(v, {
    shop: { '2025-12-02': { monto: 185, pedidos: 3 } },
    corporate: { '2025-12-02': { monto: 1000, pedidos: 1 } },
    noestres: { '2025-12-05': { monto: 70, pedidos: 1 } },
  });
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
  assert.equal(it.acciones[0].hace, 'hub', 'lo hace el Hub al tocarla (ícono del negocio)');

  const e = await call('POST', '/bandeja/elegir', { clave: it.clave, opcion: 0 }, como(vera));
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(e.data.hecho, true);
  assert.equal((await call('GET', `/records/deal/${deal.id}`, undefined, como(vera))).data.record.props.dealstage, otra.id, 'el negocio pasó de etapa');
  const b = (await call('GET', '/bandeja', undefined, como(vera))).data;
  assert.ok(!b.items.some((i) => i.clave === it.clave), 'sale de la lista');
  assert.ok(!b.decididos.some((d) => d.clave === it.clave), 'no queda para tu Claude: ya está hecho');
});

test('prioridades por perfil: Plata solo del lado comercial y «Que lo haga Claude» solo con su Claude pasando', async () => {
  // Producción no ve Plata: la bandeja lo dice y la ruta da 403.
  const prod = await usuario('prod-prio', { profile: 'produccion' });
  const bp = (await call('GET', '/bandeja', undefined, como(prod))).data;
  assert.equal(bp.puede.plata, false);
  assert.equal((await call('GET', '/bandeja/plata', undefined, como(prod))).status, 403);
  // Una comercial sin su Claude: la tarea no ofrece «Que lo haga Claude» y la recomendada es la siguiente que sirve.
  const luz = await usuario('luz-prio', { profile: 'comercial' });
  const t = (await call('POST', '/activities', { type: 'task', subject: `Llamar a Vivero Las Lilas ${RUN}`, owner_id: luz.id, due_at: new Date().toISOString() }, como(luz))).data;
  let b = (await call('GET', '/bandeja', undefined, como(luz))).data;
  assert.deepEqual(b.puede, { plata: true, claude: false });
  let it = b.items.find((i) => i.clave === `tarea:${t.id}`);
  assert.ok(!it.acciones.some((a) => a.clave === 'claude'), 'sin Claude no se ofrece');
  assert.equal(it.recomendada, 'hecho');
  assert.equal(it.recomendacion, '');
  // También en la API: nada queda para una pasada que no va a llegar.
  const d = await call('POST', '/bandeja/delegar', { clave: `tarea:${t.id}` }, como(luz));
  assert.equal(d.status, 409);
  assert.match(d.data.error, /Tu Claude no está pasando/);
  // Cuando su Claude pasa (por el conector), aparece.
  const mcp = mcpDe(await tokenDe(luz));
  assert.ok(!(await mcp('bandeja')).isError);
  b = (await call('GET', '/bandeja', undefined, como(luz))).data;
  assert.equal(b.puede.claude, true);
  it = b.items.find((i) => i.clave === `tarea:${t.id}`);
  assert.equal(it.recomendada, 'claude');
  assert.equal((await call('POST', '/bandeja/delegar', { clave: `tarea:${t.id}` }, como(luz))).status, 200);
  // Una pasada de hace más de 7 días ya no cuenta.
  sql(`UPDATE settings SET value = '${new Date(Date.now() - 8 * 86_400_000).toISOString()}' WHERE key = 'bandeja_pasada:${luz.id}'`);
  b = (await call('GET', '/bandeja', undefined, como(luz))).data;
  assert.equal(b.puede.claude, false);
});
