// «Usados antes» (Ro, 21/12/2026): en un pedido nuevo, los logos y bocetos anteriores de la empresa se sugieren (no se aplican
// solos); el elegido entra a la conversación apuntando al mismo archivo de Drive y desde ahí se asigna a un producto. Con los
// permisos de la pantalla, también desde el conector. Drive simulado (test/google-falso.mjs); datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body, headers = {}) {
  const fd = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(fd || body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: fd || body === undefined ? body : JSON.stringify(body) });
  const json = (res.headers.get('content-type') ?? '').includes('json');
  return { status: res.status, data: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const form = (nombre, contenido, campos = {}, type = '') => {
  const fd = new FormData();
  fd.append('archivo', new File([Buffer.from(contenido)], nombre, { type }));
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  return fd;
};
const SVG = (d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="${d}"/></svg>`;
const PDF = (s) => `%PDF-1.4\n% ${s}\n%%EOF`;
const crear = async (type, props, associations = []) => (await api('POST', `/records/${type}`, { props, associations })).data;
const tokenDe = async (id) => (await api('POST', '/tokens', { name: `MCP ${id}`, source: 'mcp', user_id: id })).data.token;
const herramienta = (tok) => async (name, args = {}) => {
  const r = (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return { error: !!r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
};

const sql = (command) => enLaBase(command);

let g;
before(async () => { g = await googleFalso(); });
after(async () => { await g.cerrar(); });

test('usados antes: se sugieren, se elige uno, entra al chat y se carga en un producto sin copiarlo', async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  const emp = await crear('company', { name: `Usados ${RUN}` });
  const viejo = await crear('order', { hs_order_name: `Viejo ${RUN}` }, [emp.id]);
  const logo = (await api('POST', `/records/order/${viejo.id}/logos`, form('Marca color.svg', SVG('M0 0h9v9z'), { producto: 'TAZA-1' }))).data;
  const boceto = (await api('POST', `/records/order/${viejo.id}/bocetos`, form('Taza cliente.pdf', PDF('taza'), { producto: 'TAZA-1', producto_nombre: 'Taza' }, 'application/pdf'))).data;
  await api('PATCH', `/bocetos/${boceto.id}`, { estado: 'aprobado' });
  // En la conversación del viejo: el mismo boceto (no se repite), un logo suelto, una cotización y uno del chat interno.
  const mandar = async (nombre, contenido, extra = {}) => {
    const a = (await api('POST', `/records/order/${viejo.id}/conversacion/adjuntos`, form(nombre, contenido, {}, 'application/pdf'))).data;
    assert.equal((await api('POST', `/records/order/${viejo.id}/conversacion`, { body: 'va', adjuntos: [a.id], ...extra })).status, 201);
    return a;
  };
  await mandar('Taza cliente.pdf', PDF('taza'));
  const suelto = await mandar('Logo negativo.pdf', PDF('negativo'));
  await mandar('Cotizacion.pdf', PDF('coti'));
  await mandar('Logo interno.pdf', PDF('interno'), { interno: true });

  const nuevo = await crear('order', { hs_order_name: `Nuevo ${RUN}` }, [emp.id]);
  const ver = async () => (await api('GET', `/records/order/${nuevo.id}/usados-antes`)).data;
  let r = await ver();
  assert.deepEqual(r.items.map((i) => i.clave).sort(), [`adjunto:${suelto.id}`, `boceto:${boceto.id}`, `logo:${logo.id}`].sort());
  assert.deepEqual([r.sugerir, r.total], [true, 3]);
  assert.equal(r.items.find((i) => i.tipo === 'boceto').de.id, viejo.id);
  // Nada se aplica solo.
  assert.deepEqual((await api('GET', `/records/order/${nuevo.id}/logos`)).data.elegidos, []);

  // El logo: entra como mensaje, se baja desde Drive y se elige para un producto, sin subir nada.
  const antes = g.drive.archivos.length;
  const m = await api('POST', `/records/order/${nuevo.id}/usados-antes`, { clave: `logo:${logo.id}` });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  const adj = m.data.adjuntos[0];
  assert.deepEqual([adj.nombre, adj.origen], ['Marca color.svg', `logo:${logo.id}`]);
  assert.equal((await api('GET', `/mensaje-adjuntos/${adj.id}`)).data.toString(), SVG('M0 0h9v9z'));
  r = await ver();
  assert.deepEqual([r.sugerir, r.items.find((i) => i.clave === `logo:${logo.id}`).en_este], [false, true]);
  await api('PUT', `/records/order/${nuevo.id}/logos/producto`, { producto: 'GORRA-1', logo_id: logo.id });

  // El boceto aprobado del otro pedido: queda aprobado en este, con el mismo archivo de Drive.
  const mb = (await api('POST', `/records/order/${nuevo.id}/usados-antes`, { clave: `boceto:${boceto.id}` })).data;
  const b = await api('POST', `/records/order/${nuevo.id}/bocetos/desde-adjunto`, { adjunto_id: mb.adjuntos[0].id, producto: 'GORRA-1', producto_nombre: 'Gorra' });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  assert.deepEqual([b.data.estado, b.data.drive_id, b.data.origen_id], ['aprobado', boceto.drive_id, boceto.id]);
  assert.equal(g.drive.archivos.length, antes, 'no se subió ninguna copia');
  // Los dos con su marca de «ya cargado».
  const { asignados } = (await api('GET', `/records/order/${nuevo.id}/conversacion`)).data;
  assert.deepEqual([asignados[adj.id]?.[0].como, asignados[mb.adjuntos[0].id]?.[0].como], ['logo', 'boceto']);

  // El que solo estuvo en la conversación se copia: sigue aunque se borre el mensaje de donde salió.
  const ms = (await api('POST', `/records/order/${nuevo.id}/usados-antes`, { clave: `adjunto:${suelto.id}` })).data;
  const original = (await api('GET', `/records/order/${viejo.id}/conversacion`)).data.items.find((i) => i.adjuntos?.some((a) => a.id === suelto.id));
  assert.equal((await api('DELETE', `/mensajes/${original.id}`)).status, 200);
  assert.equal((await api('GET', `/mensaje-adjuntos/${ms.adjuntos[0].id}`)).data.toString(), PDF('negativo'));

  // Uno de otra empresa, no.
  const ajeno = await crear('order', { hs_order_name: `Ajeno ${RUN}` }, [(await crear('company', { name: `Ajena ${RUN}` })).id]);
  assert.equal((await api('POST', `/records/order/${ajeno.id}/usados-antes`, { clave: `logo:${logo.id}` })).status, 404);

  // Subir otra vez el mismo archivo no deja otra copia; con otro contenido del mismo tamaño, sí es otro.
  const otraVez = (await api('POST', `/records/order/${nuevo.id}/logos`, form('marca color.svg', SVG('M0 0h9v9z'), { producto: 'BOLSA-1' }))).data;
  assert.equal(otraVez.id, logo.id);
  assert.notEqual((await api('POST', `/records/order/${nuevo.id}/logos`, form('Marca color.svg', SVG('M0 0h8v8z'), { producto: 'BOLSA-1' }))).data.id, logo.id);
});

test('usados antes: permisos de la pantalla y conector', async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const usuario = async (n, extra) => (await api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const ana = await usuario('ana-ua', { profile: 'comercial' });
  const vera = await usuario('vera-ua', { profile: 'comercial' });
  const mira = await usuario('mira-ua', { role: 'viewer' });
  const emp = await crear('company', { name: `Permisos ${RUN}` });
  const deVera = await crear('order', { hs_order_name: `De Vera ${RUN}`, owner_id: vera.id }, [emp.id]);
  const deAna = await crear('order', { hs_order_name: `De Ana ${RUN}`, owner_id: ana.id }, [emp.id]);
  const logo = (await api('POST', `/records/order/${deVera.id}/logos`, form('Marca.svg', SVG('M0 0h7v7z'), { producto: 'TAZA-1' }))).data;
  const boceto = (await api('POST', `/records/order/${deVera.id}/bocetos`, form('De Vera.pdf', PDF('vera'), { producto: 'TAZA-1' }, 'application/pdf'))).data;
  const h = (u) => ({ 'x-dev-user': u.email });

  assert.equal((await api('GET', `/records/order/${deVera.id}/usados-antes`, undefined, h(ana))).status, 403, 'el pedido de otra vendedora');
  const veAna = (await api('GET', `/records/order/${deAna.id}/usados-antes`, undefined, h(ana))).data;
  const visible = (await api('GET', `/records/order/${deVera.id}`, undefined, h(ana))).status === 200;
  assert.equal(visible, false);
  assert.deepEqual(veAna.items.map((i) => [i.clave, i.de]), [[`logo:${logo.id}`, null]], 'el logo es de la empresa; el boceto del pedido ajeno no aparece');
  assert.equal((await api('POST', `/records/order/${deAna.id}/usados-antes`, { clave: `boceto:${boceto.id}` }, h(ana))).status, 404);
  assert.equal((await api('POST', `/records/order/${deAna.id}/usados-antes`, { clave: `logo:${logo.id}` }, h(mira))).status, 403, '«Solo mira» no escribe');

  const claude = herramienta(await tokenDe(ana.id));
  assert.deepEqual((await claude('usados_antes', { id: deAna.id })).data.items.map((i) => i.clave), [`logo:${logo.id}`]);
  assert.equal((await claude('usados_antes', { id: deVera.id })).error, true);
  const m = await claude('usar_de_antes', { id: deAna.id, clave: `logo:${logo.id}` });
  assert.equal(m.error, false, JSON.stringify(m.data));
  const c = await claude('cargar_usado_antes', { id: deAna.id, adjunto: m.data.adjuntos[0].id, como: 'logo', producto: 'GORRA-1' });
  assert.equal(c.error, false, JSON.stringify(c.data));
  assert.deepEqual((await api('GET', `/records/order/${deAna.id}/logos`)).data.elegidos, [{ producto: 'GORRA-1', logo_id: logo.id }]);
  assert.equal((await claude('cargar_usado_antes', { id: deAna.id, adjunto: m.data.adjuntos[0].id, como: 'boceto', producto: 'GORRA-1' })).error, true, 'un SVG no va como boceto');
});

// 28/12/2026: un boceto mandado como archivo por la conversación (no está en Drive) se asigna también desde el conector.
test('cargar_usado_antes: un archivo cualquiera de la conversación, como boceto de un producto', async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const claude = herramienta(await tokenDe(1));
  const ped = await crear('order', { hs_order_name: `Suelto ${RUN}` }), otro = await crear('order', { hs_order_name: `Suelto 2 ${RUN}` });
  const a = (await api('POST', `/records/order/${ped.id}/conversacion/adjuntos`, form('Boceto taza.pdf', PDF('suelto'), {}, 'application/pdf'))).data;
  const cargar = (id) => claude('cargar_usado_antes', { id, adjunto: a.id, como: 'boceto', producto: 'TAZA-9', producto_nombre: 'Taza' });
  assert.equal((await cargar(ped.id)).error, true, 'todavía no se mandó');
  assert.equal((await api('POST', `/records/order/${ped.id}/conversacion`, { body: 'va', adjuntos: [a.id] })).status, 201);
  assert.equal((await cargar(otro.id)).error, true, 'es de otro pedido');
  const r = await cargar(ped.id);
  assert.equal(r.error, false, JSON.stringify(r.data));
  assert.deepEqual([r.data.producto, r.data.estado, r.data.nombre], ['TAZA-9', 'aprobado', 'Boceto taza.pdf']);
  assert.equal((await api('GET', `/bocetos/${r.data.id}/archivo`)).data.toString(), PDF('suelto'));
});

test('usados antes: los bocetos del mismo pedido, en qué producto están y solo la última versión de cada uno', async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const emp = await crear('company', { name: `Mismo ${RUN}` });
  const ped = await crear('order', { hs_order_name: `Mismo ${RUN}` }, [emp.id]);
  const otro = await crear('order', { hs_order_name: `Otro ${RUN}` }, [emp.id]);
  const subir = async (rec, nombre, producto, producto_nombre) => (await api('POST', `/records/order/${rec.id}/bocetos`, form(nombre, PDF(nombre), { ...(producto ? { producto } : {}), ...(producto_nombre ? { producto_nombre } : {}) }, 'application/pdf'))).data;
  const estado = (b, e) => api('PATCH', `/bocetos/${b.id}`, { estado: e });
  const ver = async (rec = ped) => (await api('GET', `/records/order/${rec.id}/usados-antes`)).data;

  const taza1 = await subir(ped, 'taza uno.pdf', 'TAZA-1', 'Taza');
  const taza2 = await subir(ped, 'taza dos.pdf', 'TAZA-1', 'Taza');
  // Un SKU genérico en dos productos distintos: son dos bocetos.
  const bolso = await subir(ped, 'bolso.pdf', 'PICPS_GE_6000', 'Bolso reforzado');
  const vela = await subir(ped, 'vela.pdf', 'PICPS_GE_6000', 'Vela aromática');
  // Sin producto: dos archivos distintos son dos bocetos; el «v2» de uno, su versión nueva.
  await subir(ped, 'Lapicera.pdf');
  const suelto2 = await subir(ped, 'Lapicera v2.pdf');
  const suelto3 = await subir(ped, 'Paraguas.pdf');
  let r = await ver();
  assert.deepEqual(r.items.map((i) => i.id), [suelto3, suelto2, vela, bolso, taza2].map((b) => b.id), 'una por boceto, la última, y las más nuevas primero');
  assert.equal(r.sugerir, false);
  const taza = r.items.find((i) => i.id === taza2.id);
  assert.deepEqual([taza.en_este, taza.en_uso, taza.de, taza.estado, taza.version], [true, ['Taza'], null, 'aprobado', 2]);
  assert.deepEqual(r.items.find((i) => i.id === suelto3.id).en_uso, []);

  // Desde otro pedido de la empresa: los mismos, sin las versiones viejas, tampoco si la vieja se había mandado por la conversación.
  const a = (await api('POST', `/records/order/${ped.id}/conversacion/adjuntos`, form('Boceto viejo.pdf', PDF('x'), {}, 'application/pdf'))).data;
  await api('POST', `/records/order/${ped.id}/conversacion`, { body: 'va', adjuntos: [a.id] });
  const b2 = (await api('POST', `/records/order/${ped.id}/conversacion/adjuntos`, form('taza uno.pdf', PDF('taza uno.pdf'), {}, 'application/pdf'))).data;
  await api('POST', `/records/order/${ped.id}/conversacion`, { body: 'va', adjuntos: [b2.id] });
  const bto = [];
  for (const n of ['BTO-MOCHILA V1.pdf', 'BTO-MOCHILA V2.pdf']) {
    const x = (await api('POST', `/records/order/${ped.id}/conversacion/adjuntos`, form(n, PDF(n), {}, 'application/pdf'))).data;
    await api('POST', `/records/order/${ped.id}/conversacion`, { body: 'va', adjuntos: [x.id] });
    bto.push(x.id);
  }
  r = await ver(otro);
  assert.deepEqual(r.items.filter((i) => i.clave.startsWith('boceto:')).map((i) => i.id), [suelto3, suelto2, vela, bolso, taza2].map((b) => b.id));
  assert.deepEqual(r.items.filter((i) => i.clave.startsWith('adjunto:')).map((i) => i.id).sort(), [a.id, bto[1]].sort());
  assert.deepEqual(r.items.find((i) => i.id === taza2.id).en_uso, [], 'en este otro pedido no lo usa nadie');
  // Una versión vieja no se lista, pero pedida por su clave se puede usar.
  assert.equal((await api('POST', `/records/order/${otro.id}/usados-antes`, { clave: `boceto:${taza1.id}` })).status, 201);

  // Usarlo en otro producto del mismo pedido lo suma: el que lo tenía lo conserva.
  const usar = async (rec, b, producto, producto_nombre) => {
    const m = (await api('POST', `/records/order/${rec.id}/usados-antes`, { clave: `boceto:${b.id}` })).data;
    return (await api('POST', `/records/order/${rec.id}/bocetos/desde-adjunto`, { adjunto_id: m.adjuntos[0].id, producto, producto_nombre })).data;
  };
  assert.equal((await usar(ped, taza2, 'VASO-1', 'Vaso')).estado, 'aprobado');
  r = await ver();
  const enDos = r.items.filter((i) => i.nombre === 'taza dos');
  assert.equal(enDos.length, 1, 'el mismo archivo, una sola vez');
  assert.deepEqual([enDos[0].en_uso.sort(), enDos[0].version], [['Taza', 'Vaso'], 2]);
  assert.equal((await api('GET', `/records/order/${ped.id}/bocetos`)).data.bocetos.find((b) => b.id === taza2.id).producto, 'TAZA-1');

  // La última manda aunque esté mal y la anterior esté aprobada; usarla en otro producto no la aprueba, tampoco en otro pedido.
  const gorra1 = await subir(ped, 'gorra uno.pdf', 'GORRA-1', 'Gorra');
  const gorra2 = await subir(ped, 'gorra dos.pdf', 'GORRA-1', 'Gorra');
  await estado(gorra2, 'para_aprobar');
  r = await ver();
  assert.ok(!r.items.some((i) => i.id === gorra1.id));
  assert.equal(r.items.find((i) => i.id === gorra2.id).estado, 'para_aprobar');
  assert.equal((await usar(ped, gorra2, 'BUZO-1', 'Buzo')).estado, 'para_aprobar');
  assert.equal((await usar(otro, gorra2, 'BUZO-1', 'Buzo')).estado, 'para_aprobar');

  // Los logos del pedido, con el mismo criterio.
  const logo = (await api('POST', `/records/order/${ped.id}/logos`, form('Marca.svg', SVG('M0 0h6v6z'), { producto: 'TAZA-1' }))).data;
  assert.deepEqual((await ver()).items.find((i) => i.clave === `logo:${logo.id}`).en_uso, ['Taza']);

  // El conector devuelve lo mismo que la pantalla, y el buscador también va con la última.
  const yo = (await api('GET', '/users')).data.find((u) => u.email === 'rodrigo.mateus@formaspublicitarias.com');
  const claude = herramienta(await tokenDe(yo.id));
  assert.deepEqual((await claude('usados_antes', { id: ped.id })).data.items, (await ver()).items);
  // (El mismo archivo en otro producto o pedido es otro resultado: dice dónde está cada uno.)
  const buscar = async (args) => { const x = (await claude('bocetos_buscar', args)).data; return [x.bocetos.map((b) => b.id), x.versiones_anteriores]; };
  let [ids, viejas] = await buscar({ q: `Mismo ${RUN} gorra` });
  assert.deepEqual([ids.includes(gorra2.id), ids.includes(gorra1.id), viejas], [true, false, 1]);
  assert.deepEqual(await buscar({ q: `Mismo ${RUN} gorra uno` }), [[], 1], 'solo coincide la vieja: se avisa');
  [ids, viejas] = await buscar({ q: `Mismo ${RUN} gorra`, todas: true });
  assert.deepEqual([ids.includes(gorra1.id), viejas], [true, 0]);
});

test('usados antes: uno que espera al cliente no queda aprobado al usarlo en otro producto', async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('sin GOOGLE_SA_JSON de prueba'); return; }
  const emp = await crear('company', { name: `Espera ${RUN}` });
  const ped = await crear('order', { hs_order_name: `Espera ${RUN}` }, [emp.id]);
  const b = (await api('POST', `/records/order/${ped.id}/bocetos`, form('Remera.pdf', PDF('remera'), { producto: 'REM-1', producto_nombre: 'Remera' }, 'application/pdf'))).data;
  sql(`UPDATE bocetos SET cliente = 'espera' WHERE id = ${b.id}`);
  const u = (await api('GET', `/records/order/${ped.id}/usados-antes`)).data.items[0];
  assert.deepEqual([u.id, u.con_cliente], [b.id, 'espera']);
  const m = (await api('POST', `/records/order/${ped.id}/usados-antes`, { clave: u.clave })).data;
  const c = (await api('POST', `/records/order/${ped.id}/bocetos/desde-adjunto`, { adjunto_id: m.adjuntos[0].id, producto: 'BUZ-1', producto_nombre: 'Buzo' })).data;
  assert.deepEqual([c.estado, c.cliente, c.origen_id], ['aprobado', 'espera', b.id]);
});
