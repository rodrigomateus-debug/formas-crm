// Mandarle los bocetos al cliente y anotar qué contestó (src/worker/bocetosCliente.ts; Ro, 24/12/2026). Google simulado y datos
// inventados: no sale ningún mail real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { googleFalso } from './google-falso.mjs';
import { textoParaCliente } from '../src/worker/bocetosClienteTexto.ts';
import { estadoArchivo } from '../src/worker/bocetoRegla.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';
async function call(method, path, body, como) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined || form ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como.email } : {}) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const bien = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const no = (r, status, texto) => { assert.equal(r.status, status, JSON.stringify(r.data)); assert.match(r.data.error, texto); };
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString()).at(-1).results; }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const usuario = async (n, extra) => bien(await call('POST', '/users', { email: `${n}.bcl.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra }), 201);
const subir = async (id, producto, nombre, nombreArchivo = `${producto} ${RUN}.pdf`) => {
  const fd = new FormData();
  fd.append('archivo', new File([Buffer.from(`%PDF-1.4\n% ${nombreArchivo}\n%%EOF`)], nombreArchivo, { type: 'application/pdf' }));
  if (producto) fd.append('producto', producto);
  fd.append('producto_nombre', nombre);
  return bien(await call('POST', `/records/order/${id}/bocetos`, fd), 201);
};
let g;
before(async () => { g = await googleFalso(); });
after(async () => { await g.cerrar(); });

test('cómo está el archivo según el cliente, y el texto del mail', () => {
  const e = (estado, cliente) => estadoArchivo({ estado, cliente });
  assert.deepEqual([e('aprobado', null), e('aprobado', 'aprobado'), e('aprobado', 'espera'), e('aprobado', 'mandar'), e('para_aprobar', 'cambios'), e('para_aprobar', 'espera')],
    ['aprobado', 'aprobado', 'esperando_cliente', 'esperando_cliente', 'para_aprobar', 'para_aprobar']);
  const t = textoParaCliente({ cliente: 'Ana', firma: 'Vera', cuantos: 1, aprobar: true, corregidos: false, pedido: true });
  assert.match(t, /Ana/); assert.match(t, /Vera$/);
  assert.notEqual(t, textoParaCliente({ cliente: 'Ana', firma: 'Vera', cuantos: 2, aprobar: true, corregidos: false, pedido: true }));
});

test('mandar los bocetos al cliente, esperar y anotar qué contestó', async (t) => {
  if (!(await call('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return; }
  bien(await call('PUT', '/integrations/bocetos', { carpeta: 'https://drive.google.com/drive/folders/0ARaizDeBocetos123', usuario: 'bocetos@formas.ar' }));
  const antes = bien(await call('GET', '/produccion/config'));
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  bien(await call('PUT', '/produccion/config', { replica_clickup: false }));
  const vera = await usuario('vera', { profile: 'comercial' }), otra = await usuario('otra', { profile: 'comercial' });
  const ceci = await usuario('ceci', { perfiles: ['produccion'] }), marta = await usuario('marta', { perfiles: ['marketing'] });
  const mira = await usuario('mira', { role: 'viewer', profile: 'comercial' });
  bien(await call('PATCH', `/users/${mira.id}`, { ve: 'todos' }));
  const dom = `cliente${RUN}.com`;
  const emp = bien(await call('POST', '/records/company', { props: { name: `Cliente ${RUN}`, domain: dom, owner_id: vera.id } }), 201);
  const ana = bien(await call('POST', '/records/contact', { props: { firstname: 'Ana', lastname: RUN, origen_del_contacto: 'Referido', email: `ana@${dom}`, owner_id: vera.id }, associations: [emp.id] }), 201);
  const beto = bien(await call('POST', '/records/contact', { props: { firstname: 'Beto', lastname: RUN, origen_del_contacto: 'Referido', owner_id: vera.id }, associations: [emp.id] }), 201);
  const npdv = String(700000 + Math.floor(Math.random() * 90000));
  const ped = bien(await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15', owner_id: vera.id }, associations: [emp.id] }), 201);
  const P = [['GOR', 'Gorra'], ['TAZ', 'Taza'], ['BOT', 'Botella']].map(([k, n]) => [`${k}${RUN}`, `${n} ${RUN}`]);
  sql(`DELETE FROM settings WHERE key = 'clickup_estados';
    UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${P.map(([k, n], i) => `(${ped.id}, ${i}, '${k}', '${n}', 10)`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await call('POST', '/integrations/clickup/sync', {});
  const [gorra, taza] = [await subir(ped.id, ...P[0]), await subir(ped.id, ...P[1])];
  const ruta = `/records/order/${ped.id}/bocetos/cliente`;
  const ver = async (como = vera) => bien(await call('GET', ruta, undefined, como));
  const mandar = (b, como = vera) => call('POST', ruta, { asunto: `Bocetos ${RUN}`, ...b }, como);
  const cargados = async () => new Map(bien(await call('GET', `/records/order/${ped.id}/bocetos`, undefined, vera)).bocetos.map((b) => [b.id, b]));
  const art = async (i) => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.record_id === ped.id).articulos.find((a) => a.nombre === P[i][1]);

  // Lo que se ofrece: cada producto con su último boceto, y los contactos de la empresa sin elegir ninguno.
  const m = await ver();
  assert.deepEqual(m.productos.map((p) => [p.clave, p.cantidad, p.boceto?.id ?? null]), [[P[0][0], 10, gorra.id], [P[1][0], 10, taza.id], [P[2][0], 10, null]]);
  assert.deepEqual([m.sugerido, m.contactos.map((c) => [c.id, c.de]).sort()], [null, [[ana.id, 'empresa'], [beto.id, 'empresa']].sort()]);
  assert.deepEqual([m.puede_mandar, m.desde, m.dominio, m.cc], [true, vera.email, dom, []]);
  // Quién no puede: lo dice al abrir y al mandar.
  const ids = [gorra.id, taza.id];
  assert.equal((await ver(mira)).puede_mandar, false);
  for (const u of [mira, ceci, marta, otra]) assert.equal((await mandar({ contact_id: ana.id, bocetos: ids }, u)).status, 403, u.name);

  // Lo que falta o no corresponde. Nada de esto sale.
  no(await mandar({ contact_id: ana.id, bocetos: [] }), 400, /al menos un boceto/);
  no(await mandar({ bocetos: ids }), 400, /para quién/);
  no(await mandar({ contact_id: beto.id, bocetos: ids }), 400, /no tiene mail/);
  no(await mandar({ mail: `nadie@${dom}`, bocetos: ids }), 400, /nombre/);
  no(await mandar({ contact_id: 999999999, bocetos: ids }), 400, /no es del pedido/);
  no(await mandar({ mail: 'a@b.com\r\nBcc: x@y.com', nombre: 'X', bocetos: ids }), 400, /no es un mail/);
  const bor = bien(await mandar({ mail: 'alguien@otrolado.com', nombre: 'Alguien', bocetos: ids, borrador: true }));
  assert.equal(bor.enviado, false); assert.match(bor.avisos.join(), /no es de/);
  assert.equal(g.gmail.mails.length, 0);

  // A una casilla propia: sale como prueba y no cambia nada.
  assert.equal(bien(await mandar({ mail: vera.email, bocetos: ids })).prueba, true);
  assert.equal(g.gmail.mails.length, 1);
  assert.deepEqual([(await cargados()).get(gorra.id).cliente, (await ver()).sugerido, (await art(0)).boceto], [null, null, 'aprobado']);

  // Al cliente: adjuntos e imágenes, una sola vez, y los productos quedan esperando.
  const clave = `prueba-${RUN}`;
  const envio = { contact_id: ana.id, bocetos: ids, clave };
  assert.equal(bien(await mandar(envio)).enviado, true);
  assert.equal(bien(await mandar(envio)).ya_estaba, true);
  assert.equal(g.gmail.mails.length, 2, 'repetir la llamada no lo manda dos veces');
  const primero = g.gmail.mails[1];
  assert.equal(primero.de, vera.email);
  assert.match(primero.crudo, new RegExp(`To: <ana@${dom}>`));
  assert.equal(primero.crudo.match(/Content-Disposition: attachment/g).length, 2);
  assert.equal(primero.crudo.match(/Content-ID: <boceto-/gi).length, 2);
  let bs = await cargados();
  assert.deepEqual([bs.get(gorra.id).cliente, bs.get(taza.id).cliente, (await art(0)).boceto], ['espera', 'espera', 'esperando_cliente']);
  const esperando = async (como) => bien(await call('GET', '/bocetos/esperando', undefined, como)).bocetos.filter((b) => b.de.id === ped.id).length;
  assert.deepEqual([await esperando(vera), await esperando(otra)], [2, 0]);
  // La persona queda en el pedido y es la que se propone.
  let v = await ver();
  assert.deepEqual([v.sugerido, v.contactos[0].id, v.contactos[0].de], [ana.id, ana.id, 'pedido']);

  // Producción: pregunta antes de imprimir y no traba.
  const pasar = (id, valor, extra) => call('PATCH', `/produccion/${id}`, { campo: 'estado', valor, ...extra }, ceci);
  const deGorra = (await art(0)).task_id;
  bien(await pasar(deGorra, 'en el impresor'));
  const corta = await pasar(deGorra, 'impresión aprobada');
  assert.deepEqual([corta.status, corta.data.falta_boceto], [409, true]);
  assert.match(corta.data.error, /cliente/);
  bien(await pasar(deGorra, 'impresión aprobada', { boceto: 'falta' }));
  assert.deepEqual([(await art(0)).estado, (await art(0)).boceto], ['impresión aprobada', 'esperando_cliente'], 'sigue a la vista');

  // Lo que contesta se lee del mismo hilo, sin lo citado.
  sql(`INSERT INTO activities (type, direction, subject, body, occurred_at, thread_id, external_id, meta) VALUES ('email', 'in', 'Re: Bocetos', 'La gorra perfecta. A la taza agrandale el logo.' || char(10) || char(10) || 'El jue, 24 dic 2026, Vera escribió:' || char(10) || '> Hola Ana', '2999-01-01T00:00:00.000Z', '${primero.hilo}', '<re-${RUN}@x>', '{"from":"ana@${dom}"}');
    INSERT INTO activity_links (activity_id, record_id, object_type) SELECT id, ${ana.id}, 'contact' FROM activities WHERE external_id = '<re-${RUN}@x>'`);
  v = await ver();
  const e = v.envios[0];
  assert.deepEqual([e.para, e.confirmado, e.pide_aprobar, e.contesto.map((c) => c.texto)], [`ana@${dom}`, true, true, ['La gorra perfecta. A la taza agrandale el logo.']]);
  const anotar = (respuestas, como = vera) => call('POST', `/bocetos/envios/${e.id}/respuesta`, { respuestas, mail_id: e.contesto[0].id }, como);
  no(await anotar([{ boceto_id: taza.id, respuesta: 'cambios' }]), 400, /qué cambios/);
  no(await anotar([{ boceto_id: 999999999, respuesta: 'aprobado' }]), 400, /no iba/);
  assert.equal((await anotar([{ boceto_id: taza.id, respuesta: 'aprobado' }], ceci)).status, 403);
  assert.equal((await anotar([{ boceto_id: taza.id, respuesta: 'aprobado' }], otra)).status, 403);
  const r = bien(await anotar([{ boceto_id: gorra.id, respuesta: 'aprobado' }, { boceto_id: taza.id, respuesta: 'cambios', comentario: 'Logo más grande' }]));
  assert.deepEqual([r.aprobados, r.cambios], [1, 1]);
  bs = await cargados();
  assert.deepEqual([bs.get(gorra.id).cliente, bs.get(taza.id).estado, bs.get(taza.id).cliente, bs.get(taza.id).cliente_dijo], ['aprobado', 'para_aprobar', 'cambios', 'Logo más grande']);
  assert.deepEqual([(await art(0)).boceto, (await art(1)).boceto], ['aprobado', 'para_aprobar']);

  // La versión corregida no figura aprobada: falta mandarla. La anterior ya no se puede mandar.
  const taza2 = await subir(ped.id, ...P[1], `Taza corregida ${RUN}.pdf`);
  assert.deepEqual([(await cargados()).get(taza2.id).cliente, (await art(1)).boceto], ['mandar', 'esperando_cliente']);
  no(await mandar({ contact_id: ana.id, bocetos: [taza.id] }), 409, /último/);
  bien(await mandar({ contact_id: ana.id, bocetos: [taza2.id] }));
  const segundo = g.gmail.mails[2];
  assert.deepEqual([segundo.tipo, segundo.hilo], ['multipart', primero.hilo], 'sigue la misma conversación');
  assert.match(segundo.crudo, /In-Reply-To: </);
  // Marcarlo aprobado desde Producción deja de esperar.
  bien(await call('POST', '/produccion/boceto', { tareas: [(await art(1)).task_id], boceto: 'aprobado' }, ceci));
  assert.equal((await art(1)).boceto, 'aprobado');
  assert.equal(await esperando(vera), 0);

  // Alguien nuevo queda como contacto de la empresa; solo para que lo tenga, no espera. Si Gmail lo rechaza, no cambia nada.
  const suelto = await subir(ped.id, null, `Bolsa ${RUN}`);
  g.gmail.falla = 400;
  no(await mandar({ mail: `caro@${dom}`, nombre: 'Caro Díaz', bocetos: [suelto.id] }), 502, /no salió/);
  g.gmail.falla = null;
  assert.equal((await cargados()).get(suelto.id).cliente, null);
  bien(await mandar({ mail: `caro@${dom}`, nombre: 'Caro Díaz', bocetos: [suelto.id], aprobar: false }));
  assert.equal((await cargados()).get(suelto.id).cliente, null);
  assert.ok((await ver()).contactos.some((c) => c.email === `caro@${dom}` && c.nombre === 'Caro Díaz'));
  const linea = (await call('GET', `/records/order/${ped.id}/timeline?types=email`)).data;
  assert.equal((linea.activities ?? linea).filter((a) => a.subject === `Bocetos ${RUN}`).length, 3, 'los tres al cliente; la prueba no');

  // Desde Claude, con los mismos permisos y en dos pasos.
  const claude = async (u) => {
    const { token } = (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data;
    return async (name, args = {}, method = 'tools/call') => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: name ? { name, arguments: args } : {} }) })).json()).result;
  };
  const datos = (x) => { assert.ok(!x.isError, x.content?.[0]?.text); return x.structuredContent ?? JSON.parse(x.content[0].text); };
  const deVera = await claude(vera), deMarta = await claude(marta), deOtra = await claude(otra), n = g.gmail.mails.length;
  const args = { type: 'order', id: ped.id, bocetos: [gorra.id], contact_id: ana.id, asunto: `Claude ${RUN}` };
  assert.equal(datos(await deVera('bocetos_cliente', { type: 'order', id: ped.id })).sugerido != null, true);
  assert.equal(datos(await deVera('bocetos_cliente_mandar', args)).enviado, false);
  assert.equal(g.gmail.mails.length, n, 'sin mandar: true no sale');
  assert.equal(datos(await deVera('bocetos_cliente_mandar', { ...args, mandar: true })).enviado, true);
  assert.equal(datos(await deVera('bocetos_esperando')).bocetos.filter((b) => b.de.id === ped.id).length, 1);
  const ult = datos(await deVera('bocetos_cliente', { type: 'order', id: ped.id })).envios[0];
  assert.equal(datos(await deVera('bocetos_cliente_respuesta', { envio_id: ult.id, respuestas: [{ boceto_id: gorra.id, respuesta: 'aprobado' }] })).aprobados, 1);
  // Aprobarlo a mano en el visor, también.
  bien(await mandar({ contact_id: ana.id, bocetos: [gorra.id] }));
  assert.equal(await esperando(vera), 1);
  bien(await call('PATCH', `/bocetos/${gorra.id}`, { estado: 'aprobado' }, vera));
  assert.deepEqual([await esperando(vera), (await art(0)).boceto], [0, 'aprobado']);
  assert.equal((await deOtra('bocetos_cliente_mandar', { ...args, mandar: true })).isError, true);
  assert.ok(!(await deMarta(null, {}, 'tools/list')).tools.some((x) => /^bocetos_(cliente|esperando)/.test(x.name)));
});
