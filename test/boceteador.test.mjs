// El Boceteador adentro del Hub (Ro, 21/12/2026): con qué se abre (datos del pedido y boceto a repetir), guardar el PDF con sus
// datos para volver a abrirlo, y los permisos, también desde el conector. Drive simulado; datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function api(method, path, body, headers = {}) {
  const fd = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(fd || body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: fd || body === undefined ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const form = (nombre, type, campos = {}, datos) => {
  const fd = new FormData();
  fd.append('archivo', new File([`%PDF-1.4\n% ${nombre}\n%%EOF`], nombre, { type }));
  if (datos !== undefined) fd.append('datos', new File([datos], 'boceto.json', { type: 'application/json' }));
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  return fd;
};
const crear = async (type, props, associations = []) => (await api('POST', `/records/${type}`, { props, associations })).data;
const tokenDe = async (id) => (await api('POST', '/tokens', { name: `MCP ${id}`, source: 'mcp', user_id: id })).data.token;
const herramienta = (tok) => async (name, args = {}) => {
  const r = (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return { error: !!r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
};
const sinDrive = async (t) => {
  if (!(await api('GET', '/integrations/bocetos')).data.cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return true; }
  await api('PUT', '/integrations/bocetos', { carpeta: '0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
  return false;
};

let g;
before(async () => { g = await googleFalso(); });
after(async () => { await g.cerrar(); });

test('boceteador: guarda el PDF con sus datos, se repite en otro pedido y queda dicho de cuál sale', async (t) => {
  if (await sinDrive(t)) return;
  const emp = await crear('company', { name: `Boceteador ${RUN}` });
  const viejo = await crear('order', { hs_order_name: `Viejo ${RUN}`, pdv_finnegans: '90210' }, [emp.id]);
  const nuevo = await crear('order', { hs_order_name: `Nuevo ${RUN}`, pdv_finnegans: '90455' }, [emp.id]);
  const datos = JSON.stringify({ pages: [{ imgLogo: 'data:x' }] });

  const b = (await api('POST', `/records/order/${viejo.id}/bocetos`, form('Boceto 90210.pdf', 'application/pdf', { producto: 'TAZ', producto_nombre: 'Taza' }, datos))).data;
  assert.equal(b.tiene_datos, 1);
  assert.deepEqual(g.drive.archivos.slice(-2).map((a) => a.name), ['Boceto 90210.pdf', 'Boceto 90210.json']);
  assert.equal(g.drive.archivos.at(-1).parent, g.drive.archivos.at(-2).parent, 'en la misma carpeta');
  assert.deepEqual((await api('GET', `/bocetos/${b.id}/datos`)).data, JSON.parse(datos));
  assert.equal((await api('POST', `/records/order/${viejo.id}/bocetos`, form('x.pdf', 'application/pdf', {}, '{roto'))).status, 400);

  // Con qué se abre en el pedido nuevo.
  const d = (await api('GET', `/records/order/${nuevo.id}/boceteador?repetir=boceto:${b.id}&cantidad=250%20unidades`)).data;
  assert.equal(d.pdv, '90455');
  assert.equal(d.cliente, `Boceteador ${RUN}`);
  assert.match(d.fecha, /^\d\d\/\d\d\/\d{4}$/);
  assert.deepEqual([d.repetir.boceto_id, d.repetir.tiene_datos, d.repetir.producto, d.repetir.mismo], [b.id, true, 'TAZ', false]);
  const link = new URL(d.link);
  assert.equal(link.pathname, `/orders/${nuevo.id}`);
  assert.deepEqual([link.searchParams.get('repetir'), link.searchParams.get('cantidad')], [`boceto:${b.id}`, '250 unidades']);
  // Sin repetir: uno nuevo.
  assert.equal((await api('GET', `/records/order/${nuevo.id}/boceteador`)).data.repetir, null);

  // El repetido queda aprobado, como todos, con la nota y de cuál sale.
  const r = (await api('POST', `/records/order/${nuevo.id}/bocetos`, form('Boceto 90455.pdf', 'application/pdf', { producto: 'TAZ', nota: 'Repite el de Viejo.', repite: String(b.id) }, datos))).data;
  assert.deepEqual([r.estado, r.nota, r.origen_id, r.tiene_datos], ['aprobado', 'Repite el de Viejo.', b.id, 1]);

  // Usado tal cual desde la conversación, también se puede volver a abrir.
  const otro = await crear('order', { hs_order_name: `Otro ${RUN}` }, [emp.id]);
  const m = (await api('POST', `/records/order/${otro.id}/usados-antes`, { clave: `boceto:${b.id}` })).data;
  assert.equal((await api('POST', `/records/order/${otro.id}/bocetos/desde-adjunto`, { adjunto_id: m.adjuntos[0].id, producto: 'TAZ' })).data.tiene_datos, 1);
  // Y el del negocio usado en el pedido.
  const neg = await crear('deal', { dealname: `Negocio ${RUN}` }, [emp.id]);
  const bn = (await api('POST', `/records/deal/${neg.id}/bocetos`, form('Boceto negocio.pdf', 'application/pdf', { producto: 'Taza' }, datos))).data;
  assert.equal((await api('POST', `/bocetos/${bn.id}/usar`, { order_id: otro.id, producto: 'TAZ' })).data.tiene_datos, 1);

  // Uno subido hecho (de antes de esto) no tiene datos: se lee de su PDF. Una imagen no se puede repetir.
  const sub = (await api('POST', `/records/order/${viejo.id}/bocetos`, form('Subido.pdf', 'application/pdf'))).data;
  assert.equal(sub.tiene_datos, 0);
  assert.equal((await api('GET', `/bocetos/${sub.id}/datos`)).status, 404);
  assert.equal((await api('GET', `/records/order/${nuevo.id}/boceteador?repetir=boceto:${sub.id}`)).data.repetir.tiene_datos, false);
  const img = (await api('POST', `/records/order/${viejo.id}/bocetos`, form('Boceto foto.png', 'image/png'))).data;
  assert.equal((await api('GET', `/records/order/${nuevo.id}/boceteador?repetir=boceto:${img.id}`)).status, 400);
  // De otra empresa, no.
  const ajeno = await crear('order', { hs_order_name: `Ajeno ${RUN}` }, [(await crear('company', { name: `Ajena ${RUN}` })).id]);
  assert.equal((await api('GET', `/records/order/${ajeno.id}/boceteador?repetir=boceto:${b.id}`)).status, 404);
});

test('boceteador: cada uno con lo que ve, igual desde el conector', async (t) => {
  if (await sinDrive(t)) return;
  const usuario = async (n, extra) => (await api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra })).data;
  const ana = await usuario('ana-bo', { profile: 'comercial' });
  const vera = await usuario('vera-bo', { profile: 'comercial' });
  const mira = await usuario('mira-bo', { role: 'viewer' });
  const [hAna, hMira] = [ana, mira].map((u) => ({ 'x-dev-user': u.email }));
  const emp = await crear('company', { name: `Compartida ${RUN}` });
  const deVera = await crear('order', { hs_order_name: `De Vera ${RUN}`, owner_id: vera.id }, [emp.id]);
  const deAna = await crear('order', { hs_order_name: `De Ana ${RUN}`, owner_id: ana.id }, [emp.id]);
  const b = (await api('POST', `/records/order/${deVera.id}/bocetos`, form('Boceto Vera.pdf', 'application/pdf', {}, '{}'))).data;
  const b2 = (await api('POST', `/records/order/${deAna.id}/bocetos`, form('Boceto Ana.pdf', 'application/pdf', {}, '{}'))).data;

  assert.equal((await api('GET', `/records/order/${deVera.id}/boceteador`, undefined, hAna)).status, 403);
  assert.equal((await api('GET', `/bocetos/${b.id}/datos`, undefined, hAna)).status, 403);
  assert.equal((await api('GET', `/records/order/${deAna.id}/boceteador?repetir=boceto:${b.id}`, undefined, hAna)).status, 404, 'el de otra vendedora no se ofrece');
  assert.equal((await api('POST', `/records/order/${deAna.id}/bocetos`, form('z.pdf', 'application/pdf', { repite: String(b.id) }), hAna)).status, 403);
  assert.equal((await api('GET', `/records/order/${deAna.id}/boceteador`, undefined, hAna)).data.ejecutivo, ana.name);
  assert.equal((await api('GET', `/records/order/${deAna.id}/boceteador`, undefined, hMira)).status, 403, '«Solo mira» no hace bocetos');

  const claude = herramienta(await tokenDe(ana.id));
  const r = await claude('boceto_preparar', { type: 'order', id: deAna.id, repetir: `boceto:${b2.id}`, cantidad: '80 unidades', obs_logo: 'Centrado' });
  assert.equal(r.error, false, r.data);
  assert.deepEqual([r.data.repetir.mismo, new URL(r.data.link).searchParams.get('obs_logo')], [true, 'Centrado']);
  assert.equal((await claude('boceto_preparar', { type: 'order', id: deVera.id })).error, true);
  assert.equal((await herramienta(await tokenDe(mira.id))('boceto_preparar', { type: 'order', id: deAna.id })).error, true);
});
