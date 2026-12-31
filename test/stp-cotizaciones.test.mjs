// Cotizaciones de formas.shop (STP) en el Hub: qué ve y qué puede hacer la clave de STP, que una cotización entre una sola
// vez, qué cambia (y qué no) en el negocio, su PDF, el monto que se elige, las que llegan sin negocio y el conector. Datos inventados.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatoMalo, leerCotizacion, montoElegido, rangoDe, sinContacto } from '../src/worker/cotizacionesCalc.ts';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t && (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(t) : t };
};
const api = (method, path, body, user) => call(method, `/api${path}`, body, user ? { 'x-dev-user': user } : {});
const st = {};
// El freno es de 120 pedidos por minuto por conexión, y la prueba entera hace más: cada caso entra desde otra dirección.
let ip = '';
const otraIp = () => { ip = `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 250)).join('.')}`; };
beforeEach(otraIp);
const stp = (method, path, body, clave = st.clave) => call(method, `/hooks/stp${path}`, body, { 'cf-connecting-ip': ip, ...(clave ? { authorization: `Bearer ${clave}` } : {}) });
let n = 0;
const cot = (extra = {}) => ({
  id: `${RUN}-${++n}`, numero: `C${n}`, comercial: st.ana?.email, negocio: null, cliente: 'Café del Puerto', link: `https://formas.shop/app/order-cotization/detail/${n}`, moneda: 'ARS',
  productos: [{ sku: 'BOT1', nombre: 'Botella térmica', opciones: [{ cantidad: 100, precio_unitario: 900 }, { cantidad: 30, precio_unitario: 1000 }] }, { nombre: 'Cuaderno A5', opciones: [{ cantidad: 50, precio_unitario: 200.5 }] }],
  ...extra,
});
const pdf = (id, contenido, clave = st.clave) => fetch(`${BASE}/hooks/stp/cotizaciones/${encodeURIComponent(id)}/pdf`, { method: 'POST', headers: { 'content-type': 'application/pdf', 'cf-connecting-ip': ip, authorization: `Bearer ${clave}` }, body: contenido })
  .then(async (r) => ({ status: r.status, data: await r.json() }));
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

test('lectura del cuerpo: rango y monto elegido, links de la tienda y datos malos con su campo', () => {
  const c = leerCotizacion(cot());
  assert.deepEqual(rangoDe(c.productos), { opciones: 3, desde: 10025, hasta: 90000 });
  assert.equal(montoElegido(c.productos, [{ producto: 0, cantidad: 100 }, { producto: 1, cantidad: 50 }]).monto, 100025);
  for (const malo of [[], null, [{ producto: 0, cantidad: 31 }], [{ producto: 9, cantidad: 30 }], [{ producto: 0, cantidad: 30 }, { producto: 0, cantidad: 100 }]]) assert.throws(() => montoElegido(c.productos, malo), DatoMalo);
  assert.deepEqual(c.productos[0].opciones.map((o) => o.cantidad), [30, 100]);
  const campo = (extra) => { try { leerCotizacion(cot(extra)); } catch (e) { assert.ok(e instanceof DatoMalo); return e.campo; } return null; };
  for (const link of ['http://formas.shop/x', 'https://formas.shop.malo.com/x', 'javascript:alert(1)', 'https://a@formas.shop/x', 'https://otraformas.shop/x', '']) assert.equal(campo({ link }), 'link', link);
  for (const h of ['www.stpo.com.ar', 'soutexshop.stpo.com.ar', 'noestres.com.ar', 'www.noestres.com.ar', 'NoEstres.com.ar']) assert.equal(campo({ link: `https://${h}/app/order-cotization/detail/9` }), null, h);
  for (const h of ['otronoestres.com.ar', 'noestres.com.ar.malo.com', 'noestres.com', 'soutexshop-stpo.com.ar', 'malo.com/noestres.com.ar', 'noestres.com.ar@malo.com', 'noestres.com.ar:8443']) assert.equal(campo({ link: `https://${h}/x` }), 'link', h);
  assert.equal(campo({ link: 'http://noestres.com.ar/x' }), 'link', 'sin https, no');
  // El DEV de STP, solo con la clave de prueba; lo demás sigue igual de estricto.
  const dev = 'http://dev.braintive.com/app/order-cotization/detail/9';
  assert.equal(campo({ link: dev }), 'link');
  assert.equal(leerCotizacion(cot({ link: dev, link_pdf: dev }), true).link, dev);
  for (const link of ['http://formas.shop/x', 'http://braintive.com.malo.com/x', 'http://otrabraintive.com/x', 'ftp://dev.braintive.com/x', 'http://a@dev.braintive.com/x']) assert.throws(() => leerCotizacion(cot({ link }), true), DatoMalo, link);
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
  for (const x of r.data.negocios) assert.deepEqual(Object.keys(x).sort(), ['cliente', 'empresa', 'nombre', 'numero', 'url']);
  assert.ok(r.data.negocios.every((x) => x.url.endsWith(`/deals/${x.numero}`)));
  assert.ok(!/5555-|1234567|@/.test(JSON.stringify(r.data)), JSON.stringify(r.data));
  // La empresa: su nombre, o la razón social si está cargada. Un contacto no es una empresa, y sin ninguna va null.
  const empresa = async (id) => (await stp('GET', `/negocios?comercial=${st.ana.email}&buscar=${id}`)).data.negocios.find((x) => x.numero === id);
  assert.equal((await empresa(st.uno.id)).empresa, `Estudio Álamos ${RUN}`);
  assert.equal((await api('PATCH', `/records/company/${emp.id}`, { props: { razon_social: ` Álamos ${RUN} S.A. ` } }, st.ana.email)).status, 200);
  const conRazon = await empresa(st.uno.id);
  assert.deepEqual([conRazon.cliente, conRazon.empresa], [`Estudio Álamos ${RUN}`, `Álamos ${RUN} S.A.`]);
  await api('PATCH', `/records/company/${emp.id}`, { props: { razon_social: 'Compras 11 5555-1234' } }, st.ana.email);
  assert.equal((await empresa(st.uno.id)).empresa, null, 'con un teléfono adentro no se manda');
  await api('PATCH', `/records/company/${emp.id}`, { props: { razon_social: '' } }, st.ana.email);
  assert.equal((await empresa(st.dos.id)).empresa, null);
  const persona = (await api('POST', '/records/contact', { props: { firstname: `Marina${RUN}`, email: `marina.${RUN}@cliente.com`, origen_del_contacto: 'Contacto por email' } }, st.ana.email)).data;
  assert.ok(persona.id, JSON.stringify(persona));
  await api('POST', '/associations', { from_id: st.dos.id, to_id: persona.id }, st.ana.email);
  const conPersona = await empresa(st.dos.id);
  assert.deepEqual([/Marina/.test(conPersona.cliente), conPersona.empresa], [true, null], JSON.stringify(conPersona));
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
  const { negocio_url: url, ...resto } = r.data;
  assert.deepEqual([r.status, resto], [200, { ok: true, resultado: 'creada', version: 1, vinculada: true, negocio: st.dos.id }]);
  assert.ok(url.endsWith(`/deals/${st.dos.id}`));
  const etapa = st.dos.props.dealstage;
  let d = await ver(st.dos.id);
  assert.equal(d.props.amount ?? null, null, 'el monto no se carga solo');
  assert.equal(String(d.props.cotizacion_adjuntada_al_negocio), 'true');
  assert.equal(d.props.dealstage, etapa, 'no mueve la etapa');
  assert.equal((await stp('POST', '/cotizaciones', c)).data.resultado, 'sin_cambios');

  const c2 = { ...c, actualizada: '2026-12-23T11:00:00-03:00', productos: [{ nombre: 'Botella térmica', opciones: [{ cantidad: 10, precio_unitario: 2000 }] }] };
  r = await stp('POST', '/cotizaciones', c2);
  assert.deepEqual([r.data.resultado, r.data.version], ['actualizada', 2]);
  assert.equal((await stp('POST', '/cotizaciones', c)).data.resultado, 'mas_vieja');

  // Un monto que puso ella no se toca.
  await api('PATCH', `/records/deal/${st.dos.id}`, { props: { amount: 55555 } }, st.ana.email);
  r = await stp('POST', '/cotizaciones', { ...c2, actualizada: '2026-12-23T12:00:00-03:00', cliente: 'Otro nombre' });
  assert.equal(r.data.version, 3);
  assert.equal((await ver(st.dos.id)).props.amount, 55555);

  const ns = await notas(st.dos.id);
  assert.equal(ns.length, 1, 'una sola nota');
  assert.match(ns[0].body, /Versión 3[\s\S]*https:\/\/formas\.shop\//);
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
  for (const r of [sinNada, rAjeno, noExiste]) assert.deepEqual(r.data, { ok: true, resultado: 'creada', version: 1, vinculada: false, negocio: null, negocio_url: null });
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
  assert.equal((await ver(nuevo.id)).props.amount ?? null, null);
  assert.equal((await stp('GET', `/cotizaciones/${ajeno.id}`)).data.negocio, nuevo.id, 'la tienda se entera de lo que eligió en el Hub');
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

test('sin negocio: sugiere empresa y negocios parecidos, crea desde el conector sin duplicar y el aviso se cierra', async () => {
  const mcp = async (name, args, u = st.eva) => {
    const tok = (await api('POST', '/tokens', { name: `sug ${RUN}`, source: 'mcp', user_id: u.id })).data.token;
    const r = (await call('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).data.result;
    return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text);
  };
  const mail = `eva.${RUN}@formas.ar`;
  st.eva = { ...(await api('POST', '/users', { email: mail, name: `Eva ${RUN}`, profile: 'comercial', role: 'member' })).data, email: mail };
  const suyas = async () => (await api('GET', '/cotizaciones?sin_negocio=1', undefined, mail)).data.cotizaciones;
  const sug = async (id, u = mail) => api('GET', `/cotizaciones/${id}/sugerencias`, undefined, u);
  const sinLeer = async () => (await api('GET', '/notificaciones', undefined, mail)).data.items.filter((x) => x.kind === 'cotizacion_sin_negocio' && !x.leido_at).length;
  const pipes = (await api('GET', '/meta')).data.pipelines, libre = pipes.find((p) => !p.config.rules?.require_company).id, conEmpresa = pipes.find((p) => p.config.rules?.require_company).id;
  const seis = (ultimo) => ['Jarro', 'Asado', 'Termo', 'Mate', 'Taza', ultimo].map((x) => ({ sku: `${x}-${RUN}`, nombre: `${x} de prueba`, opciones: [{ cantidad: 100, precio_unitario: 1000 }] }));

  // La empresa se reconoce aunque la tienda la mande con S.R.L.; una ajena se nombra, con su dueña, y no se puede asociar.
  const emp = (await api('POST', '/records/company', { props: { name: `Vivero Sur ${RUN}` } }, mail)).data;
  await api('POST', '/records/company', { props: { name: `Óptica Norte ${RUN}` } }, st.bea.email);
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E1${RUN}`, cliente: `VIVERO SUR ${RUN} S.R.L.` }));
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E2${RUN}`, cliente: `Optica Norte ${RUN}` }));
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E3${RUN}`, cliente: null, productos: seis('Botella') }));
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E4${RUN}`, cliente: null, productos: seis('Mochila') }));
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E5${RUN}`, cliente: null, productos: seis('Botella').slice(0, 1) }));
  const l = await suyas(), id = (n) => l.find((x) => x.numero === `E${n}${RUN}`).id;
  assert.equal(await sinLeer(), 5);
  const uno = (await sug(id(1))).data;
  assert.equal(uno.empresa.id, emp.id, JSON.stringify(uno));
  assert.equal(uno.nombre, `Vivero Sur ${RUN} - Botella térmica y 1 más`);
  assert.deepEqual(uno.negocios, []);
  const dos = (await sug(id(2))).data;
  assert.equal(dos.empresa, null);
  assert.deepEqual(dos.empresas.map((e) => [e.igual, e.asociable, e.asignada_a]), [[true, false, `Bea ${RUN}`]]);
  assert.equal((await sug(id(1), st.bea.email)).status, 404, 'la de otra no');
  assert.equal((await sug(id(1), st.pro.email)).status, 403);

  // Crea con la empresa y sin monto; la de productos casi iguales después avisa, y no duplica sin confirmar.
  const c1 = await mcp('cotizacion_shop_crear_negocio', { id: id(1), propiedades: { amount: 999 } });
  assert.ok(c1.creado, JSON.stringify(c1));
  const d = (await api('GET', `/records/deal/${c1.negocio.id}`, undefined, mail)).data;
  assert.deepEqual([d.record.props.owner_id, d.record.props.amount ?? null, d.associations.company.map((x) => x.id)], [st.eva.id, null, [emp.id]]);
  assert.equal((await notas(c1.negocio.id)).length, 1);
  assert.match((await mcp('cotizacion_shop_crear_negocio', { id: id(1) })).error, /Ya está en el negocio/);
  // Un pipeline que pide empresa no la deja crear sin ella; en otro, sí.
  assert.match((await mcp('cotizacion_shop_crear_negocio', { id: id(3), pipeline: conEmpresa })).error, /empresa asociada/);
  const c3 = await mcp('cotizacion_shop_crear_negocio', { id: id(3), nombre: `Sin cliente ${RUN}`, pipeline: libre });
  assert.ok(c3.creado, JSON.stringify(c3));
  const c4 = await mcp('cotizacion_shop_crear_negocio', { id: id(4) });
  assert.equal(c4.creado, false);
  assert.deepEqual(c4.negocios.map((x) => [x.id, x.por]), [[c3.negocio.id, 'productos']]);
  assert.deepEqual((await sug(id(5))).data.negocios, [], 'un solo producto en común no alcanza');
  assert.ok((await mcp('cotizacion_shop_crear_negocio', { id: id(4), pipeline: libre, aunque_haya_parecidos: true })).creado);
  assert.ok((await mcp('cotizacion_shop_crear_negocio', { id: id(5) }, st.bea)).error, 'la de otra no');
  // Otra del mismo cliente: el negocio que ya tiene esa empresa. Cerrado, deja de sugerirse.
  await stp('POST', '/cotizaciones', cot({ comercial: mail, numero: `E6${RUN}`, cliente: `Vivero Sur ${RUN}` }));
  const seisId = (await suyas()).find((x) => x.numero === `E6${RUN}`).id;
  assert.deepEqual((await sug(seisId)).data.negocios.map((x) => [x.id, x.por]), [[c1.negocio.id, 'empresa']]);
  await api('DELETE', `/records/deal/${c1.negocio.id}`);
  assert.deepEqual((await sug(seisId)).data.negocios, []);
  // Los avisos de las resueltas quedaron leídos: faltan la 2, la 5 y la 6.
  assert.equal(await sinLeer(), 3);
  await api('PATCH', `/cotizaciones/${id(5)}`, { descartada: true }, mail);
  assert.equal(await sinLeer(), 2);
});

test('el monto: varias cotizaciones en un negocio, y vale lo que ella marca de una', async () => {
  const d = await deal('Con opciones', st.ana.email);
  const a = cot({ negocio: d.id }), b = cot({ negocio: d.id });
  await stp('POST', '/cotizaciones', a);
  await stp('POST', '/cotizaciones', b);
  const lista = async () => (await api('GET', `/cotizaciones?negocio=${d.id}`, undefined, st.ana.email)).data.cotizaciones;
  const la = async (c) => (await lista()).find((x) => x.numero === c.numero);
  assert.equal((await lista()).length, 2);
  const ia = (await la(a)).id, ib = (await la(b)).id;
  const elegir = (id, elegido, u = st.ana.email) => api('PATCH', `/cotizaciones/${id}`, { elegido }, u);
  let r = await elegir(ia, [{ producto: 0, cantidad: 100 }]);
  assert.deepEqual([r.status, r.data.monto_elegido], [200, 90000], JSON.stringify(r.data));
  assert.equal((await ver(d.id)).props.amount, 90000);
  r = await elegir(ib, [{ producto: 0, cantidad: 30 }, { producto: 1, cantidad: 50 }]);
  assert.equal((await ver(d.id)).props.amount, 40025);
  assert.equal((await la(a)).monto_elegido, null, 'vale una sola');
  assert.equal((await elegir(ib, [{ producto: 0, cantidad: 31 }])).status, 400);
  assert.equal((await elegir(ib, [{ producto: 0, cantidad: 30 }], st.bea.email)).status, 404);
  assert.equal((await elegir(ib, [{ producto: 0, cantidad: 30 }], st.pro.email)).status, 403);
  // Cambian los productos: el monto queda como estaba y hay que volver a elegir.
  await stp('POST', '/cotizaciones', { ...b, productos: [{ nombre: 'Otra cosa', opciones: [{ cantidad: 1, precio_unitario: 5 }] }] });
  assert.equal((await la(b)).elegido, null);
  assert.equal((await ver(d.id)).props.amount, 40025);
  // En otra moneda no se mezcla.
  const usd = cot({ negocio: d.id, moneda: 'USD' });
  await stp('POST', '/cotizaciones', usd);
  assert.equal((await elegir((await la(usd)).id, [{ producto: 0, cantidad: 30 }])).status, 400);
});

test('el PDF: queda guardado en el negocio, uno por versión, y lo abre solo quien ve el negocio', async () => {
  const d = await deal('Con PDF', st.ana.email);
  const c = cot({ negocio: d.id });
  assert.equal((await pdf(c.id, '%PDF-1.4 uno')).data.codigo, 'cotizacion_desconocida');
  await stp('POST', '/cotizaciones', c);
  let r = await pdf(c.id, '%PDF-1.4 uno');
  assert.deepEqual([r.status, r.data.resultado, r.data.version, r.data.negocio], [200, 'guardado', 1, d.id], JSON.stringify(r.data));
  assert.ok(r.data.negocio_url.endsWith(`/deals/${d.id}`));
  assert.equal((await pdf(c.id, '%PDF-1.4 uno')).data.resultado, 'sin_cambios');
  assert.equal((await pdf(c.id, '%PDF-1.4 dos')).data.resultado, 'reemplazado');
  await stp('POST', '/cotizaciones', { ...c, cliente: 'Cambió' });
  assert.equal((await pdf(c.id, '%PDF-1.4 tres')).data.version, 2);
  assert.equal((await stp('GET', `/cotizaciones/${c.id}`)).data.pdf, true);
  const [x] = (await api('GET', `/cotizaciones?negocio=${d.id}`, undefined, st.ana.email)).data.cotizaciones;
  const bajar = (url, u) => fetch(`${BASE}${url}`, { headers: { 'x-dev-user': u } });
  const b = await bajar(x.pdf.url, st.ana.email);
  assert.deepEqual([b.status, b.headers.get('content-type'), await b.text()], [200, 'application/pdf', '%PDF-1.4 tres']);
  assert.equal(await (await bajar(x.versiones[0].pdf.url, st.ana.email)).text(), '%PDF-1.4 dos');
  for (const u of [st.pro.email, st.bea.email]) assert.ok([403, 404].includes((await bajar(x.pdf.url, u)).status), u);
  // Sin negocio también se guarda, y lo ve solo su comercial.
  const s = cot();
  await stp('POST', '/cotizaciones', s);
  assert.equal((await pdf(s.id, '%PDF-1.4 suelto')).data.negocio, null);
  const suelta = (await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.ana.email)).data.cotizaciones.find((y) => y.numero === s.numero);
  assert.equal((await bajar(suelta.pdf.url, st.ana.email)).status, 200);
  assert.equal((await bajar(suelta.pdf.url, st.bea.email)).status, 404);
  await api('PATCH', `/cotizaciones/${suelta.id}`, { descartada: true }, st.ana.email);
  // Lo que no es un PDF, o es muy grande, no entra.
  assert.equal((await pdf(c.id, '<html>hola</html>')).data.codigo, 'dato_invalido');
  assert.equal((await pdf(c.id, '')).status, 400);
  assert.equal((await pdf(c.id, new Uint8Array(15_000_001))).status, 413);
  assert.equal((await pdf(c.id, '%PDF-1.4', 'fstp_inventada')).status, 401);
});

test('la misma cantidad a dos precios son dos opciones, y se elige una', async () => {
  const productos = [{ nombre: 'Remera', opciones: [{ cantidad: 100, precio_unitario: 1200 }, { cantidad: 100, precio_unitario: 1000 }, { cantidad: 100, precio_unitario: 1000 }] }];
  assert.equal(leerCotizacion(cot({ productos })).productos[0].opciones.length, 2, 'la repetida igual no cuenta');
  const d = await deal('Dos precios', st.ana.email), c = cot({ negocio: d.id, productos });
  await stp('POST', '/cotizaciones', c);
  const la = async () => (await api('GET', `/cotizaciones?negocio=${d.id}`, undefined, st.ana.email)).data.cotizaciones[0];
  const { id } = await la();
  const elegir = (e) => api('PATCH', `/cotizaciones/${id}`, { elegido: [{ producto: 0, cantidad: 100, ...e }] }, st.ana.email);
  assert.equal((await elegir({})).status, 400, 'sin decir el precio no adivina');
  assert.equal((await elegir({ precio_unitario: 1100 })).status, 400);
  assert.equal((await elegir({ precio_unitario: 1200 })).data.monto_elegido, 120000);
  assert.equal((await ver(d.id)).props.amount, 120000);
  // Con los mismos productos pero en otra moneda, o en otro negocio, lo elegido no vale más.
  await stp('POST', '/cotizaciones', { ...c, moneda: 'USD' });
  assert.equal((await la()).elegido, null);
  await stp('POST', '/cotizaciones', c);
  assert.equal((await elegir({ precio_unitario: 1000 })).data.monto_elegido, 100000);
  const otro = await deal('Al que la mueve la tienda', st.ana.email);
  assert.equal((await stp('POST', '/cotizaciones', { ...c, negocio: otro.id })).data.negocio, otro.id);
  const movida = (await api('GET', `/cotizaciones?negocio=${otro.id}`, undefined, st.ana.email)).data.cotizaciones[0];
  assert.equal(movida.elegido, null);
  assert.deepEqual([(await notas(d.id)).length, (await notas(otro.id)).length], [0, 1]);
  // Como si se hubiera cortado al mudarla: la nota en los dos negocios. El próximo envío la deja en uno.
  const [nota] = await notas(otro.id);
  await api('PATCH', `/activities/${nota.id}`, { links: [d.id, otro.id] });
  assert.equal((await notas(d.id)).length, 1);
  await stp('POST', '/cotizaciones', { ...c, negocio: otro.id, cliente: 'Otro nombre' });
  assert.deepEqual([(await notas(d.id)).length, (await notas(otro.id)).length], [0, 1]);
});

test('una descartada a la que la tienda le pone negocio, vuelve; con el negocio archivado, no figura vinculada', async () => {
  const c = cot({ numero: `D${RUN}` });
  await stp('POST', '/cotizaciones', c);
  const sin = async () => (await api('GET', '/cotizaciones?sin_negocio=1', undefined, st.ana.email)).data.cotizaciones.find((x) => x.numero === c.numero);
  const { id } = await sin();
  await api('PATCH', `/cotizaciones/${id}`, { descartada: true }, st.ana.email);
  assert.equal(await sin(), undefined);
  const d = await deal('Descartada que vuelve', st.ana.email);
  assert.equal((await stp('POST', '/cotizaciones', { ...c, negocio: d.id })).data.vinculada, true);
  assert.equal((await api('DELETE', `/records/deal/${d.id}`)).status, 200);
  for (const cambio of [{}, { cliente: 'Otro' }]) {
    const r = await stp('POST', '/cotizaciones', { ...c, negocio: d.id, ...cambio });
    assert.deepEqual([r.status, r.data.vinculada, r.data.negocio, r.data.negocio_url], [200, false, null, null], JSON.stringify(r.data));
  }
  assert.equal((await pdf(c.id, '%PDF-1.4 x')).data.negocio, null);
  assert.ok(await sin(), 'aparece para elegirle otro negocio');
  assert.equal((await api('PATCH', `/cotizaciones/${id}`, { descartada: true }, st.ana.email)).status, 200);
  assert.equal(await sin(), undefined);
});

test('asignar un mail con muchas cotizaciones va de a tandas y termina todas', async () => {
  const mail = `muchas.${RUN}@formas.ar`, d = await deal('Muchas', st.bea.email);
  for (let i = 0; i < 23; i += 6) await Promise.all(Array.from({ length: Math.min(6, 23 - i) }, () => stp('POST', '/cotizaciones', cot({ comercial: mail, negocio: d.id }))));
  const asignar = async () => (await api('PUT', '/stp/mails', { mail, user_id: st.bea.id })).data;
  const una = await asignar();
  assert.deepEqual([una.cotizaciones, una.quedan], [20, 3], JSON.stringify(una));
  assert.equal((await api('GET', '/stp/config')).data.sin_persona.find((x) => x.mail === mail).cotizaciones, 3);
  const dos = await asignar();
  assert.deepEqual([dos.cotizaciones, dos.quedan], [3, 0]);
  assert.equal((await notas(d.id)).length, 23);
  assert.ok(!(await api('GET', '/stp/config')).data.sin_persona.some((x) => x.mail === mail));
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

test('clave de prueba: negocios inventados, no toca nada y se ve lo que llegó; apagada, no entra', async () => {
  const k = (await api('POST', '/stp/claves', { prueba: true })).data;
  assert.match(k.clave, /^fstp_prueba_/);
  const g = await stp('GET', `/negocios?comercial=${st.ana.email}&buscar=mochilas`, undefined, k.clave);
  assert.deepEqual([g.data.prueba, g.data.negocios.map((x) => x.numero)], [true, [900000002]]);
  assert.equal(g.data.negocios[0].empresa, 'Estudio Los Álamos');
  const c = cot({ negocio: 900000002, numero: `PRUEBA${RUN}` });
  assert.equal((await stp('POST', '/cotizaciones', c, k.clave)).data.vinculada, true);
  assert.ok(!JSON.stringify((await api('GET', '/cotizaciones?sin_negocio=1&todas=1')).data).includes(`PRUEBA${RUN}`));
  assert.equal((await stp('POST', '/cotizaciones', { ...c, link: 'x' }, k.clave)).status, 400);
  const dev = { ...cot(), link: 'http://dev.braintive.com/app/order-cotization/detail/9' };
  assert.equal((await stp('POST', '/cotizaciones', dev, k.clave)).status, 200);
  assert.equal((await stp('POST', '/cotizaciones', dev)).data.campo, 'link', 'con la de verdad, no');
  assert.equal((await pdf(c.id, '%PDF-1.4 x', k.clave)).data.prueba, true);
  assert.equal((await pdf(c.id, 'x', k.clave)).status, 400);
  assert.equal((await stp('GET', `/cotizaciones/${c.id}`, undefined, k.clave)).data.prueba, true);
  // Lo que llegó y lo que se contestó, también los errores. Solo administradores.
  let env = [];
  for (let i = 0; i < 20 && env.length < 5; i++) {
    env = (await api('GET', '/stp/pruebas')).data.envios.filter((e) => e.ruta.includes(c.id) || (e.cuerpo ?? '').includes(c.id) || e.cuerpo === `{${RUN}`);
    if (env.length === 4) await stp('POST', '/cotizaciones', `{${RUN}`, k.clave);
    await new Promise((r) => setTimeout(r, 100));
  }
  const de = (ruta, estado) => env.filter((e) => e.ruta === ruta && e.estado === estado);
  assert.deepEqual(JSON.parse(de('/cotizaciones', 200)[0].cuerpo), JSON.parse(JSON.stringify(c)));
  assert.equal(JSON.parse(de('/cotizaciones', 200)[0].respuesta).vinculada, true);
  assert.deepEqual(de('/cotizaciones', 400).map((e) => JSON.parse(e.respuesta).campo).sort(), ['cuerpo', 'link']);
  assert.deepEqual([de(`/cotizaciones/${c.id}/pdf`, 200)[0].largo, de(`/cotizaciones/${c.id}/pdf`, 200)[0].cuerpo], [10, null]);
  assert.equal(de(`/cotizaciones/${c.id}/pdf`, 400).length, 1);
  assert.ok(!JSON.stringify(env).includes(k.clave), 'la clave no queda');
  assert.equal((await api('GET', '/stp/pruebas', undefined, st.ana.email)).status, 403);
  const real = cot({ numero: `REAL${RUN}`, comercial: st.bea.email });
  assert.equal((await stp('POST', '/cotizaciones', real)).status, 200);
  assert.ok(!JSON.stringify((await api('GET', '/stp/pruebas')).data).includes(real.id), 'con la clave de verdad no se guarda el cuerpo');
  await api('PATCH', `/stp/claves/${k.id}`, { activa: false });
  assert.equal((await stp('GET', '/negocios?comercial=a@formas.ar', undefined, k.clave)).status, 401);
});

test('rechazos con la clave de verdad: el motivo, si después entró, y nada de lo que traía', async () => {
  const mala = cot({ comercial: st.bea.email, numero: `RECH${RUN}`, estado: 'pedido', cliente: `Cliente Secreto ${RUN}` });
  assert.equal((await stp('POST', '/cotizaciones', mala)).data.campo, 'estado');
  assert.equal((await stp('POST', '/cotizaciones', mala)).status, 400);
  const link = cot({ link: 'https://otra.com/1' });
  assert.equal((await stp('POST', '/cotizaciones', link)).data.campo, 'link');
  const sola = `${RUN}-pdf-solo`;
  assert.equal((await pdf(sola, '%PDF-1.4 x')).status, 404);
  const grande = cot({ cliente: 'x'.repeat(210_000) });
  assert.equal((await stp('POST', '/cotizaciones', grande)).status, 413);
  const leer = async () => (await api('GET', '/stp/rechazos')).data.rechazos;
  const espera = async (listo) => { let l; for (let i = 0; i < 40; i++) { l = await leer(); if (listo(l)) break; await new Promise((r) => setTimeout(r, 100)); } return l; };
  const de = (l, id) => l.find((r) => r.cotizacion === id);
  let l = await espera((x) => de(x, mala.id)?.veces === 2 && de(x, link.id) && de(x, sola) && x.some((r) => r.estado === 413));
  const r = de(l, mala.id);
  assert.deepEqual([r.que, r.numero, r.estado, r.campo, r.veces, r.reintenta, r.entro_at], ['cotizacion', `RECH${RUN}`, 400, 'estado', 2, false, null]);
  assert.match(r.motivo, /vigente o anulada/);
  assert.equal(de(l, link.id).campo, 'link');
  assert.deepEqual([de(l, sola).que, de(l, sola).estado], ['pdf', 404]);
  assert.ok(l.some((x) => x.estado === 413 && x.cotizacion === null));
  assert.ok(!JSON.stringify(l).includes('Secreto') && !JSON.stringify(l).includes(st.clave), 'ni el cliente ni la clave');
  // Corregida, entra: deja de estar pendiente. Si después vuelve a fallar, vuelve a estarlo.
  assert.equal((await stp('POST', '/cotizaciones', { ...mala, estado: 'vigente' })).status, 200);
  l = await espera((x) => de(x, mala.id)?.entro_at);
  assert.ok(de(l, mala.id).entro_at >= r.at);
  assert.equal((await stp('POST', '/cotizaciones', mala)).status, 400);
  l = await espera((x) => de(x, mala.id)?.entro_at === null);
  assert.equal(de(l, mala.id).entro_at, null);
  assert.equal((await api('GET', '/stp/rechazos', undefined, st.ana.email)).status, 403);
  const tok = (await api('POST', '/tokens', { name: `rech ${RUN}`, source: 'mcp', user_id: st.ana.id })).data.token;
  const no = (await call('POST', `/mcp/${tok}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stp_rechazos', arguments: {} } })).data;
  assert.ok(no.error || no.result.isError, 'solo administradores, también en el conector');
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
  const m = JSON.parse((await mcp(st.ana.id, 'cotizacion_shop_monto', { id: l.cotizaciones[0].id, elegido: [{ producto: 0, cantidad: 30 }] })).result.content[0].text);
  assert.equal(m.monto_elegido, 30000);
  assert.equal((await ver(st.uno.id)).props.amount, 30000);
  const sinPermiso = await mcp(st.ana.id, 'stp_pruebas', {});
  assert.ok(sinPermiso.error || sinPermiso.result.isError, 'solo administradores');
  assert.ok(Array.isArray(JSON.parse((await mcp(yo, 'stp_pruebas', {})).result.content[0].text).envios));
  assert.ok(Array.isArray(JSON.parse((await mcp(yo, 'stp_rechazos', {})).result.content[0].text).rechazos));
  const no = await mcp(st.ana.id, 'stp_config', {});
  assert.ok(no.error || no.result.isError);
  assert.ok((await mcp(yo, 'stp_config', {})).result.content[0].text.includes(`Prueba ${RUN}`));
  await mcp(yo, 'stp_clave_activa', { id: st.claveId, activa: false });
  assert.equal((await stp('GET', `/negocios?comercial=${st.ana.email}`)).status, 401);
});
