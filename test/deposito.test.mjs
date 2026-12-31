// Perfil Depósito (pedido de Rodrigo del 15/12/2026; docs/DEPOSITO.md): los chicos de la mesa de producción y depósito ven solo
// «Hoy en el depósito» (lo que sale y entra, del Cronograma, sin montos). Entran con un código de 8 números, sin mail de Formas.
// Todo lo demás del Hub, por la API y por Claude, les queda cerrado. Datos inventados (el repositorio es público).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(7000000 + (Date.now() % 999999));   // número de PDV inventado, solo dígitos
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcp = (tok) => async (method, params) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
// Cada corrida entra desde una IP inventada distinta, así el freno de intentos fallidos no se arrastra entre corridas.
let ipN = 0;
const ip = () => `10.${(Date.now() >> 16) & 255}.${(Date.now() >> 8) & 255}.${++ipN}`;
const entrar = (codigo, desde = ip()) => fetch(`${CRM}/auth/codigo`, { method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-prueba-ip': desde }, body: new URLSearchParams({ codigo }).toString() });

test('perfil Depósito: sin mail, con código, y solo «Hoy en el depósito»', async () => {
  // Alta sin mail: el Hub le inventa uno que no sirve para Google (@deposito.invalid).
  const alta = await call('POST', '/users', { name: `Mesa ${RUN}`, role: 'member', perfiles: ['deposito'] });
  assert.equal(alta.status, 201, JSON.stringify(alta.data));
  const dep = alta.data;
  assert.match(dep.email, /@deposito\.invalid$/);
  assert.deepEqual(JSON.parse(dep.perfiles), ['deposito']);
  // Sin nombre no: es lo único que lo identifica.
  assert.equal((await call('POST', '/users', { role: 'member', perfiles: ['deposito'] })).status, 400);
  // Va solo: con otro perfil al lado queda solo Depósito.
  const mezcla = (await call('POST', '/users', { name: `Mezcla ${RUN}`, role: 'member', perfiles: ['deposito', 'logistica'] })).data;
  assert.deepEqual(JSON.parse(mezcla.perfiles), ['deposito']);
  const D = { 'x-dev-user': dep.email };

  // Lo suyo: quién es, la configuración mínima y el día.
  const me = await call('GET', '/me', undefined, D);
  assert.equal(me.status, 200);
  assert.equal(me.data.codigo_hash, undefined);
  const meta = await call('GET', '/meta', undefined, D);
  assert.equal(meta.status, 200);
  assert.deepEqual(meta.data.users.map((u) => u.id), [dep.id], 'no ve la lista de usuarios');
  const dia = await call('GET', '/deposito/dia?fecha=2026-12-15', undefined, D);
  assert.equal(dia.status, 200, JSON.stringify(dia.data));
  assert.equal(dia.data.hoy, '2026-12-15');
  assert.deepEqual(dia.data.dias.map((d) => d.nombre), ['atrasado', 'hoy', 'manana']);
  assert.equal(dia.data.dias[2].fecha, '2026-12-16');
  assert.ok(Array.isArray(dia.data.tarjetas));
  // El viernes, «mañana» es el lunes.
  assert.equal((await call('GET', '/deposito/dia?fecha=2026-12-18', undefined, D)).data.dias[2].fecha, '2026-12-21');
  assert.equal((await call('GET', '/deposito/dia?fecha=15-12-2026', undefined, D)).status, 400);

  // Todo lo demás, cerrado (lista blanca: lo nuevo que se agregue al Hub también).
  for (const [m, p, b] of [['GET', '/records/order'], ['GET', '/records/company'], ['GET', '/cronograma?desde=2026-12-14&hasta=2026-12-20'], ['GET', '/users'],
    ['GET', '/produccion'], ['GET', '/conversaciones'], ['GET', '/notificaciones'], ['POST', '/records/company', { props: { name: 'x' } }], ['POST', '/cronograma/bultos', {}]]) {
    const r = await call(m, p, b, D);
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.match(r.data.error, /no está en el perfil Depósito/, `${m} ${p}`);
  }

  // Quién más ve el día: admin, Logística y Producción. Ventas y Marketing no.
  const lu = await usuario('lu-dep', { profile: 'logistica' });
  const pepe = await usuario('pepe-dep', { profile: 'produccion' });
  const vende = await usuario('vende-dep', { profile: 'comercial' });
  const mk = await usuario('mk-dep', { perfiles: ['marketing'] });
  for (const u of [lu, pepe]) assert.equal((await call('GET', '/deposito/dia', undefined, { 'x-dev-user': u.email })).status, 200, u.name);
  assert.equal((await call('GET', '/deposito/dia')).status, 200, 'admin');
  for (const u of [vende, mk]) assert.equal((await call('GET', '/deposito/dia', undefined, { 'x-dev-user': u.email })).status, 403, u.name);

  // Claude: con el token de alguien de Depósito, solo deposito_dia.
  const deDep = mcp(await tokenDe(dep));
  const nombres = (await deDep('tools/list', {})).tools.map((t) => t.name);
  assert.deepEqual(nombres.sort(), ['deposito_boceto', 'deposito_bultos', 'deposito_buscar_pdv', 'deposito_chat', 'deposito_chat_escribir', 'deposito_controlar', 'deposito_dia', 'deposito_direccion', 'deposito_expresos', 'deposito_foto_real', 'deposito_rotulador', 'deposito_rotulo_cliente', 'deposito_rotulo_leer', 'deposito_rotulos']);
  const r = await deDep('tools/call', { name: 'deposito_dia', arguments: { fecha: '2026-12-15' } });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.equal(JSON.parse(r.content[0].text).hoy, '2026-12-15');
  assert.equal((await deDep('tools/call', { name: 'search_records', arguments: { object_type: 'company' } })).isError, true);
  // Ventas no la tiene; Logística sí, junto con todo lo suyo.
  assert.ok(!(await mcp(await tokenDe(vende))('tools/list', {})).tools.some((t) => t.name === 'deposito_dia'));
  const deLu = (await mcp(await tokenDe(lu))('tools/list', {})).tools.map((t) => t.name);
  assert.ok(deLu.includes('deposito_dia') && deLu.includes('cronograma_semana'));
});

test('perfil Depósito: el código de ingreso', async () => {
  const dep = (await call('POST', '/users', { name: `Codigo ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const lu = await usuario('lu-cod', { profile: 'logistica' });

  // Solo un administrador lo da, y solo a alguien de Depósito.
  assert.equal((await call('POST', `/users/${dep.id}/codigo`, {}, { 'x-dev-user': lu.email })).status, 403);
  assert.equal((await call('POST', `/users/${lu.id}/codigo`, {})).status, 400);
  const dado = await call('POST', `/users/${dep.id}/codigo`, {});
  assert.equal(dado.status, 200, JSON.stringify(dado.data));
  assert.match(dado.data.codigo, /^\d{8}$/);
  const fila = (await call('GET', '/users')).data.find((u) => u.id === dep.id);
  assert.equal(fila.tiene_codigo, true);
  assert.equal(fila.codigo_hash, undefined, 'la firma nunca sale de la base');

  // Con el código entra y la sesión es la suya.
  const ok = await entrar(dado.data.codigo);
  assert.equal(ok.status, 303);
  assert.equal(new URL(ok.headers.get('location'), CRM).pathname, '/');
  const sesion = ok.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('crm_sesion=') && c.length > 12);
  assert.ok(sesion, 'abre la sesión');
  const me = await (await fetch(`${CRM}/api/me`, { headers: { cookie: sesion } })).json();
  assert.equal(me.id, dep.id);
  // Con espacios o guiones también («1234 5678», como lo muestra la pantalla).
  assert.equal((await entrar(`${dado.data.codigo.slice(0, 4)} ${dado.data.codigo.slice(4)}`)).status, 303);
  assert.match((await entrar(`${dado.data.codigo.slice(0, 4)} ${dado.data.codigo.slice(4)}`)).headers.get('location'), /^\/$|\/$/);

  // Uno inventado no.
  const mal = await entrar(dado.data.codigo === '00000000' ? '11111111' : '00000000');
  assert.match(mal.headers.get('location'), /error=codigo/);

  // Un código nuevo reemplaza al anterior.
  const otro = (await call('POST', `/users/${dep.id}/codigo`, {})).data.codigo;
  assert.notEqual(otro, dado.data.codigo);
  assert.match((await entrar(dado.data.codigo)).headers.get('location'), /error=codigo/);
  assert.match((await entrar(otro)).headers.get('location'), /^\/$|\/$/);

  // Si le cambian el perfil, el código deja de servir.
  assert.equal((await call('PATCH', `/users/${dep.id}`, { perfiles: ['logistica'] })).status, 200);
  assert.match((await entrar(otro)).headers.get('location'), /error=codigo/);
  assert.equal((await call('PATCH', `/users/${dep.id}`, { perfiles: ['deposito'] })).status, 200);
  const tercero = (await call('POST', `/users/${dep.id}/codigo`, {})).data.codigo;
  // Sacarlo a mano, igual.
  assert.equal((await call('DELETE', `/users/${dep.id}/codigo`)).status, 200);
  assert.match((await entrar(tercero)).headers.get('location'), /error=codigo/);

  // Diez fallidos desde la misma IP frenan 15 minutos (aunque después pruebe uno bueno).
  const cuarto = (await call('POST', `/users/${dep.id}/codigo`, {})).data.codigo;
  const misma = ip();
  for (let i = 0; i < 10; i++) assert.match((await entrar(String(10000000 + i), misma)).headers.get('location'), /error=codigo/);
  assert.match((await entrar(cuarto, misma)).headers.get('location'), /error=intentos/);
  assert.match((await entrar(cuarto)).headers.get('location'), /^\/$|\/$/, 'desde otra IP, sí');
});

// Rodrigo 15/12/2026: «que tengan acceso al chat INTERNO únicamente para hablar con Producción y Logística».
test('perfil Depósito: el chat interno del pedido, y nada de la conversación de todos', async () => {
  const { execFileSync } = await import('node:child_process');
  const sql = (command) => enLaBase(command);
  const dep = (await call('POST', '/users', { name: `Chat ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const ceci = await usuario('ceci-dep', { profile: 'produccion' });
  const vende = await usuario('vende-chat', { profile: 'comercial' });
  const D = { 'x-dev-user': dep.email };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Mesa`, owner_id: vende.id } })).data;
  const sinProduccion = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Afuera` } })).data;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre) VALUES ('dep${RUN}', ${pedido.id}, 'dep${RUN}', 1, 'PDV prueba')`);
  const conv = `/records/order/${pedido.id}/conversacion`;
  assert.equal((await call('POST', conv, { body: 'Para el cliente: sale el jueves' }, { 'x-dev-user': ceci.email })).status, 201);
  const deCeci = await call('POST', conv, { body: `Ojo con las gorras @[${dep.name}](${dep.id})`, interno: true }, { 'x-dev-user': ceci.email });
  assert.equal(deCeci.status, 201, JSON.stringify(deCeci.data));

  // Ve solo lo interno.
  const chat = await call('GET', `/deposito/chat/${pedido.id}`, undefined, D);
  assert.equal(chat.status, 200, JSON.stringify(chat.data));
  assert.deepEqual(chat.data.mensajes.map((m) => m.body), [`Ojo con las gorras @[${dep.name}](${dep.id})`]);
  assert.deepEqual(chat.data.personas.map((p) => p.id), [ceci.id]);
  // Escribe (siempre interno) y Ceci lo ve en la pestaña Interno; la comercial no.
  const mio = await call('POST', `/deposito/chat/${pedido.id}`, { body: 'Las gorras están OK, 4 bultos', interno: false }, D);
  assert.equal(mio.status, 201, JSON.stringify(mio.data));
  const visto = (await call('GET', conv, undefined, { 'x-dev-user': ceci.email })).data.items.find((i) => i.id === mio.data.id);
  assert.equal(visto?.interno, true);
  assert.ok(!(await call('GET', conv, undefined, { 'x-dev-user': vende.email })).data.items.some((i) => i.id === mio.data.id));
  // Solo puede mencionar al equipo.
  assert.equal((await call('POST', `/deposito/chat/${pedido.id}`, { body: `@[${vende.name}](${vende.id}) mirá` }, D)).status, 400);
  // Leído.
  assert.equal((await call('POST', `/deposito/chat/${pedido.id}/leido`, { hasta: mio.data.id }, D)).status, 200);
  assert.equal((await call('GET', `/deposito/chat/${pedido.id}`, undefined, D)).data.leido_hasta, mio.data.id);
  // Una foto del problema.
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  const form = new FormData();
  form.set('archivo', new File([png], 'gorra.png', { type: 'image/png' }));
  const sub = await fetch(`${CRM}/api/deposito/chat/${pedido.id}/adjuntos`, { method: 'POST', headers: D, body: form });
  assert.equal(sub.status, 201);
  const adj = await sub.json();
  const conFoto = await call('POST', `/deposito/chat/${pedido.id}`, { body: 'Así vino una', adjuntos: [adj.id] }, D);
  assert.equal(conFoto.status, 201, JSON.stringify(conFoto.data));
  assert.equal((await fetch(`${CRM}/api/deposito/adjuntos/${adj.id}`, { headers: D })).status, 200);

  // La conversación de todos, cerrada (ni leerla ni escribirle), y un pedido que no pasa por el depósito tampoco.
  assert.equal((await call('GET', conv, undefined, D)).status, 403);
  assert.equal((await call('POST', conv, { body: 'hola', interno: true }, D)).status, 403);
  assert.equal((await call('GET', `/deposito/chat/${sinProduccion.id}`, undefined, D)).status, 404);
  // Ventas no entra a este chat.
  assert.equal((await call('GET', `/deposito/chat/${pedido.id}`, undefined, { 'x-dev-user': vende.email })).status, 403);

  // Claude, igual.
  const deDep = mcp(await tokenDe(dep));
  const nombres = (await deDep('tools/list', {})).tools.map((t) => t.name).sort();
  assert.deepEqual(nombres, ['deposito_boceto', 'deposito_bultos', 'deposito_buscar_pdv', 'deposito_chat', 'deposito_chat_escribir', 'deposito_controlar', 'deposito_dia', 'deposito_direccion', 'deposito_expresos', 'deposito_foto_real', 'deposito_rotulador', 'deposito_rotulo_cliente', 'deposito_rotulo_leer', 'deposito_rotulos']);
  const leer = await deDep('tools/call', { name: 'deposito_chat', arguments: { pedido_id: pedido.id } });
  assert.equal(leer.isError, undefined, leer.content?.[0]?.text);
  assert.equal(JSON.parse(leer.content[0].text).mensajes.length, 3);
  const esc = await deDep('tools/call', { name: 'deposito_chat_escribir', arguments: { pedido_id: pedido.id, texto: 'Listo para cargar' } });
  assert.equal(esc.isError, undefined, esc.content?.[0]?.text);
});

// Partes 2 y 3: la mesa marca cada producto (OK o problema, cuántos llegaron) y los bultos; Logística lo verifica o lo devuelve.
// Rodrigo 16/12/2026: «es importante también que marquen cuántas llegaron».
test('perfil Depósito: control por producto, cuántos llegaron, bultos y verificación de Logística', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const sql = (command) => enLaBase(command);
  const dep = (await call('POST', '/users', { name: `Control ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const lu = await usuario('lu-ctrl', { profile: 'logistica' });
  const pepe = await usuario('pepe-ctrl', { profile: 'produccion' });
  const D = { 'x-dev-user': dep.email }, L = { 'x-dev-user': lu.email };
  const DIA = '2026-11-18';
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · Control` } })).data;
  const P = `c${RUN}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${P}', ${pedido.id}, '${P}', 1, 'PDV', '${NPDV}', 'Cliente Prueba ${RUN}', 'en produccion')`);
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, ingreso_proveedor, entrega_real) VALUES
    ('${P}a', ${pedido.id}, '${P}', 0, 'Gorra ${RUN}', 100, 'listo para entregar', '${DIA}', '${DIA}'),
    ('${P}m', ${pedido.id}, '${P}', 0, 'Remera ${RUN} - M', 30, 'listo para entregar', '${DIA}', NULL),
    ('${P}l', ${pedido.id}, '${P}', 0, 'Remera ${RUN} - L', 20, 'listo para entregar', '${DIA}', NULL),
    ('${P}t', ${pedido.id}, '${P}', 0, 'Taza ${RUN}', 50, 'pedido al proveedor', '${DIA}', NULL)`);
  sql(`UPDATE produccion SET talle = CASE task_id WHEN '${P}m' THEN 'M' ELSE 'L' END, grupo_talle = 'remera' WHERE task_id IN ('${P}m', '${P}l')`);

  const dia = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data;
  const mias = dia.tarjetas.filter((t) => t.pdv === NPDV);
  const entra = mias.find((t) => t.sentido === 'entra'), sale = mias.find((t) => t.sentido === 'sale');
  assert.ok(entra && sale, JSON.stringify(mias.map((t) => t.clave)));
  assert.ok(dia.motivos.includes('Llegaron menos'));
  const gorraE = entra.productos.find((p) => p.nombre.startsWith('Gorra')), remera = entra.productos.find((p) => p.talles);
  assert.deepEqual(remera.talles.map((t) => [t.talle, t.cantidad]), [['M', 30], ['L', 20]]);
  assert.equal(gorraE.control, null);

  // Lo que entra pide cuántos llegaron.
  const ctl = (b, h = D) => call('POST', '/deposito/control', b, h);
  assert.equal((await ctl({ tarjeta: entra.clave, producto: gorraE.id, estado: 'ok' })).status, 400);
  let r = await ctl({ tarjeta: entra.clave, producto: gorraE.id, estado: 'ok', recibido: 100 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.control.estado, 'ok');
  // El «Todo OK» en lo que entra lo marca como llegado en el Cronograma (Rodrigo 16/12/2026). La gorra ya contaba como
  // llegada (está lista); la taza no, y con el OK pasa a llegada. Deshacer el control la vuelve a «por llegar».
  // Sin la réplica a ClickUp (como en producción desde el 09/12): el estado se cambia solo en el Hub.
  const cfgAntes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const taza = entra.productos.find((p) => p.nombre.startsWith('Taza'));
  assert.equal(taza.hecho, false);
  r = await ctl({ tarjeta: entra.clave, producto: taza.id, estado: 'ok', recibido: 50 });
  assert.equal(r.data.marcado_llegado, true, JSON.stringify(r.data));
  const conTaza = async () => (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === entra.clave);
  const yaLlego = await conTaza();
  assert.equal(yaLlego.productos.find((p) => p.id === taza.id).hecho, true);
  assert.ok(yaLlego.comercial, 'muestra de qué comercial es el pedido');
  // Comercial y Producción con su foto (Rodrigo 18/12/2026): la pantalla del Depósito no tiene la lista de usuarios.
  // Una persona de Producción con usuario (la foto de su cuenta) y otra solo de ClickUp (la foto de ClickUp).
  const CU = 800000000 + (Date.now() % 100000000);
  sql(`UPDATE users SET photo_url = 'https://ejemplo.test/comercial.png' WHERE id = (SELECT owner_id FROM records WHERE id = ${pedido.id})`);
  sql(`UPDATE users SET photo_url = 'https://ejemplo.test/pepe.png' WHERE id = ${pepe.id}`);
  sql(`INSERT OR REPLACE INTO clickup_personas (clickup_id, nombre, foto, user_id) VALUES (${CU}, 'Pepe ClickUp', NULL, ${pepe.id}), (${CU + 1}, 'Sole Foto ${RUN}', 'https://ejemplo.test/sole.png', NULL)`);
  sql(`UPDATE produccion SET asignados = '[${CU},${CU + 1}]' WHERE task_id = '${P}'`);
  const conFotos = await conTaza();
  assert.equal(conFotos.comercial_foto, 'https://ejemplo.test/comercial.png');
  assert.deepEqual(conFotos.produccion, [{ nombre: pepe.name, foto: 'https://ejemplo.test/pepe.png' }, { nombre: `Sole Foto ${RUN}`, foto: 'https://ejemplo.test/sole.png' }]);
  assert.deepEqual(conFotos.responsables, [pepe.name, `Sole Foto ${RUN}`], 'los nombres siguen como antes (conector)');
  assert.equal((await ctl({ tarjeta: entra.clave, producto: taza.id, estado: null })).data.control, null);
  assert.equal((await conTaza()).productos.find((p) => p.id === taza.id).hecho, false);
  // Si llegaron menos, queda como problema (sin foto: es una diferencia de cantidad) y avisa en el chat interno.
  r = await ctl({ tarjeta: entra.clave, producto: remera.id, estado: 'ok', recibido: { [remera.talles[0].id]: 30, [remera.talles[1].id]: 15 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.control.estado, 'problema');
  assert.equal(r.data.control.motivo, 'Llegaron menos');
  assert.deepEqual(r.data.control.recibido, { [remera.talles[0].id]: 30, [remera.talles[1].id]: 15 });
  let chat = (await call('GET', `/deposito/chat/${pedido.id}`, undefined, D)).data;
  assert.match(chat.mensajes.at(-1).body, /Llegaron menos\. Llegaron 45 de 50/);
  // Un daño pide foto; con la foto, va al chat.
  const gorraS = sale.productos[0];
  assert.match((await ctl({ tarjeta: sale.clave, producto: gorraS.id, estado: 'problema', motivo: 'Vino dañado' })).data.error, /foto/);
  assert.equal((await ctl({ tarjeta: sale.clave, producto: gorraS.id, estado: 'problema', motivo: 'Inventado' })).status, 400);
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  const form = new FormData();
  form.set('archivo', new File([png], 'golpe.png', { type: 'image/png' }));
  const adj = await (await fetch(`${CRM}/api/deposito/chat/${pedido.id}/adjuntos`, { method: 'POST', headers: D, body: form })).json();
  r = await ctl({ tarjeta: sale.clave, producto: gorraS.id, estado: 'problema', motivo: 'Vino dañado', nota: 'Dos con la visera doblada', adjuntos: [adj.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  chat = (await call('GET', `/deposito/chat/${pedido.id}`, undefined, D)).data;
  assert.equal(chat.mensajes.at(-1).adjuntos.length, 1);
  // Lo que sale no lleva «cuántos llegaron».
  assert.equal((await ctl({ tarjeta: sale.clave, producto: gorraS.id, estado: 'ok', recibido: 3 })).status, 400);
  r = await ctl({ tarjeta: sale.clave, producto: gorraS.id, estado: 'ok' });
  assert.equal(r.data.control.estado, 'ok');

  // Los bultos, desde la mesa: los ve el Cronograma.
  assert.equal((await call('POST', '/deposito/bultos', { tarjeta: sale.clave, c40: 2, c60: 1 }, D)).status, 200);
  const cron = (await call('GET', `/cronograma?desde=${DIA}&hasta=${DIA}`, undefined, L)).data;
  assert.deepEqual(cron.movimientos.find((m) => m.id === `${P}a:entrega`).bultos, { c40: 2, c60: 1, otros: 0 });
  // Y el día lo muestra con el control.
  const otra = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === sale.clave);
  assert.deepEqual(otra.bultos, { c40: 2, c60: 1, otros: 0 });
  assert.equal(otra.productos[0].control.estado, 'ok');

  // Bultos en renglones (16/12/2026): cantidad + medida + qué productos (uno, varios = combinados, ninguno = todo el pedido).
  const bul = (renglones) => call('POST', '/deposito/bultos', { tarjeta: entra.clave, renglones }, D);
  r = await bul([{ cantidad: 3, medida: '30x40', productos: [taza.id] }, { cantidad: 2, medida: '60x40', productos: [gorraE.id, remera.id] },
    { cantidad: 1, medida: 'otra', detalle: '30x50' }, { cantidad: 0, medida: '40x30' }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Con renglones a mano (combinados o generales), el total son esos; los de cada producto quedan como detalle.
  assert.deepEqual(r.data.bultos, { c40: 0, c60: 2, otros: 1 });
  assert.equal(r.data.renglones.length, 3);
  let conR = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === entra.clave);
  assert.deepEqual(conR.bultos, { c40: 0, c60: 2, otros: 1 });
  assert.deepEqual(conR.renglones.map((x) => [x.cantidad, x.medida, x.detalle, x.productos.length]), [[3, '40x30', null, 1], [2, '60x40', null, 2], [1, 'otra', '30x50', 0]]);
  // Solo por producto: el total es la suma de los productos.
  r = await bul([{ cantidad: 3, medida: '40x30', productos: [taza.id] }, { cantidad: 2, medida: '60x40', productos: [gorraE.id] }, { cantidad: 1, medida: '40x30', productos: [remera.id] }]);
  assert.deepEqual(r.data.bultos, { c40: 4, c60: 2, otros: 0 });
  // El total del PDV, en la búsqueda y en Producción: lo que entra y lo que sale, de todas sus tarjetas.
  const totalPdv = (await call('GET', `/deposito/buscar?pdv=${NPDV}`, undefined, D)).data.bultos;
  assert.deepEqual(totalPdv.entra, { c40: 4, c60: 2, otros: 0 });
  assert.deepEqual(totalPdv.sale, { c40: 2, c60: 1, otros: 0 });
  conR = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === entra.clave);
  assert.deepEqual(conR.renglones.map((x) => x.cantidad), [3, 2, 1]);
  const cronPdv = (await call('GET', `/cronograma?desde=${DIA}&hasta=${DIA}`, undefined, L)).data.movimientos.find((m) => m.pdv_task === P);
  assert.deepEqual(cronPdv.bultos_pdv.entra, { c40: 4, c60: 2, otros: 0 });
  assert.equal((await bul([{ cantidad: 1, medida: 'gigante' }])).status, 400);
  assert.equal((await bul([{ cantidad: 1, medida: '40x30', productos: ['no-existe:entrega'] }])).status, 404);
  // Cuántos entran por bulto (29/12/2026): los bultos se calculan, y queda guardado para los rótulos. Solo en los de un producto.
  const lleva = entra.productos.find((p) => p.id === taza.id).cantidad;
  r = await bul([{ medida: '40x30', productos: [taza.id], por_caja: lleva - 1 }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.renglones[0].cantidad, r.data.renglones[0].por_caja, r.data.bultos.c40], [2, lleva - 1, 2]);
  conR = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === entra.clave);
  assert.equal(conR.renglones[0].por_caja, lleva - 1);
  assert.equal((await bul([{ medida: '40x30', productos: [taza.id], por_caja: 0 }])).status, 400);
  assert.equal((await bul([{ cantidad: 1, medida: '40x30', por_caja: 5 }])).status, 400);
  // Cuánto va en cada bulto: uno por bulto, mayor que 0, de un solo producto y sin «cuántos entran».
  r = await bul([{ cantidad: 2, medida: '40x30', productos: [taza.id], por_bulto: [lleva - 3, 3] }]);
  assert.deepEqual(r.data.renglones[0].por_bulto, [lleva - 3, 3], JSON.stringify(r.data));
  for (const mal of [{ por_bulto: [1] }, { por_bulto: [0, 5] }, { por_bulto: 'x' }, { por_bulto: [1, 2], por_caja: 3 }, { por_bulto: [1, 2], productos: [] }]) assert.equal((await bul([{ cantidad: 2, medida: '40x30', productos: [taza.id], ...mal }])).status, 400, JSON.stringify(mal));
  // El total solo no alcanza para reemplazar el detalle, ni siquiera si se conserva la cantidad y cambia la medida.
  const claves = entra.productos.flatMap((p) => p.ids).reverse();
  const total = (b) => call('POST', '/cronograma/bultos', { claves, ...b }, L);
  assert.equal((await total({ c40: 2 })).status, 200, 'repetir lo mismo es inocuo');
  for (const b of [{ c40: 4 }, { c60: 2 }, {}]) {
    const cambio = await total(b);
    assert.equal(cambio.status, 409, JSON.stringify(cambio.data));
    assert.match(cambio.data.error, /Depósito/i);
  }
  assert.equal((await call('POST', '/deposito/bultos', { tarjeta: entra.clave, otros: 1 }, D)).status, 409);
  const cambioMcp = await mcp(await tokenDe(lu))('tools/call', { name: 'cronograma_accion', arguments: { accion: 'bultos', datos: { claves, c40: 8 } } });
  assert.ok(cambioMcp.isError);
  assert.match(cambioMcp.content[0].text, /Depósito/i);
  conR = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.clave === entra.clave);
  assert.deepEqual(conR.bultos, { c40: 2, c60: 0, otros: 0 });
  assert.deepEqual(conR.renglones, r.data.renglones);
  // Desde Claude, lo mismo.
  const conMcp = await mcp(await tokenDe(dep))('tools/call', { name: 'deposito_bultos', arguments: { tarjeta: entra.clave, renglones: [{ cantidad: 5, medida: '40x30', productos: [taza.id] }] } });
  assert.ok(!conMcp.isError, JSON.stringify(conMcp));
  assert.equal((await bul([])).status, 200);   // lista vacía: se sacan

  assert.equal((await total({ c60: 1 })).status, 200, 'sin detalle se puede volver a editar el total');
  assert.equal((await total({})).status, 200);

  // La «Foto real» de cada producto al salir o al entrar (Rodrigo 16/12/2026; opcional): va al chat interno y la ve Producción.
  const subirFoto = async () => { const f = new FormData(); f.set('archivo', new File([png], 'real.png', { type: 'image/png' }));
    return (await (await fetch(`${CRM}/api/deposito/chat/${pedido.id}/adjuntos`, { method: 'POST', headers: D, body: f })).json()).id; };
  const foto = (b, h = D) => call('POST', '/deposito/foto', b, h);
  const fr = await subirFoto();
  r = await foto({ tarjeta: sale.clave, producto: gorraS.id, adjunto: fr });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.foto_real.adjunto_id, fr);
  chat = (await call('GET', `/deposito/chat/${pedido.id}`, undefined, D)).data;
  assert.match(chat.mensajes.at(-1).body, /Foto real de «Gorra [^»]*» \(PDV \d+\), al salir\./);
  assert.equal(chat.mensajes.at(-1).adjuntos[0].id, fr);
  assert.equal((await foto({ tarjeta: sale.clave, producto: gorraS.id, adjunto: fr })).status, 400, 'una foto ya mandada no se reusa');
  assert.equal((await foto({ tarjeta: sale.clave, producto: gorraS.id, adjunto: 999999999 })).status, 400);
  let conFoto = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, L)).data.tarjetas.find((t) => t.clave === sale.clave);
  assert.equal(conFoto.productos[0].foto_real.adjunto_id, fr);
  sql(`UPDATE produccion SET unidad = 'CORPORATE' WHERE task_id = '${P}'`);
  const enProd = (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1', undefined, { 'x-dev-user': pepe.email })).data.pdvs.find((x) => x.task_id === P);
  assert.deepEqual(enProd?.fotos_reales?.map((x) => [x.adjunto_id, x.sentido]), [[fr, 'sale']]);
  assert.equal((await foto({ tarjeta: sale.clave, producto: gorraS.id, adjunto: await subirFoto() }, L)).status, 403, 'Logística no la saca');
  // Desde Claude, y sacarla.
  const fr2 = await subirFoto();
  const fotoMcp = await mcp(await tokenDe(dep))('tools/call', { name: 'deposito_foto_real', arguments: { tarjeta: entra.clave, producto: taza.id, adjunto: fr2 } });
  assert.ok(!fotoMcp.isError, JSON.stringify(fotoMcp));
  assert.equal((await foto({ tarjeta: sale.clave, producto: gorraS.id, adjunto: null })).data.foto_real, null);
  conFoto = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas;
  assert.equal(conFoto.find((t) => t.clave === sale.clave).productos[0].foto_real, null);
  assert.equal(conFoto.find((t) => t.clave === entra.clave).productos.find((p) => p.id === taza.id).foto_real.adjunto_id, fr2);

  // Logística no marca el control (no pisa lo que contó la mesa): solo verifica o devuelve. Tampoco ve la herramienta.
  assert.equal((await call('POST', '/deposito/control', { tarjeta: sale.clave, producto: gorraS.id, estado: 'problema', motivo: 'Otro', nota: 'x' }, L)).status, 403);
  assert.ok(!(await mcp(await tokenDe(lu))('tools/list', {})).tools.some((x) => x.name === 'deposito_controlar'));

  // Parte 3: verifica Logística (ni Depósito ni Producción).
  assert.equal((await call('POST', '/deposito/verificar', { tarjeta: entra.clave, accion: 'ok' }, D)).status, 403);
  assert.equal((await call('POST', '/deposito/verificar', { tarjeta: entra.clave, accion: 'ok' }, { 'x-dev-user': pepe.email })).status, 403);
  const pv = (await call('GET', `/deposito/dia?fecha=${DIA}&para_verificar=1`, undefined, L)).data.tarjetas.map((t) => t.clave);
  assert.ok(pv.includes(entra.clave) && pv.includes(sale.clave));
  assert.equal((await call('POST', '/deposito/verificar', { tarjeta: entra.clave, accion: 'devolver' }, L)).status, 400, 'devolver pide motivo');
  r = await call('POST', '/deposito/verificar', { tarjeta: entra.clave, producto: remera.id, accion: 'devolver', motivo: 'Contá de nuevo las L' }, L);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.productos[0].control.verificado, 'devuelto');
  assert.match((await call('GET', `/deposito/chat/${pedido.id}`, undefined, D)).data.mensajes.at(-1).body, /devolvió el control de «Remera/);
  r = await call('POST', '/deposito/verificar', { tarjeta: sale.clave, accion: 'ok' }, L);
  assert.equal(r.data.productos[0].control.verificado, 'ok');
  assert.equal(r.data.productos[0].control.verif_quien, lu.name);
  // La mesa vuelve a contar: se borra la verificación y vuelve a «para verificar».
  r = await ctl({ tarjeta: entra.clave, producto: remera.id, estado: 'ok', recibido: { [remera.talles[0].id]: 30, [remera.talles[1].id]: 20 } });
  assert.equal(r.data.control.estado, 'ok');
  assert.equal(r.data.control.verificado, null);
  const pv2 = (await call('GET', `/deposito/dia?fecha=${DIA}&para_verificar=1`, undefined, L)).data.tarjetas.map((t) => t.clave);
  assert.ok(pv2.includes(entra.clave) && !pv2.includes(sale.clave));
  // Deshacer el control.
  assert.equal((await ctl({ tarjeta: entra.clave, producto: gorraE.id, estado: null })).data.control, null);

  // Buscar el PDV en toda la base (Rodrigo 16/12/2026), aunque no sea de hoy: sus tarjetas con fecha y estado.
  const busR = await call('GET', `/deposito/buscar?pdv=${NPDV}`, undefined, D);
  const bus = busR.data;
  assert.equal(bus.encontrado, true);
  assert.ok(bus.tarjetas.some((t) => t.clave === entra.clave) && bus.tarjetas.some((t) => t.clave === sale.clave), JSON.stringify(bus.tarjetas.map((t) => t.clave)));
  assert.ok(bus.tarjetas.every((t) => t.pdv === NPDV));
  assert.equal((await call('GET', '/deposito/buscar?pdv=99999999', undefined, D)).data.encontrado, false);
  assert.equal((await call('GET', '/deposito/buscar?pdv=x', undefined, D)).status, 400);
  const vendeB = await usuario('vende-bus', { profile: 'comercial' });
  assert.equal((await call('GET', `/deposito/buscar?pdv=${NPDV}`, undefined, { 'x-dev-user': vendeB.email })).status, 403);

  // Claude.
  const deDep = mcp(await tokenDe(dep));
  const nombres = (await deDep('tools/list', {})).tools.map((t) => t.name).sort();
  assert.deepEqual(nombres, ['deposito_boceto', 'deposito_bultos', 'deposito_buscar_pdv', 'deposito_chat', 'deposito_chat_escribir', 'deposito_controlar', 'deposito_dia', 'deposito_direccion', 'deposito_expresos', 'deposito_foto_real', 'deposito_rotulador', 'deposito_rotulo_cliente', 'deposito_rotulo_leer', 'deposito_rotulos']);
  const busMcp = await deDep('tools/call', { name: 'deposito_buscar_pdv', arguments: { pdv: NPDV } });
  assert.ok(JSON.parse(busMcp.content[0].text).tarjetas.length >= 2);
  const viaMcp = await deDep('tools/call', { name: 'deposito_controlar', arguments: { tarjeta: entra.clave, producto: gorraE.id, estado: 'ok', recibido: 100 } });
  assert.equal(viaMcp.isError, undefined, viaMcp.content?.[0]?.text);
  const deLu = mcp(await tokenDe(lu));
  const pvMcp = await deLu('tools/call', { name: 'deposito_para_verificar', arguments: { fecha: DIA } });
  assert.ok(JSON.parse(pvMcp.content[0].text).tarjetas.some((t) => t.clave === entra.clave));
  const ver = await deLu('tools/call', { name: 'deposito_verificar', arguments: { tarjeta: entra.clave, accion: 'ok' } });
  assert.equal(ver.isError, undefined, ver.content?.[0]?.text);
});

// Recordar cuántos entran por bulto (Rodrigo 29/12/2026; docs/DEPOSITO.md): se sugiere en el próximo pedido del mismo producto.
test('perfil Depósito: recuerda cuántos entran por producto y caja, sin quedarse con un número raro', async () => {
  const dep = (await call('POST', '/users', { name: `Recuerda ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const D = { 'x-dev-user': dep.email }, DIA = '2026-11-20', taza = `Taza recordada ${RUN}`;
  const pdvs = [];
  for (let i = 0; i < 6; i++) {
    const n = String(6000000 + ((Date.now() + i) % 900000)), t = `rec${RUN}${i}`;
    const { id } = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${n} · Recuerda` } })).data;
    // El importador al final del nombre no cambia qué producto es.
    enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado, entrega_real) VALUES
      ('${t}', ${id}, '${t}', 1, 'PDV', '${n}', 'Recuerda ${RUN}', 'en produccion', NULL), ('${t}a', ${id}, '${t}', 0, '${taza}${i % 2 ? ' - Zecat' : ''}', NULL, NULL, 'listo para entregar', '${DIA}'),
      ('${t}g', ${id}, '${t}', 0, 'PRODUCCION SIMPLE HOGAR GENERICO', NULL, NULL, 'listo para entregar', '${DIA}');
      UPDATE produccion SET cantidad = 1000 WHERE task_id IN ('${t}a', '${t}g')`);
    pdvs.push(n);
  }
  const tarjeta = async (i) => (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((t) => t.pdv === pdvs[i] && t.sentido === 'sale');
  const prod = (t, re = /recordada/) => t.productos.find((p) => re.test(p.nombre));
  const cargar = async (i, por_caja, medida = '40x30', extra = {}, re) => {
    const t = await tarjeta(i);
    const r = await call('POST', '/deposito/bultos', { tarjeta: t.clave, renglones: [{ medida, productos: [prod(t, re).id], por_caja, ...extra }] }, D);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  };
  const antes = async (i = 5) => prod(await tarjeta(i)).entran_antes;
  assert.equal(await antes(), undefined);
  // Todo en una sola caja no dice cuántos más entraban, y un genérico sin describir no dice qué producto es.
  await cargar(0, 5000);
  assert.equal(await antes(), undefined);
  await cargar(0, 300, '40x30', {}, /GENERICO/);
  assert.equal(prod(await tarjeta(5), /GENERICO/).entran_antes, undefined);
  // Un PDV donde no hay nada para recordar (todo genérico) guarda los bultos igual: la base rechaza un lote vacío.
  const solo = String(6900000 + (Date.now() % 90000)), ts = `recs${RUN}`;
  const pedidoSolo = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${solo} · Genérico` } })).data;
  enLaBase(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado, cantidad, entrega_real) VALUES
    ('${ts}', ${pedidoSolo.id}, '${ts}', 1, 'PDV', '${solo}', 'Genérico ${RUN}', 'en produccion', NULL, NULL), ('${ts}g', ${pedidoSolo.id}, '${ts}', 0, 'PRODUCCION SIMPLE HOGAR GENERICO', NULL, NULL, 'listo para entregar', 1000, '${DIA}')`);
  pdvs.push(solo);
  await cargar(6, 300, '40x30', {}, /GENERICO/);
  assert.equal((await tarjeta(6)).renglones[0].cantidad, 4);
  // El autoguardado a medio escribir se pisa: queda lo último.
  await cargar(0, 30); await cargar(0, 300);
  assert.deepEqual(await antes(), [{ medida: '40x30', detalle: null, por_caja: 300, veces: 1 }]);
  await cargar(1, 300);
  await cargar(2, 7);   // un número raro, y es el más nuevo: no gana
  assert.deepEqual((await antes())[0], { medida: '40x30', detalle: null, por_caja: 300, veces: 2 });
  // Cada caja recuerda lo suyo, y la escrita a mano es la misma con o sin espacios.
  await cargar(3, 450, 'otra', { detalle: '50 × 50' }); await cargar(4, 450, 'otra', { detalle: '50x50' });
  assert.deepEqual((await antes()).map((a) => [a.medida, a.detalle, a.por_caja, a.veces]), [['40x30', null, 300, 2], ['otra', '50x50', 450, 2]]);
  // También en el Rotulador y desde Claude; y si se sacan los bultos, no queda.
  const rtl = (await call('GET', `/deposito/rotulador/pdv?pdv=${pdvs[5]}`, undefined, D)).data;
  assert.equal(rtl.entregas.flatMap((e) => e.productos).find((p) => /recordada/.test(p.nombre)).entran_antes[0].por_caja, 300);
  const claude = await mcp(await tokenDe(dep))('tools/call', { name: 'deposito_dia', arguments: { fecha: DIA } });
  assert.match(JSON.stringify(claude), /entran_antes/);
  for (const i of [0, 1, 2]) await call('POST', '/deposito/bultos', { tarjeta: (await tarjeta(i)).clave, renglones: [] }, D);
  assert.deepEqual((await antes()).map((a) => a.medida), ['otra']);
});
