// Bocetos en «Hoy en el depósito» (Rodrigo 17/12/2026: «que aparezcan los BOCETOS siempre que estén cargados en el PDV, para
// control del depo; si están linkeados en un producto, en el producto; si no, como generales»). docs/DEPOSITO.md.
// Los bocetos se cargan directo en la base (el archivo de Drive no hace falta para armar la lista). Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(6000000 + (Date.now() % 999999));
const DIA = '2026-11-26';
// Las inserciones con wrangler tardan unos segundos: la conexión que quedó abierta puede venir cerrada; se reintenta una vez.
const traer = (url, init) => fetch(url, init).catch(() => fetch(url, init));
async function call(method, path, body, headers = {}) {
  const res = await traer(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: res.status, data };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString(); }
    catch (e) {
      // La base local está ocupada por el servidor (SQLITE_BUSY): se reintenta.
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const idDe = (out) => JSON.parse(out)[0].results[0].id;

test('Depósito: los bocetos del pedido, en su producto o como generales', async () => {
  const dep = (await call('POST', '/users', { name: `Mesa bocetos ${RUN}`, role: 'member', perfiles: ['deposito'] })).data;
  const vende = (await call('POST', '/users', { email: `vende-boc.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const D = { 'x-dev-user': dep.email };
  const pedido = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Bocetos` } })).data;
  const P = `bo${RUN}`;
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, npdv, cliente, estado) VALUES ('${P}', ${pedido.id}, '${P}', 1, 'PDV', '${NPDV}', 'Cliente Bocetos ${RUN}', 'en produccion')`);
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, codigo, cantidad, estado, entrega_real) VALUES
    ('${P}a', ${pedido.id}, '${P}', 0, 'Gorra bordada ${RUN} - Azul', 'GOR-${RUN}', 100, 'listo para entregar', '${DIA}'),
    ('${P}b', ${pedido.id}, '${P}', 0, 'Taza blanca ${RUN}', NULL, 50, 'listo para entregar', '${DIA}'),
    ('${P}c', ${pedido.id}, '${P}', 0, 'Mochila ${RUN}', NULL, 20, 'pedido al proveedor', NULL)`);
  const boceto = (producto, nombre, extra = {}) => idDe(sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, mime, drive_id, archived)
    VALUES (${pedido.id}, ${producto ? `'${producto}'` : 'NULL'}, ${nombre ? `'${nombre}'` : 'NULL'}, '${extra.tipo ?? 'tecnico'}', '${extra.estado ?? 'para_aprobar'}', ${extra.version ?? 1},
      'boceto-${RUN}.pdf', '${extra.mime ?? 'application/pdf'}', 'falso-${RUN}', ${extra.archived ?? 0}) RETURNING id`));
  const gorraV1 = boceto(`GOR-${RUN}`, `Gorra bordada ${RUN}`, { version: 1 });
  const gorraV2 = boceto(`GOR-${RUN}`, `Gorra bordada ${RUN}`, { version: 2, estado: 'aprobado' });   // por código
  const taza = boceto(`Taza blanca ${RUN}`, `Taza blanca ${RUN}`, { tipo: 'referencia', mime: 'image/png' });   // por nombre
  const general = boceto(null, null);
  const perdido = boceto('OTRO-CODIGO', `Producto que no está ${RUN}`);   // atado a algo que no está en Producción: general
  const mochila = boceto(`Mochila ${RUN}`, `Mochila ${RUN}`);   // de un artículo que no se mueve ese día: no aparece
  const borrado = boceto(null, null, { archived: 1 });

  const dia = (await call('GET', `/deposito/dia?fecha=${DIA}`, undefined, D)).data;
  const t = dia.tarjetas.find((x) => x.pdv === NPDV);
  assert.ok(t, 'la tarjeta de prueba está en el día');
  const gorra = t.productos.find((p) => p.nombre.startsWith('Gorra')), tazaP = t.productos.find((p) => p.nombre.startsWith('Taza'));
  assert.deepEqual(gorra.bocetos.map((b) => [b.id, b.version, b.estado]), [[gorraV2, 2, 'aprobado']], 'la gorra: solo la última versión, por código');
  assert.deepEqual(tazaP.bocetos.map((b) => [b.id, b.tipo]), [[taza, 'referencia']], 'la taza: por nombre');
  assert.equal(gorra.bocetos[0].url, `/api/deposito/bocetos/${gorraV2}`);
  const gen = t.bocetos.map((b) => b.id).sort((a, b) => a - b);
  assert.deepEqual(gen, [general, perdido].sort((a, b) => a - b), 'generales: el sin producto y el de un producto que no está');
  assert.equal(t.bocetos.find((b) => b.id === perdido).producto, `Producto que no está ${RUN}`);
  const todos = [...t.bocetos, ...t.productos.flatMap((p) => p.bocetos)].map((b) => b.id);
  for (const no of [gorraV1, mochila, borrado]) assert.ok(!todos.includes(no), `no aparece el ${no}`);

  // También al buscar el PDV.
  const bus = (await call('GET', `/deposito/buscar?pdv=${NPDV}`, undefined, D)).data;
  assert.ok(bus.tarjetas.some((x) => x.bocetos?.some((b) => b.id === general)));

  // El archivo: la mesa puede pedirlo (la ruta está abierta para su perfil; sin Drive en las pruebas, no es un 403 ni un 404).
  const ver = await traer(`${CRM}/api/deposito/bocetos/${general}`, { headers: D });
  assert.ok(![403, 404].includes(ver.status), `la mesa puede ver el boceto (${ver.status})`);
  // Uno borrado no; uno de un pedido que no pasa por el depósito tampoco; y Ventas no entra a esta ruta.
  assert.equal((await traer(`${CRM}/api/deposito/bocetos/${borrado}`, { headers: D })).status, 404);
  const otro = (await call('POST', '/records/order', { props: { hs_order_name: `Sin producción ${RUN}` } })).data;
  const ajeno = idDe(sql(`INSERT INTO bocetos (record_id, nombre, drive_id) VALUES (${otro.id}, 'x.pdf', 'falso') RETURNING id`));
  assert.equal((await traer(`${CRM}/api/deposito/bocetos/${ajeno}`, { headers: D })).status, 404);
  assert.equal((await traer(`${CRM}/api/deposito/bocetos/${general}`, { headers: { 'x-dev-user': vende.email } })).status, 403);
  // La mesa sigue sin poder entrar a los bocetos del CRM (fuera de su lista blanca).
  assert.equal((await traer(`${CRM}/api/bocetos/${general}/archivo`, { headers: D })).status, 403);

  // Claude: deposito_dia los trae igual que la pantalla.
  const tok = (await call('POST', '/tokens', { name: `MCP ${dep.name}`, source: 'mcp', user_id: dep.id })).data.token;
  const r = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deposito_dia', arguments: { fecha: DIA } } }) })).json();
  const tm = JSON.parse(r.result.content[0].text).tarjetas.find((x) => x.pdv === NPDV);
  assert.deepEqual(tm.productos.find((p) => p.nombre.startsWith('Gorra')).bocetos.map((b) => b.id), [gorraV2]);

  // Y el archivo (bocetosClaude.ts): el link baja el boceto de la mesa y no el de un pedido que no pasa por ahí.
  if (!(await call('GET', '/integrations/bocetos')).data.cuenta_de_servicio) return;
  const g = await googleFalso();
  try {
    await call('PUT', '/integrations/bocetos', { carpeta: 'https://drive.google.com/drive/folders/0ARaizDeBocetos123', usuario: 'rodrigo.mateus@formaspublicitarias.com' });
    sql(`UPDATE bocetos SET drive_id = 'mesa-${RUN}' WHERE id = ${general}`);
    g.drive.archivos.push({ id: `mesa-${RUN}`, mime: 'application/pdf', data: Buffer.from('%PDF-mesa') });
    const pedir = async (id) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'deposito_boceto', arguments: { id } } }) })).json()).result;
    const { link } = JSON.parse((await pedir(general)).content.find((c) => c.type === 'text').text);
    assert.equal(await (await fetch(link)).text(), '%PDF-mesa');
    assert.equal((await pedir(ajeno)).isError, true);
  } finally { await g.cerrar(); }
});
