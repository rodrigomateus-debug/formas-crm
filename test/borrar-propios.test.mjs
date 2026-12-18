// Borrar lo que uno creó (pedido de Rodrigo del 18/12/2026, src/worker/borrarPropios.ts): con «Edita», cada uno borra los
// negocios y pedidos que cargó él (no los de otros, aunque sea el propietario), salvo que el pedido ya tenga factura, PDV
// en Producción o datos de Finnegans; el motivo dice qué hacer. Igual en la ficha, la selección y el conector.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const herramientaDe = (tok) => async (name, args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

// Los pedidos vienen de Finnegans (no los crea una vendedora): el admin lo carga y se lo deja «creado por» ella.
// Lo que trae Finnegans (factura, pedido, cobro) son campos de solo lectura: se escriben directo, como la sincronización.
async function pedidoDe(u, nombre, props = {}) {
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${RUN} · ${nombre}`, owner_id: u.id } })).data;
  assert.ok(p?.id, `pedido ${nombre}`);
  const sets = Object.entries(props).map(([k, v]) => `, '$.${k}', ${typeof v === 'number' ? v : `'${v}'`}`).join('');
  sql(`UPDATE records SET created_by = ${u.id}${sets ? `, props = json_set(props${sets})` : ''} WHERE id = ${p.id}`);
  return p;
}

test('borrar lo propio: negocios y pedidos que creó cada uno, sin factura, Producción ni Finnegans', async () => {
  const vende = await usuario('vende-borra', { profile: 'comercial' });
  const otra = await usuario('otra-borra', { profile: 'comercial' });
  const mira = await usuario('mira-borra', { profile: 'comercial', role: 'viewer' });

  // Su negocio: lo borra y lo restaura (deshacer).
  const neg = await call('POST', '/records/deal', { props: { dealname: `Borrar ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled' } }, como(vende));
  assert.equal(neg.status, 201, JSON.stringify(neg.data));
  assert.equal(neg.data.created_by, vende.id, 'la ficha dice quién lo creó');
  assert.deepEqual((await call('GET', `/records/deal/${neg.data.id}/puede-borrar`, undefined, como(vende))).data, { puede: true, motivo: null });
  assert.equal((await call('DELETE', `/records/deal/${neg.data.id}`, undefined, como(vende))).status, 200, 'borra su negocio');
  assert.equal((await call('POST', `/records/deal/${neg.data.id}/restore`, undefined, como(vende))).status, 200, 'y lo restaura');

  // Un negocio que es de ella pero lo cargó otro (el admin): no.
  const ajeno = (await call('POST', '/records/deal', { props: { dealname: `Ajeno ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', owner_id: vende.id } })).data;
  const noAjeno = await call('DELETE', `/records/deal/${ajeno.id}`, undefined, como(vende));
  assert.equal(noAjeno.status, 403);
  assert.match(JSON.stringify(noAjeno.data), /quien lo creó/);
  assert.match(JSON.stringify(noAjeno.data), /Combinar con otro/);

  // Su pedido sin nada afuera del Hub (el duplicado del 18/12): se borra.
  const dup = await pedidoDe(vende, 'Duplicado');
  assert.equal((await call('DELETE', `/records/order/${dup.id}`, undefined, como(vende))).status, 200, 'borra el pedido duplicado');

  // Con factura, con datos de Finnegans o con PDV en Producción: no, y dice por qué.
  const casos = [
    [await pedidoDe(vende, 'Facturado', { factura_numero: 'A-0001-00000001' }), /tiene factura/],
    [await pedidoDe(vende, 'Finnegans', { pedido_finnegans: 'PEDVTASTP-00099999' }), /datos de Finnegans/],
    [await pedidoDe(vende, 'Cobrado', { importe_cobrado: 1000 }), /datos de Finnegans/],
  ];
  const enProd = await pedidoDe(vende, 'Producción');
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre) VALUES ('t${RUN}', 't${RUN}', 1, ${enProd.id}, 'PDV prueba')`);
  casos.push([enProd, /PDV en Producción/]);
  const conSolicitud = await pedidoDe(vende, 'Solicitud');
  sql(`INSERT INTO facturaciones (record_id, estado, solicitada_por) VALUES (${conSolicitud.id}, 'solicitada', ${vende.id})`);
  casos.push([conSolicitud, /tiene factura/]);
  for (const [p, motivo] of casos) {
    const pb = await call('GET', `/records/order/${p.id}/puede-borrar`, undefined, como(vende));
    assert.equal(pb.data.puede, false, p.name);
    assert.match(pb.data.motivo, motivo);
    const no = await call('DELETE', `/records/order/${p.id}`, undefined, como(vende));
    assert.equal(no.status, 403, `${p.name} no se borra`);
    assert.match(JSON.stringify(no.data), motivo);
  }
  // El admin sí lo borra (como siempre).
  assert.equal((await call('DELETE', `/records/order/${casos[0][0].id}`)).status, 200, 'el admin borra el facturado');

  // Un negocio suyo con un pedido en Producción: no.
  const negProd = await call('POST', '/records/deal', { props: { dealname: `Con pedido ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled' }, associations: [enProd.id] }, como(vende));
  assert.equal(negProd.status, 201, JSON.stringify(negProd.data));
  const noNeg = await call('DELETE', `/records/deal/${negProd.data.id}`, undefined, como(vende));
  assert.equal(noNeg.status, 403);
  assert.match(JSON.stringify(noNeg.data), /su pedido .* tiene el PDV en Producción/);

  // Contactos: siguen siendo de admin y «Edita y borra».
  const cto = await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Borra', lastname: RUN, email: `borra.${RUN}@ejemplo.com`, owner_id: vende.id } });
  assert.equal(cto.status, 201, JSON.stringify(cto.data));
  sql(`UPDATE records SET created_by = ${vende.id} WHERE id = ${cto.data.id}`);
  assert.equal((await call('DELETE', `/records/contact/${cto.data.id}`, undefined, como(vende))).status, 403, 'contactos no');

  // Otra vendedora no borra lo de vende (ni lo ve); «Solo mira» tampoco.
  const suyo = await pedidoDe(vende, 'Suyo');
  assert.notEqual((await call('DELETE', `/records/order/${suyo.id}`, undefined, como(otra))).status, 200, 'otra no');
  sql(`UPDATE records SET created_by = ${mira.id}, owner_id = ${mira.id} WHERE id = ${suyo.id}`);
  assert.equal((await call('DELETE', `/records/order/${suyo.id}`, undefined, como(mira))).status, 403, 'solo mira no');
  sql(`UPDATE records SET created_by = ${vende.id}, owner_id = ${vende.id} WHERE id = ${suyo.id}`);

  // Selección de la lista: borra lo que puede y devuelve el resto con el motivo.
  const lote = await call('POST', '/records/order/batch', { ids: [suyo.id, enProd.id], archive: true }, como(vende));
  assert.equal(lote.status, 200, JSON.stringify(lote.data));
  assert.equal(lote.data.archived, 1);
  assert.equal(lote.data.failed.length, 1);
  assert.equal(lote.data.failed[0].id, enProd.id);
  assert.match(lote.data.failed[0].error, /PDV en Producción/);

  // Conector: archivar_registro con las mismas reglas.
  const h = herramientaDe(await tokenDe(vende));
  const porClaude = await pedidoDe(vende, 'Claude');
  const ok = await h('archivar_registro', { type: 'order', id: porClaude.id });
  assert.ok(!ok.isError, ok.content?.[0]?.text);
  const no = await h('archivar_registro', { type: 'order', id: conSolicitud.id });
  assert.equal(no.isError, true);
  assert.match(no.content[0].text, /tiene factura/);
  const vuelve = await h('archivar_registro', { type: 'order', id: porClaude.id, restaurar: true });
  assert.ok(!vuelve.isError, vuelve.content?.[0]?.text);
});
