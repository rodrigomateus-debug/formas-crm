// «Usados antes» (Ro, 21/12/2026): en un pedido nuevo, los logos y bocetos anteriores de la empresa se sugieren (no se aplican
// solos); el elegido entra a la conversación apuntando al mismo archivo de Drive y desde ahí se asigna a un producto. Con los
// permisos de la pantalla, también desde el conector. Drive simulado (test/google-falso.mjs); datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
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
  assert.deepEqual([r.sugerir, r.items.find((i) => i.tipo === 'logo' && i.id === logo.id).en_este], [false, true]);
  await api('PUT', `/records/order/${nuevo.id}/logos/producto`, { producto: 'GORRA-1', logo_id: logo.id });

  // El boceto aprobado del otro pedido: queda para aprobar en este, con el mismo archivo de Drive.
  const mb = (await api('POST', `/records/order/${nuevo.id}/usados-antes`, { clave: `boceto:${boceto.id}` })).data;
  const b = await api('POST', `/records/order/${nuevo.id}/bocetos/desde-adjunto`, { adjunto_id: mb.adjuntos[0].id, producto: 'GORRA-1', producto_nombre: 'Gorra' });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  assert.deepEqual([b.data.estado, b.data.drive_id, b.data.origen_id], ['para_aprobar', boceto.drive_id, boceto.id]);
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
