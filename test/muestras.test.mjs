// Muestras (muestras.ts, docs/MUESTRAS.md): la lectura de Finnegans (OC que dicen «muestra» sin pedido, de quién es cada
// una), quién ve y quién cambia, mover de a varias, cargar a mano, «Terminó en pedido» por el negocio (también si se ata
// después) y el conector. Finnegans simulado en el puerto 8797 (ver .dev.vars.example). Todo con datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const TX = Number(String(Date.now()).slice(-8));   // TRANSACCIONID distintos en cada corrida
async function api(method, path, body, user) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { 'x-dev-user': user.email } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra = {}) => (await api('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre[0].toUpperCase()}${nombre.slice(1)} Prueba${RUN}`, role: 'member', ...extra })).data;

const HOY = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const ddmm = (iso) => iso.split('-').reverse().join('-');
let vera, lu, carmen, eros, mira;
let filas = [];
let server;
before(async () => {
  vera = await usuario('vera', { profile: 'comercial', teams: [57132078] });
  lu = await usuario('lu', { profile: 'comercial', teams: [58079782] });
  carmen = await usuario('carmen', { perfiles: ['comercial', 'backoffice'] });
  eros = await usuario('eros', { perfiles: ['marketing'] });
  mira = await usuario('mira', { profile: 'comercial', role: 'viewer' });
  const fila = (tx, o) => ({ EMPRESA: 'Formas Publicitarias SA', TRANSACCIONID: tx, FECHA: ddmm(HOY), ESTADO: 'Activa', DOCNROINT: `OC - ${tx % 100000}`,
    IDENTIFICACIONEXTERNA: `OC-${tx}`, PROVEEDOR: 'IMPORTADORA DE PRUEBA S.A.', PRODUCTO: 'MUESTRAS 21%', DESCITEM: 'Mochila azul', CANTIDAD: 1, IMPORTEMONPRINCIPAL: 18300, ...o });
  filas = [
    // De Vera por la columna VENDEDOR; dos renglones (dos productos).
    fila(TX + 1, { DESCRIPCION: 'MUESTRA CLIENTE INVENTADO', VENDEDOR: vera.name }),
    fila(TX + 1, { DESCRIPCION: 'MUESTRA CLIENTE INVENTADO', VENDEDOR: vera.name, DESCITEM: 'Botella', IMPORTEMONPRINCIPAL: 5000 }),
    // De Lu, la cargó Compras (no es usuario: no es dueña); FP DEMO.
    fila(TX + 2, { EMPRESA: 'FP DEMO', DESCRIPCION: 'MUESTRAS VARIAS', VENDEDOR: lu.name, NOMBREUSUARIOALTA: 'Persona De Compras' }),
    // Sin dueña: la cargó Compras sin sigla ni vendedor.
    fila(TX + 3, { DESCRIPCION: 'MUESTRA SIN MARCA', NOMBREUSUARIOALTA: 'Persona De Compras' }),
    // No son: con PDV escrito, anulada, personal, y una OC común.
    fila(TX + 4, { DESCRIPCION: 'MUESTRA PDV 31205', VENDEDOR: vera.name }),
    fila(TX + 5, { DESCRIPCION: 'MUESTRA ANULADA', VENDEDOR: vera.name, ESTADO: 'Anulada' }),
    fila(TX + 6, { DESCRIPCION: 'MUESTRAS PERSONALES', VENDEDOR: vera.name }),
    fila(TX + 7, { DESCRIPCION: 'COMPRA DE STOCK', PRODUCTO: 'Gorra', DESCITEM: 'Gorra roja', VENDEDOR: vera.name }),
  ];
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (url.pathname === '/fin/oauth/token') return res.end('"token-de-prueba"');
    if (url.pathname === '/fin/reports/ANALISISORDENESCOMPRA') {
      assert.equal(url.searchParams.get('PARAMWEBREPORT_Empresa'), '[EMPRE01,7]', 'las dos empresas');
      return send(url.searchParams.get('PARAMWEBREPORT_dimension') ? [] : filas);
    }
    res.statusCode = 404; send({ error: 'no simulado' });
  });
  await new Promise((r) => server.listen(8797, r));
});
after(() => server.close());

const mias = async (u, q = '') => (await api('GET', `/recorridos/muestras${q}`, undefined, u)).data;
const deTx = (d, tx) => d.muestras.find((m) => m.oc === `OC ${tx % 100000}`);

test('muestras: llegan de Finnegans con su dueña, y cada una ve las suyas', async () => {
  const tok = (await api('POST', '/tokens', { name: `Muestras ${RUN}`, source: 'api' })).data.token;
  const hook = (ruta, method = 'GET') => fetch(`${BASE}/hooks/muestras/${ruta}`, { method, headers: { authorization: `Bearer ${tok}` } });
  assert.equal((await fetch(`${BASE}/hooks/muestras/sincronizar`, { method: 'POST' })).status, 401, 'sin token, no');
  const s = await (await hook('sincronizar?dias=10', 'POST')).json();
  assert.ok(s.muestras >= 3 && s.no_son >= 3, JSON.stringify(s));
  const s2 = await (await hook('sincronizar?dias=10', 'POST')).json();
  assert.equal(s2.nuevas, 0, 'la segunda lectura no duplica');

  // Admin (el usuario de desarrollo) ve todas, con el filtro por unidad y vendedora.
  const todas = await mias(undefined);
  const m1 = deTx(todas, TX + 1), m2 = deTx(todas, TX + 2), m3 = deTx(todas, TX + 3);
  assert.ok(m1 && m2 && m3, 'las tres muestras');
  for (const tx of [4, 5, 6, 7]) assert.equal(deTx(todas, TX + tx), undefined, `la OC ${tx} no es muestra`);
  assert.equal(m1.owner_id, vera.id); assert.equal(m1.unidad, 'shop');
  assert.deepEqual(m1.items.map((i) => i.nombre), ['Mochila azul', 'Botella'], 'del genérico MUESTRAS 21% sale lo que dice el renglón');
  assert.equal(m1.costo, 23300); assert.equal(m1.estado, 'pedida');
  assert.match(m1.oc_url, /go\.finneg\.com.*pk=\d+/);
  assert.equal(m2.owner_id, lu.id, 'por VENDEDOR, aunque la cargó Compras');
  assert.equal(m3.owner_id, null, 'Compras no es dueña');
  assert.ok(deTx(await mias(undefined, '?unidad=shop'), TX + 1) && !deTx(await mias(undefined, '?unidad=shop'), TX + 2), 'filtro por unidad');
  assert.ok(deTx(await mias(undefined, '?duena=sin'), TX + 3) && !deTx(await mias(undefined, '?duena=sin'), TX + 1), 'filtro sin dueña');

  // Vera ve las suyas; Lu no ve las de Vera ni las sin dueña; Back office ve todas; Marketing no entra.
  const v = await mias(vera);
  assert.ok(deTx(v, TX + 1) && !deTx(v, TX + 2) && !deTx(v, TX + 3));
  assert.equal(v.puede.asignar, false);
  assert.ok(!deTx(await mias(lu), TX + 1));
  const c = await mias(carmen);
  assert.ok(deTx(c, TX + 1) && deTx(c, TX + 2) && deTx(c, TX + 3) && c.puede.asignar, 'Back office ve todas y asigna');
  assert.equal((await api('GET', '/recorridos/muestras', undefined, eros)).status, 403, 'Marketing no');
  assert.equal((await api('GET', `/recorridos/muestras/${m1.id}`, undefined, lu)).status, 404, 'la de otra no se abre');
});

test('muestras: mover, asignar, conflicto y «Solo mira»', async () => {
  const todas = await mias(undefined);
  const m1 = deTx(todas, TX + 1), m3 = deTx(todas, TX + 3);
  const r = await api('PATCH', `/recorridos/muestras/${m1.id}`, { estado: 'en_cliente', nota: 'Para la reunión', antes: m1.actualizada }, vera);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.estado, 'en_cliente');
  assert.equal(r.data.historial[0].que, 'Cambió la nota');
  assert.ok(r.data.historial.some((h) => h.que === 'Cambió el estado' && h.a === 'En el cliente'));
  assert.equal((await api('PATCH', `/recorridos/muestras/${m1.id}`, { estado: 'devuelta', antes: m1.actualizada }, vera)).status, 409, 'con una versión vieja, 409');
  assert.equal((await api('PATCH', `/recorridos/muestras/${m1.id}`, { owner_id: lu.id }, vera)).status, 403, 'Ventas no asigna dueña');
  assert.equal((await api('PATCH', `/recorridos/muestras/${m1.id}`, { estado: 'pedido' }, vera)).status, 400, '«Terminó en pedido» no se pone a mano');
  // Back office asigna la sin dueña a Vera, en lote; ahora Vera la ve. La lectura de Finnegans no le cambia la dueña.
  const l = await api('POST', '/recorridos/muestras/lote', { ids: [m3.id], owner_id: vera.id }, carmen);
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.ok(deTx(await mias(vera), TX + 3));
  // En lote, si una no se puede, ninguna: Lu no puede mover la de Vera.
  assert.equal((await api('POST', '/recorridos/muestras/lote', { ids: [m1.id], estado: 'regalada' }, lu)).status, 404);
  const v = await api('POST', '/recorridos/muestras/lote', { ids: [m1.id, m3.id], estado: 'en_formas' }, vera);
  assert.equal(v.data.cambiadas, 2);
  assert.equal((await api('POST', '/recorridos/muestras', { descripcion: 'X' }, mira)).status, 403, '«Solo mira» no carga');
});

test('muestras: a mano, y «Terminó en pedido» por el negocio, también si se ata después', async () => {
  const emp = (await api('POST', '/records/company', { props: { name: `Empresa Muestras ${RUN}` } }, vera)).data;
  const neg = (await api('POST', '/records/deal', { props: { dealname: `Negocio Muestras ${RUN}`, pipeline: 'default', amount: 1000 }, associations: [emp.id] }, vera)).data;
  assert.ok(neg?.id, JSON.stringify(neg));
  // A mano, atada al negocio (todavía sin pedido): la empresa sale del negocio.
  const a = await api('POST', '/recorridos/muestras', { descripcion: `Mochilas de stock ${RUN}`, items: [{ nombre: 'Mochila', cantidad: 2 }], deal_id: neg.id }, vera);
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.origen, 'manual'); assert.equal(a.data.estado, 'en_formas'); assert.equal(a.data.owner_id, vera.id);
  assert.equal(a.data.empresa?.id, emp.id, 'la empresa del negocio');
  assert.equal((await api('POST', '/recorridos/muestras', { descripcion: 'Para Lu', owner_id: lu.id }, vera)).status, 403, 'Ventas no la carga a nombre de otra');
  // El negocio termina en pedido: la muestra lo toma sola.
  const ped = (await api('POST', '/records/order', { props: { hs_order_name: `PDV Muestras ${RUN}` } })).data;
  assert.equal((await api('POST', '/associations', { from_id: neg.id, to_id: ped.id })).status, 200);
  const d = (await api('GET', `/recorridos/muestras/${a.data.id}`, undefined, vera)).data;
  assert.equal(d.estado, 'pedido'); assert.equal(d.pedido?.id, ped.id);
  assert.ok(d.historial.some((h) => h.que.startsWith('Su negocio terminó en pedido')));
  // Otra, a la que le atan después el negocio que ya tenía pedido.
  const b = (await api('POST', '/recorridos/muestras', { descripcion: `Botellas ${RUN}`, estado: 'en_cliente' }, vera)).data;
  const e = await api('PATCH', `/recorridos/muestras/${b.id}`, { deal_id: neg.id }, vera);
  assert.equal(e.data.estado, 'pedido', 'atar después un negocio con pedido también la marca');
  // Después se puede mover igual (queda el pedido anotado).
  assert.equal((await api('PATCH', `/recorridos/muestras/${b.id}`, { estado: 'devuelta' }, vera)).data.pedido?.id, ped.id);
});

test('muestras: desde el conector, con los mismos permisos', async () => {
  const tokenDe = async (u) => (await api('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
  const mcp = (tok) => async (name, args = {}) => (await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const deVera = mcp(await tokenDe(vera)), deLu = mcp(await tokenDe(lu)), deEros = mcp(await tokenDe(eros));
  const lista = await deVera('muestras', { q: 'cliente inventado' });
  assert.equal(lista.isError, undefined, lista.content?.[0]?.text);
  const m1 = deTx(lista.structuredContent, TX + 1);
  assert.ok(m1);
  const n = await deVera('muestra_editar', { id: m1.id, nota: 'Desde Claude' });
  assert.equal(n.structuredContent.nota, 'Desde Claude');
  assert.equal(n.structuredContent.historial[0].origen, 'mcp');
  assert.equal((await deLu('muestra', { id: m1.id })).isError, true, 'la de otra, tampoco por Claude');
  assert.equal((await deVera('muestra_editar', { id: m1.id, owner_id: lu.id })).isError, true, 'Ventas no asigna, tampoco por Claude');
  assert.match((await deEros('muestras', {})).content[0].text, /perfil Marketing/);
  const c = await deVera('muestra_cargar', { descripcion: `Desde Claude ${RUN}` });
  assert.equal(c.structuredContent.origen, 'manual');
});

test('muestras: el viaje al chofer arma el encargo y, hecho, la muestra cambia de estado', async () => {
  const lola = await usuario('lola', { profile: 'logistica' });
  const prov = (await api('POST', '/records/company', { props: { name: `Proveedor Viajes ${RUN} S.A.`, tipo_de_relacion: 'proveedor', address: 'Calle Inventada 123', city: 'CABA' } })).data;
  const m = (await api('POST', '/recorridos/muestras', { descripcion: `Viaje ${RUN}`, proveedor: `PROVEEDOR VIAJES ${RUN}`, estado: 'pedida', items: [{ nombre: 'Taza', cantidad: 2 }] }, vera)).data;
  assert.equal(m.puede_viaje, true);
  // La propuesta: el proveedor del CRM como destino, el renglón marcado como muestra.
  const p = await api('GET', `/recorridos/muestras/${m.id}/viaje?viaje=retirar_proveedor`, undefined, vera);
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal(p.data.destino?.company_id, prov.id, 'se va a buscar al proveedor');
  assert.equal(p.data.retirar.length, 1); assert.equal(p.data.retirar[0].muestra, true); assert.equal(p.data.retirar[0].cant, 2);
  assert.equal((await api('GET', `/recorridos/muestras/${m.id}/viaje?viaje=volar`, undefined, vera)).status, 400);
  // Otra vendedora no la ve; Logística tampoco, hasta que tenga un viaje.
  assert.equal((await api('POST', `/recorridos/muestras/${m.id}/viaje`, { viaje: 'retirar_proveedor', fecha: '2099-01-05' }, lu)).status, 404);
  assert.equal((await api('GET', `/recorridos/muestras/${m.id}`, undefined, lola)).status, 404);
  assert.ok([403, 404].includes((await api('POST', `/recorridos/muestras/${m.id}/viaje`, { viaje: 'retirar_proveedor', fecha: '2099-01-05' }, mira)).status), '«Solo mira» no');
  const e = await api('POST', `/recorridos/muestras/${m.id}/viaje`, { viaje: 'retirar_proveedor', fecha: '2099-01-05', horario: '10 a 16' }, vera);
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(e.data.company_id, prov.id); assert.equal(e.data.retirar[0].muestra, true); assert.equal(e.data.horario, '10 a 16');
  const v = (await api('GET', `/recorridos/muestras/${m.id}`, undefined, lola));
  assert.equal(v.status, 200, 'con el viaje, Logística la ve');
  assert.equal(v.data.viajes.length, 1); assert.equal(v.data.viajes[0].estado, 'pendiente'); assert.equal(v.data.viajes[0].viaje, 'retirar_proveedor');
  assert.match(v.data.historial[0].que, /Pidió el viaje «Retirar del proveedor»/);
  // Logística lo marca hecho: la muestra queda «En Formas».
  assert.equal((await api('PATCH', `/recorridos/encargos/${e.data.id}`, { estado: 'hecho' }, lola)).status, 200);
  const h = (await api('GET', `/recorridos/muestras/${m.id}`, undefined, vera)).data;
  assert.equal(h.estado, 'en_formas'); assert.equal(h.viajes[0].estado, 'hecho');
  assert.match(h.historial[0].que, /Se hizo el viaje/);
  // Llevarla al cliente sin empresa: hay que decir a dónde.
  const sin = await api('POST', `/recorridos/muestras/${m.id}/viaje`, { viaje: 'llevar_cliente', fecha: '2099-01-06' }, vera);
  assert.equal(sin.status, 400); assert.match(sin.data.error, /a dónde va/);
  const lleva = await api('POST', `/recorridos/muestras/${m.id}/viaje`, { viaje: 'llevar_cliente', fecha: '2099-01-06', destino: { nombre: `Cliente ${RUN}`, direccion: 'Otra Calle 456, CABA' } }, vera);
  assert.equal(lleva.status, 200, JSON.stringify(lleva.data)); assert.equal(lleva.data.llevar[0].muestra, true);
  // Si la mueven a mano después de pedir el viaje, el viaje hecho no la pisa.
  await new Promise((r) => setTimeout(r, 5));
  await api('PATCH', `/recorridos/muestras/${m.id}`, { estado: 'devuelta' }, vera);
  await api('PATCH', `/recorridos/encargos/${lleva.data.id}`, { estado: 'hecho' }, lola);
  assert.equal((await api('GET', `/recorridos/muestras/${m.id}`, undefined, vera)).data.estado, 'devuelta');

  // Por el conector: sin fecha, la propuesta; con fecha, el encargo.
  const tok = (await api('POST', '/tokens', { name: `MCP viaje ${vera.name}`, source: 'mcp', user_id: vera.id })).data.token;
  const call = async (name, args) => (await (await fetch(`${BASE}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const m2 = (await api('POST', '/recorridos/muestras', { descripcion: `Viaje MCP ${RUN}`, proveedor: `Proveedor Viajes ${RUN}`, estado: 'pedida' }, vera)).data;
  const pr = await call('muestra_viaje', { id: m2.id, viaje: 'retirar_proveedor' });
  assert.equal(pr.structuredContent.destino.company_id, prov.id, JSON.stringify(pr));
  const en = await call('muestra_viaje', { id: m2.id, viaje: 'retirar_proveedor', fecha: '2099-01-07' });
  assert.ok(en.structuredContent?.id, JSON.stringify(en));
  assert.equal((await api('GET', `/recorridos/muestras/${m2.id}`, undefined, vera)).data.viajes[0].id, en.structuredContent.id);
});

test('muestras: importar lo de Formas Studio (sin duplicar, sin pisar lo que se movió en el Hub)', async () => {
  const tok = (await api('POST', '/tokens', { name: `Studio ${RUN}`, source: 'api' })).data.token;
  const importar = (muestras) => fetch(`${BASE}/hooks/muestras/importar-studio`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ muestras }) });
  assert.equal((await fetch(`${BASE}/hooks/muestras/importar-studio`, { method: 'POST', body: '{}' })).status, 401, 'sin token, no');
  const antes = Date.now() - 40 * 86_400_000;
  const seg = (estado, extra = {}) => ({ estado, desde: antes, ts: antes, por: 'Carmen', nota: 'De Studio', hist: [{ de: 'pedida', a: estado, por: 'Carmen', ts: antes }], ...extra });
  const lote = [
    // Ya estaba y se movió en el Hub (tests anteriores): gana el Hub.
    { id: `EMPRE01:${TX + 1}`, oc: 'OC x', fecha: HOY, descripcion: 'MUESTRA CLIENTE INVENTADO', duena: 'otra', duena_nombre: vera.name, seguimiento: seg('regalada') },
    // Ya estaba y nadie la tocó en el Hub: toma lo de Studio.
    { id: `7:${TX + 2}`, oc: 'OC y', fecha: HOY, descripcion: 'MUESTRAS VARIAS', duena_nombre: lu.name, seguimiento: seg('en_cliente') },
    // Nueva, más vieja que lo que lee el Hub, sin seguimiento.
    { id: `EMPRE01:${TX + 50}`, oc: 'OC 99', fecha: '2025-03-01', proveedor: 'Proveedor Inventado', descripcion: `MUESTRA VIEJA ${RUN}`, items: [{ nombre: 'Taza', cantidad: 2 }], costo: 1000, duena_nombre: vera.name },
    { id: 'mal', fecha: HOY },
  ];
  const r = await (await importar(lote)).json();
  assert.deepEqual([r.nuevas, r.actualizadas, r.tocadas_en_el_hub, r.invalidas], [1, 1, 1, 1], JSON.stringify(r));
  const todas = await mias(undefined);
  assert.notEqual(deTx(todas, TX + 1).estado, 'regalada', 'lo que se movió en el Hub no se pisa');
  const m2 = deTx(todas, TX + 2);
  assert.equal(m2.estado, 'en_cliente'); assert.equal(m2.nota, 'De Studio'); assert.equal(m2.pedir_de_vuelta, true, 'más de 30 días en el cliente');
  const vieja = todas.muestras.find((m) => m.descripcion === `MUESTRA VIEJA ${RUN}`);
  assert.ok(vieja); assert.equal(vieja.owner_id, vera.id); assert.equal(vieja.estado, 'pedida'); assert.equal(vieja.origen, 'studio');
  const h = (await api('GET', `/recorridos/muestras/${m2.id}`)).data.historial;
  assert.ok(h.some((x) => x.origen === 'studio' && x.que.includes('en Studio') && x.por === 'Carmen'));
  // Repetir no duplica nada.
  const r2 = await (await importar(lote)).json();
  assert.equal(r2.nuevas, 0);
  assert.equal((await api('GET', `/recorridos/muestras/${m2.id}`)).data.historial.length, h.length, 'el historial de Studio, una sola vez');
});

test('muestras: más de 30 días en el cliente, aviso a la dueña (una vez) y en Inicio', async () => {
  const tok = (await api('POST', '/tokens', { name: `Avisos ${RUN}`, source: 'api' })).data.token;
  const avisar = async () => (await fetch(`${BASE}/hooks/muestras/avisar`, { method: 'POST', headers: { authorization: `Bearer ${tok}` } })).json();
  assert.equal((await fetch(`${BASE}/hooks/muestras/avisar`, { method: 'POST' })).status, 401, 'sin token, no');
  // La de Lu que vino de Studio: en el cliente hace 40 días.
  const m2 = deTx(await mias(lu, '?vuelta=1'), TX + 2);
  assert.ok(m2, 'Lu la ve en «Para pedir de vuelta»');
  assert.ok((await avisar()).avisadas >= 1);
  const n = (await api('GET', '/notificaciones', undefined, lu)).data.items.filter((x) => x.kind === 'muestra_vuelta' && x.muestra_id === m2.id);
  assert.equal(n.length, 1); assert.match(n[0].texto, /Pedila de vuelta/);
  await avisar();
  assert.equal((await api('GET', '/notificaciones', undefined, lu)).data.items.filter((x) => x.kind === 'muestra_vuelta' && x.muestra_id === m2.id).length, 1, 'una sola vez');
  // A Vera (otra vendedora) no le llega.
  assert.equal((await api('GET', '/notificaciones', undefined, vera)).data.items.filter((x) => x.muestra_id === m2.id).length, 0);
  // Por empresa y por negocio (la tarjeta de la ficha): con los mismos permisos.
  const emp = (await api('POST', '/records/company', { props: { name: `Empresa Tarjeta ${RUN}` } }, lu)).data;
  assert.equal((await api('PATCH', `/recorridos/muestras/${m2.id}`, { company_id: emp.id }, lu)).status, 200);
  assert.deepEqual((await mias(lu, `?empresa=${emp.id}`)).muestras.map((m) => m.id), [m2.id]);
  assert.equal((await mias(vera, `?empresa=${emp.id}`)).muestras.length, 0, 'Vera no la ve');
});

test('muestras: un encargo de Recorridos con un renglón «muestra» la crea o la ata a la de su OC', async () => {
  const lola = await usuario('lola2', { profile: 'logistica' });
  const cli = (await api('POST', '/records/company', { props: { name: `Cliente Encargo ${RUN}`, address: 'Calle Falsa 742', city: 'CABA' } }, vera)).data;
  // Sin N° de OC: se crea, a nombre de quien pidió, en Formas (se lleva al cliente).
  const e = await api('POST', '/recorridos/encargos', { fecha: '2099-02-01', destino: { company_id: cli.id }, llevar: [{ que: `Gorra muestra ${RUN}`, cant: 1, muestra: true }] }, vera);
  assert.equal(e.status, 200, JSON.stringify(e.data));
  const nueva = (await mias(vera, `?q=${encodeURIComponent(`Gorra muestra ${RUN}`)}`)).muestras;
  assert.equal(nueva.length, 1); assert.equal(nueva[0].owner_id, vera.id); assert.equal(nueva[0].estado, 'en_formas'); assert.equal(nueva[0].empresa?.id, cli.id);
  const v = (await api('GET', `/recorridos/muestras/${nueva[0].id}`, undefined, vera)).data;
  assert.equal(v.viajes.length, 1); assert.equal(v.viajes[0].viaje, 'llevar_cliente'); assert.equal(v.viajes[0].id, e.data.id);
  // Hecho: queda en el cliente.
  await api('PATCH', `/recorridos/encargos/${e.data.id}`, { estado: 'hecho' }, lola);
  assert.equal((await api('GET', `/recorridos/muestras/${nueva[0].id}`, undefined, vera)).data.estado, 'en_cliente');
  // Con el N° de OC: se ata a esa muestra (la de Vera que vino de Finnegans), sin crear otra.
  const m1 = deTx(await mias(vera), TX + 1);
  const antes = (await mias(undefined)).muestras.length;
  const e2 = await api('POST', '/recorridos/encargos', { fecha: '2099-02-02', destino: { nombre: `Proveedor X ${RUN}`, direccion: 'Calle 1 100, CABA' }, retirar: [{ que: 'Mochila', muestra: true, codigo: m1.oc.replace('OC ', '') }] }, vera);
  assert.equal(e2.status, 200, JSON.stringify(e2.data));
  assert.equal((await mias(undefined)).muestras.length, antes, 'no se creó otra');
  const v1 = (await api('GET', `/recorridos/muestras/${m1.id}`, undefined, vera)).data;
  assert.ok(v1.viajes.some((x) => x.id === e2.data.id && x.viaje === 'retirar_proveedor'));
  // Un encargo sin renglón «muestra» no crea nada.
  await api('POST', '/recorridos/encargos', { fecha: '2099-02-03', destino: { company_id: cli.id }, llevar: [{ que: `Sobre ${RUN}` }] }, vera);
  assert.equal((await mias(undefined)).muestras.length, antes);
});
