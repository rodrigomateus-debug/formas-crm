// Cotizaciones de formas.shop (STP) en el Hub: qué ve y qué puede hacer la clave de STP, que una cotización entre una sola
// vez, qué cambia (y qué no) en el negocio, las que llegan sin negocio y el conector. Datos inventados.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { DatoMalo, leerCotizacion, sinContacto, totalDesde } from '../src/worker/cotizacionesCalc.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t && (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(t) : t };
};
const api = (method, path, body, user) => call(method, `/api${path}`, body, user ? { 'x-dev-user': user } : {});
const st = {};
const stp = (method, path, body, clave = st.clave) => call(method, `/hooks/stp${path}`, body, clave ? { authorization: `Bearer ${clave}` } : {});
let n = 0;
const cot = (extra = {}) => ({
  id: `${RUN}-${++n}`, numero: `C${n}`, comercial: st.ana?.email, negocio: null, cliente: 'Café del Puerto', link: `https://formas.shop/app/order-cotization/detail/${n}`, moneda: 'ARS',
  productos: [{ sku: 'BOT1', nombre: 'Botella térmica', opciones: [{ cantidad: 100, precio_unitario: 900 }, { cantidad: 30, precio_unitario: 1000 }] }, { nombre: 'Cuaderno A5', opciones: [{ cantidad: 50, precio_unitario: 200.5 }] }],
  ...extra,
});
const TOTAL = 30 * 1000 + 50 * 200.5;
const deal = async (nombre, user, props = {}) => {
  const r = await api('POST', '/records/deal', { props: { dealname: `${nombre} ${RUN}`, ...props } }, user);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const ver = async (id) => (await api('GET', `/records/deal/${id}`)).data.record;
const notas = async (id) => {
  const d = (await api('GET', `/records/deal/${id}/timeline`)).data;
  return (d.activities ?? d).filter((a) => a.type === 'note' && /formas\.shop/.test(a.subject ?? ''));
};

before(async () => {
  const usuario = async (nombre, mail, extra = {}) => {
    const r = await api('POST', '/users', { email: mail, name: `${nombre} ${RUN}`, profile: 'comercial', role: 'member', ...extra });
    assert.ok(r.data.id, JSON.stringify(r.data));
    return { ...r.data, email: mail };
  };
  st.ana = await usuario('Ana', `ana.${RUN}@formas.ar`);
  st.bea = await usuario('Bea', `bea.${RUN}@formas.ar`);
  st.pro = await usuario('Pro', `pro.${RUN}@formas.ar`, { profile: 'produccion' });
  const k = await api('POST', '/stp/claves', { nombre: `Prueba ${RUN}` });
  assert.equal(k.status, 201);
  assert.match(k.data.clave, /^fstp_\w{40,}$/);
  Object.assign(st, { clave: k.data.clave, claveId: k.data.id });
});

test('lectura del cuerpo: total desde, links de la tienda y datos malos con su campo', () => {
  const c = leerCotizacion(cot());
  assert.equal(totalDesde(c.productos), TOTAL);
  assert.deepEqual(c.productos[0].opciones.map((o) => o.cantidad), [30, 100]);
  const campo = (extra) => { try { leerCotizacion(cot(extra)); } catch (e) { assert.ok(e instanceof DatoMalo); return e.campo; } return null; };
  for (const link of ['http://formas.shop/x', 'https://formas.shop.malo.com/x', 'javascript:alert(1)', 'https://a@formas.shop/x', 'https://otraformas.shop/x', '']) assert.equal(campo({ link }), 'link', link);
  assert.equal(campo({ link: 'https://www.stpo.com.ar/x' }), null);
  assert.equal(campo({ productos: [{ nombre: 'X', opciones: [{ cantidad: 10, precio_unitario: '1.500' }] }] }), 'productos[0].opciones[0].precio_unitario');
  assert.equal(campo({ actualizada: '2026-12-23 10:00' }), 'actualizada');
  assert.equal(campo({ comercial: 'ana' }), 'comercial');
  assert.equal(campo({ negocio: '12a' }), 'negocio');
  assert.equal(sinContacto('+54 9 11 5555-1234 - Botellas - 300'), '··· - Botellas - 300');
  assert.equal(sinContacto('ana@cliente.com - Mochilas 2026'), '··· - Mochilas 2026');
});

test('la clave: sin ella no entra, no abre nada más, y los tokens del Hub no sirven acá', async () => {
  assert.equal((await stp('GET', '/negocios?comercial=x@formas.ar', undefined, null)).status, 401);
  assert.equal((await stp('GET', '/negocios?comercial=x@formas.ar', undefined, 'fstp_inventada')).status, 401);
  const tok = (await api('POST', '/tokens', { name: `api ${RUN}`, source: 'api' })).data.token;
  assert.equal((await stp('GET', '/negocios?comercial=x@formas.ar', undefined, tok)).status, 401);
  for (const ruta of ['/hooks/bundle', '/hooks/darwin']) {
    const r = await call('POST', ruta, { contact: { firstname: 'X' } }, { authorization: `Bearer ${st.clave}` });
    assert.equal(r.status, 401, ruta);
  }
  const m = await call('POST', `/mcp/${st.clave}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(m.status, 401);
  assert.equal((await stp('GET', '/otra')).status, 404);
  // Las claves son de los administradores, y no se vuelven a ver.
  for (const u of [st.ana.email, st.pro.email]) {
    assert.equal((await api('GET', '/stp/config', undefined, u)).status, 403);
    assert.equal((await api('POST', '/stp/claves', {}, u)).status, 403);
    assert.equal((await api('PUT', '/stp/mails', { mail: 'x@y.com', user_id: 1 }, u)).status, 403);
  }
  assert.ok(!JSON.stringify((await api('GET', '/stp/config')).data).includes(st.clave));
});

test('negocios: solo los abiertos de ella, con lo mínimo y sin teléfonos ni mails', async () => {
  const emp = (await api('POST', '/records/company', { props: { name: `Estudio Álamos ${RUN}` } }, st.ana.email)).data;
  st.uno = await deal('Botellas', st.ana.email, { amount: 1234567 });
  await api('POST', '/associations', { from_id: st.uno.id, to_id: emp.id }, st.ana.email);
  st.dos = await deal('+54 9 11 5555-1234 Mochilas', st.ana.email);
  st.deBea = await deal('Cuadernos', st.bea.email);
  const r = await stp('GET', `/negocios?comercial=${encodeURIComponent(st.ana.email.toUpperCase())}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.negocios.map((x) => x.numero).sort(), [st.uno.id, st.dos.id].sort());
  for (const x of r.data.negocios) assert.deepEqual(Object.keys(x).sort(), ['cliente', 'nombre', 'numero']);
  assert.ok(!/5555|1234567|@/.test(JSON.stringify(r.data)), JSON.stringify(r.data));
  // Buscar: por nombre, por cliente sin tildes y por número. El mail del otro dominio de Formas es la misma persona.
  const buscar = async (q, mail = st.ana.email) => (await stp('GET', `/negocios?comercial=${mail}&buscar=${encodeURIComponent(q)}`)).data.negocios.map((x) => x.numero);
  assert.deepEqual(await buscar('mochilas'), [st.dos.id]);
  assert.deepEqual(await buscar(`estudio alamos ${RUN}`), [st.uno.id]);
  assert.deepEqual(await buscar(String(st.uno.id), `ana.${RUN}@formaspublicitarias.com`), [st.uno.id]);
  assert.deepEqual(await buscar('cuadernos'), []);
  assert.equal((await stp('GET', '/negocios?comercial=nadie@formas.ar')).data.codigo, 'comercial_desconocida');
  assert.equal((await stp('GET', '/negocios')).data.campo, 'comercial');
});

test('una cotización entra una sola vez; si cambia es otra versión; una vieja no pisa', async () => {
  const c = cot({ negocio: st.dos.id, actualizada: '2026-12-23T10:00:00-03:00' });
  let r = await stp('POST', '/cotizaciones', c);
  assert.deepEqual([r.status, r.data], [200, { ok: true, resultado: 'creada', version: 1, vinculada: true, negocio: st.dos.id }]);
  const etapa = st.dos.props.dealstage;
  let d = await ver(st.dos.id);
  assert.equal(d.props.amount, TOTAL);
  assert.equal(String(d.props.cotizacion_adjuntada_al_negocio), 'true');
  assert.equal(d.props.dealstage, etapa, 'no mueve la etapa');
  assert.equal((await stp('POST', '/cotizaciones', c)).data.resultado, 'sin_cambios');

  const c2 = { ...c, actualizada: '2026-12-23T11:00:00-03:00', productos: [{ nombre: 'Botella térmica', opciones: [{ cantidad: 10, precio_unitario: 2000 }] }] };
  r = await stp('POST', '/cotizaciones', c2);
  assert.deepEqual([r.data.resultado, r.data.version], ['actualizada', 2]);
  assert.equal((await ver(st.dos.id)).props.amount, 20000, 'el monto era el de la versión anterior: se actualiza');
  assert.equal((await stp('POST', '/cotizaciones', c)).data.resultado, 'mas_vieja');

  // Un monto que puso ella no se pisa.
  await api('PATCH', `/records/deal/${st.dos.id}`, { props: { amount: 55555 } }, st.ana.email);
  r = await stp('POST', '/cotizaciones', { ...c2, actualizada: '2026-12-23T12:00:00-03:00', cliente: 'Otro nombre' });
  assert.equal(r.data.version, 3);
  assert.equal((await ver(st.dos.id)).props.amount, 55555);

  const ns = await notas(st.dos.id);
  assert.equal(ns.length, 1, 'una sola nota');
  assert.match(ns[0].body, /versión 3[\s\S]*https:\/\/formas\.shop\//);
  const l = (await api('GET', `/cotizaciones?negocio=${st.dos.id}`, undefined, st.ana.email)).data.cotizaciones;
  assert.equal(l.length, 1);
  assert.deepEqual(l[0].versiones.map((v) => v.version), [2, 1]);
});

test('el mismo envío dos veces a la vez queda en una sola', async () => {
  const c = cot({ negocio: st.uno.id });
  const rs = await Promise.all([1, 2, 3, 4].map(() => stp('POST', '/cotizaciones', c)));
  assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs));
  assert.equal(rs.filter((r) => r.data.resultado === 'creada').length, 1);
  assert.equal((await api('GET', `/cotizaciones?negocio=${st.uno.id}`)).data.cotizaciones.length, 1);
  assert.equal((await ver(st.uno.id)).props.amount, 1234567);
});

test('sin negocio, o con uno ajeno: se guarda, no dice por qué, le avisa y la elige en el Hub', async () => {
  const sinNada = await stp('POST', '/cotizaciones', cot());
  const ajeno = cot({ negocio: st.deBea.id });
  const rAjeno = await stp('POST', '/cotizaciones', ajeno);
  const noExiste = await stp('POST', '/cotizaciones', cot({ negocio: 999999999 }));
  for (const r of [sinNada, rAjeno, noExiste]) assert.deepEqual(r.data, { ok: true, resultado: 'creada', version: 1, vinculada: false, negocio: null });
  assert.equal((await notas(st.deBea.id)).length, 0);
  assert.equal((await ver(st.deBea.id)).props.amount ?? null, null);

  const lista = (await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.ana.email)).data.cotizaciones;
  assert.equal(lista.length, 3);
  const avisos = (await api('GET', '/notificaciones', undefined, st.ana.email)).data.items.filter((x) => x.kind === 'cotizacion_sin_negocio');
  assert.equal(avisos.length, 3);
  assert.equal((await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.bea.email)).data.cotizaciones.length, 0);
  assert.equal((await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.pro.email)).status, 403);
  assert.equal((await api('GET', `/cotizaciones?negocio=${st.uno.id}`, undefined, st.pro.email)).status, 403);

  const x = lista.find((y) => y.numero === ajeno.numero);
  assert.equal((await api('PATCH', `/cotizaciones/${x.id}`, { negocio: st.deBea.id }, st.ana.email)).status, 400, 'a uno ajeno no');
  assert.equal((await api('PATCH', `/cotizaciones/${x.id}`, { negocio: st.deBea.id }, st.bea.email)).status, 404, 'la de otra no');
  const nuevo = await deal('Para la cotización', st.ana.email);
  const ok = await api('PATCH', `/cotizaciones/${x.id}`, { negocio: nuevo.id }, st.ana.email);
  assert.equal(ok.data.negocio?.id, nuevo.id, JSON.stringify(ok.data));
  assert.equal((await ver(nuevo.id)).props.amount, TOTAL);
  // STP la vuelve a mandar con el negocio de antes: no deshace lo que ella eligió.
  const otra = await stp('POST', '/cotizaciones', { ...ajeno, cliente: 'Cambió' });
  assert.deepEqual([otra.data.version, otra.data.negocio], [2, nuevo.id]);
  // Cambiarla de negocio se lleva la nota.
  const mudada = await deal('Otro más', st.ana.email);
  await api('PATCH', `/cotizaciones/${x.id}`, { negocio: mudada.id }, st.ana.email);
  assert.deepEqual([(await notas(nuevo.id)).length, (await notas(mudada.id)).length], [0, 1]);
  await api('PATCH', `/cotizaciones/${x.id}`, { negocio: null }, st.ana.email);
  assert.equal((await notas(mudada.id)).length, 0);
  assert.equal((await api('PATCH', `/cotizaciones/${x.id}`, { descartada: true }, st.ana.email)).status, 200);
  assert.equal((await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.ana.email)).data.cotizaciones.length, 2);
});

test('un mail que el Hub no conoce: no se pierde; el administrador elige de quién es y va sola a su negocio', async () => {
  const mail = `tienda.${RUN}@formas.ar`;
  const d = await deal('Con mail raro', st.bea.email);
  const r = await stp('POST', '/cotizaciones', cot({ comercial: mail, negocio: d.id }));
  assert.equal(r.data.vinculada, false);
  assert.ok((await api('GET', '/stp/config')).data.sin_persona.some((x) => x.mail === mail));
  const p = await api('PUT', '/stp/mails', { mail, user_id: st.bea.id });
  assert.equal(p.data.cotizaciones, 1, JSON.stringify(p.data));
  assert.equal((await api('GET', `/cotizaciones?negocio=${d.id}`, undefined, st.bea.email)).data.cotizaciones.length, 1);
  assert.equal((await stp('GET', `/negocios?comercial=${mail}`)).status, 200);
});

test('datos malos: 400 con el campo; el registro no guarda datos del cliente', async () => {
  const r = await stp('POST', '/cotizaciones', cot({ link: 'https://otro.com/x' }));
  assert.deepEqual([r.status, r.data.codigo, r.data.campo], [400, 'dato_invalido', 'link']);
  assert.equal((await stp('POST', '/cotizaciones', '{mal')).status, 400);
  assert.equal((await stp('POST', '/cotizaciones', { ...cot(), relleno: 'x'.repeat(200_001) })).status, 413);
  const reg = (await api('GET', '/inbound')).data.filter((x) => x.source === 'stp');
  assert.ok(reg.length > 3);
  assert.ok(!/Café del Puerto|Botella|@/.test(JSON.stringify(reg)));
});

test('clave de prueba: negocios inventados y no guarda nada; apagada, no entra', async () => {
  const k = (await api('POST', '/stp/claves', { prueba: true })).data;
  assert.match(k.clave, /^fstp_prueba_/);
  const g = await stp('GET', `/negocios?comercial=${st.ana.email}&buscar=mochilas`, undefined, k.clave);
  assert.deepEqual([g.data.prueba, g.data.negocios.map((x) => x.numero)], [true, [900000002]]);
  const c = cot({ negocio: 900000002, numero: `PRUEBA${RUN}` });
  assert.equal((await stp('POST', '/cotizaciones', c, k.clave)).data.vinculada, true);
  assert.ok(!JSON.stringify((await api('GET', '/cotizaciones?sin_negocio=1&todas=1')).data).includes(`PRUEBA${RUN}`));
  assert.equal((await stp('POST', '/cotizaciones', { ...c, link: 'x' }, k.clave)).status, 400);
  await api('PATCH', `/stp/claves/${k.id}`, { activa: false });
  assert.equal((await stp('GET', '/negocios?comercial=a@formas.ar', undefined, k.clave)).status, 401);
});

test('conector: ver, vincular y la configuración, con los mismos permisos', async () => {
  const mcp = async (u, name, args) => {
    const tok = (await api('POST', '/tokens', { name: `mcp ${RUN}`, source: 'mcp', user_id: u })).data.token;
    return (await call('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).data;
  };
  const yo = (await api('GET', '/me')).data.id;
  const l = JSON.parse((await mcp(st.ana.id, 'cotizaciones_shop', {})).result.content[0].text);
  assert.equal(l.cotizaciones.length, 2);
  const v = await mcp(st.ana.id, 'cotizacion_shop_vincular', { id: l.cotizaciones[0].id, negocio_id: st.uno.id });
  assert.ok(!v.result.isError, JSON.stringify(v));
  assert.equal((await api('GET', `/cotizaciones?negocio=${st.uno.id}`)).data.cotizaciones.length, 2);
  const no = await mcp(st.ana.id, 'stp_config', {});
  assert.ok(no.error || no.result.isError);
  assert.ok((await mcp(yo, 'stp_config', {})).result.content[0].text.includes(`Prueba ${RUN}`));
  await mcp(yo, 'stp_clave_activa', { id: st.claveId, activa: false });
  assert.equal((await stp('GET', `/negocios?comercial=${st.ana.email}`)).status, 401);
});
