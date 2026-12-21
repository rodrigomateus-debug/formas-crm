// Bocetos de la conversación en «Hoy en el depósito» (Rodrigo 18/12/2026: «a veces las chicas simplemente los mandan por la
// conversación y no los relacionan a los productos; si los productos NO tienen bocetos adjuntos, buscá adjuntos dentro de la
// conversación que tengan la palabra BOCETO y mostrá ese PDF a los del depo»). deposito.ts, conBocetosDeLaConversacion.
// Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(7000000 + (Date.now() % 999999));
const DIA = '2026-11-27';
const traer = (url, init) => fetch(url, init).catch(() => fetch(url, init));
async function call(method, path, body, headers = {}) {
  const res = await traer(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString();
const idDe = (out) => JSON.parse(out)[0].results[0].id;
const PDF = Buffer.from('%PDF-1.4\n% boceto de prueba\n%%EOF');

test('Depósito: sin bocetos cargados, los «boceto» de la conversación del pedido', async () => {
  const dep = (await call('POST', '/users', { name: `Mesa conv ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const prod = (await call('POST', '/users', { email: `prod-conv.${RUN}@formas.ar`, name: `Prod ${RUN}`, role: 'member', perfiles: ['produccion'] })).data;
  const vende = (await call('POST', '/users', { email: `vende-conv.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const D = { 'x-dev-user': dep.email };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Conversación` } })).data;
  const P = `bc${RUN}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${P}', ${pedido.id}, '${P}', 1, 'PDV', '${NPDV}', 'Cliente Conv ${RUN}', 'en produccion')`);
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES
    ('${P}a', ${pedido.id}, '${P}', 0, 'Gorra ${RUN}', 100, 'listo para entregar', '${DIA}')`);

  // Mensajes con archivos: la conversación de todos (el admin de pruebas) y la interna (Producción).
  const url = `/records/order/${pedido.id}/conversacion`;
  const mandar = async (nombres, { interno = false, headers = {} } = {}) => {
    const ids = [];
    for (const n of nombres) {
      const fd = new FormData();
      fd.append('archivo', new File([PDF], n, { type: 'application/pdf' }));
      const r = await fetch(`${CRM}/api${url}/adjuntos`, { method: 'POST', body: fd, headers });
      const a = await r.json();
      assert.equal(r.status, 201, JSON.stringify(a));
      ids.push(a.id);
    }
    const m = await call('POST', url, { body: 'te paso el boceto', adjuntos: ids, interno }, headers);
    assert.equal(m.status, 201, JSON.stringify(m.data));
    return { mensaje: m.data.id, ids };
  };
  const conv = await mandar([`BOCETO - Gorra ${RUN}.pdf`, `Logo cliente ${RUN}.pdf`]);
  const tilde = await mandar([`Bocéto técnico ${RUN}.pdf`]);
  const interno = await mandar([`boceto final ${RUN}.pdf`], { interno: true, headers: { 'x-dev-user': prod.email } });
  const borrado = await mandar([`Boceto viejo ${RUN}.pdf`]);
  assert.equal((await call('DELETE', `/mensajes/${borrado.mensaje}`)).status, 200);

  const tarjeta = async () => (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data.tarjetas.find((x) => x.pdv === NPDV);
  let t = await tarjeta();
  assert.ok(t, 'la tarjeta de prueba está en el día');
  const ids = t.bocetos.map((b) => b.id);
  assert.deepEqual(ids, [interno.ids[0], tilde.ids[0], conv.ids[0]], 'los «boceto» (con tilde o en mayúsculas, también el interno), los más nuevos primero');
  assert.ok(!ids.includes(conv.ids[1]), 'el logo no');
  assert.ok(!ids.includes(borrado.ids[0]), 'el de un mensaje borrado no');
  const b = t.bocetos.find((x) => x.id === conv.ids[0]);
  assert.deepEqual([b.origen, b.url, b.producto], ['conversacion', `/api/deposito/adjuntos/${conv.ids[0]}`, null]);
  assert.ok(b.enviado?.at, 'cuándo se mandó');

  // La mesa abre el PDF de la conversación de todos; no el logo (no es un boceto) ni nada de un mensaje borrado.
  const ver = await traer(`${CRM}/api/deposito/adjuntos/${conv.ids[0]}`, { headers: D });
  assert.equal(ver.status, 200);
  assert.equal(Buffer.compare(Buffer.from(await ver.arrayBuffer()), PDF), 0);
  assert.equal((await traer(`${CRM}/api/deposito/adjuntos/${conv.ids[1]}`, { headers: D })).status, 404);
  assert.equal((await traer(`${CRM}/api/deposito/adjuntos/${borrado.ids[0]}`, { headers: D })).status, 404);
  assert.equal((await traer(`${CRM}/api/deposito/adjuntos/${conv.ids[0]}`, { headers: { 'x-dev-user': vende.email } })).status, 403, 'Ventas no entra a la ruta de la mesa');

  // Claude: deposito_dia trae lo mismo.
  const tok = (await call('POST', '/tokens', { name: `MCP ${dep.name}`, source: 'mcp', user_id: dep.id })).data.token;
  const r = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deposito_dia', arguments: { fecha: DIA } } }) })).json();
  const tm = JSON.parse(r.result.content[0].text).tarjetas.find((x) => x.pdv === NPDV);
  assert.deepEqual(tm.bocetos.map((x) => x.id), ids);

  // Con el boceto cargado en el producto (con «Cargar en un producto», mismo nombre), la conversación ya no aparece.
  const cargado = idDe(sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, drive_id)
    VALUES (${pedido.id}, 'Gorra ${RUN}', 'Gorra ${RUN}', 'tecnico', 'aprobado', 1, 'BOCETO - Gorra ${RUN}.pdf', 'application/pdf', 'falso-${RUN}') RETURNING id`));
  t = await tarjeta();
  assert.deepEqual(t.productos[0].bocetos.map((x) => x.id), [cargado]);
  assert.deepEqual(t.bocetos, [], 'todos los productos tienen boceto: no se buscan en la conversación');

  // Con un segundo producto sin boceto vuelven, salvo el que ya se cargó (mismo nombre).
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, cantidad, estado, entrega_real) VALUES
    ('${P}b', ${pedido.id}, '${P}', 0, 'Taza ${RUN}', 50, 'listo para entregar', '${DIA}')`);
  t = await tarjeta();
  assert.deepEqual(t.bocetos.map((x) => x.id), [interno.ids[0], tilde.ids[0]]);

  // Y si hay un boceto general cargado, manda ese.
  const general = idDe(sql(`INSERT INTO bocetos (record_id, tipo, estado, version, nombre, mime, drive_id)
    VALUES (${pedido.id}, 'tecnico', 'aprobado', 1, 'General ${RUN}.pdf', 'application/pdf', 'falso-${RUN}') RETURNING id`));
  t = await tarjeta();
  assert.deepEqual(t.bocetos.map((x) => x.id), [general]);
});
