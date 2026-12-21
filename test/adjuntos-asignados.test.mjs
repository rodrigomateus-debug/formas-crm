// Marca en la conversación de los archivos ya cargados en un producto (src/worker/adjuntosAsignados.ts, pedido de Rodrigo
// del 18/12/2026). Un adjunto cuenta como cargado si el pedido tiene un boceto vigente o un logo elegido para un producto con
// el mismo nombre (sin mayúsculas ni tildes) y el mismo tamaño. La conversación lo trae en cada adjunto (`asignado`) y entero
// en `asignados` (también al pedir solo lo nuevo); desde Claude, conversacion_ficha devuelve lo mismo con los permisos de la
// pantalla. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
const tokenDe = async (id) => (await call('POST', '/tokens', { name: `MCP ${id}`, source: 'mcp', user_id: id })).data.token;
const herramienta = (tok) => async (name, args = {}) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;

test('adjuntos de la conversación ya cargados en un producto: marca en la pantalla y en el conector', async () => {
  const emp = (await call('POST', '/records/company', { props: { name: `Termos Prueba ${RUN}` } })).data;
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV marca ${RUN}` }, associations: [emp.id] })).data;
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, 0, 'BOT${RUN}', 'Botella acero 750', 50), (${ped.id}, 1, 'TER${RUN}', 'Termo 1 L', 20), (${ped.id}, 2, 'TAZ${RUN}', 'Taza', 10)`);
  sql(`INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'clickup', 999)`);
  const url = `/records/order/${ped.id}/conversacion`;

  const subir = async (bytes, nombre, tipo) => {
    const fd = new FormData();
    fd.append('archivo', new File([bytes], nombre, { type: tipo }));
    const res = await fetch(`${CRM}/api${url}/adjuntos`, { method: 'POST', body: fd });
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    return data;
  };
  const PDF = (s) => Buffer.from(`%PDF-1.4\n% ${s}\n%%EOF`);
  const boceto = await subir(PDF('boceto botella'), 'Boceto Botella.pdf', 'application/pdf');
  const logo = await subir(PDF('logo cliente vectorial'), 'logo cliente.pdf', 'application/pdf');
  const otro = await subir(PDF('otra cosa'), 'Cotización.pdf', 'application/pdf');
  const mismoNombre = await subir(PDF('boceto botella, otra versión más larga'), 'Boceto Botella.pdf', 'application/pdf');
  assert.equal((await call('POST', url, { body: 'Te paso boceto, logo y la cotización', adjuntos: [boceto.id, logo.id, otro.id] })).status, 201);
  assert.equal((await call('POST', url, { body: 'Otra versión', adjuntos: [mismoNombre.id] })).status, 201);

  // Nada cargado todavía: sin marcas.
  let c = (await call('GET', url)).data;
  assert.deepEqual(c.asignados, {});

  // Como lo deja «Cargar en un producto»: boceto en la botella (mismo nombre, otra mayúscula, mismo tamaño) y el logo elegido
  // para la botella y el termo.
  sql(`INSERT INTO bocetos (record_id, producto, producto_nombre, tipo, estado, version, nombre, size, drive_id) VALUES
    (${ped.id}, 'BOT${RUN}', 'Botella acero 750', 'tecnico', 'para_aprobar', 1, 'boceto botella.pdf', ${boceto.size}, 'b-${RUN}')`);
  sql(`INSERT INTO logos (company_id, nombre, formato, size, curvas, principal, drive_id, record_id) VALUES (${emp.id}, 'logo cliente.pdf', 'pdf', ${logo.size}, 'ok', 1, 'l-${RUN}', ${ped.id})`);
  sql(`INSERT INTO producto_logos (record_id, producto, logo_id) SELECT ${ped.id}, p.code, l.id FROM logos l, (SELECT 'BOT${RUN}' AS code UNION SELECT 'TER${RUN}') p
    WHERE l.company_id = ${emp.id}`);

  // Pidiendo solo lo nuevo (los mensajes ya no vienen): igual llegan todas las marcas.
  c = (await call('GET', `${url}?desde=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).data;
  assert.equal(c.items.filter((i) => i.kind === 'mensaje').length, 0);
  const ordenar = (l) => [...l].sort((x, y) => (x.como + x.producto).localeCompare(y.como + y.producto));
  assert.deepEqual(c.asignados[boceto.id], [{ como: 'boceto', producto: `BOT${RUN}`, producto_nombre: 'Botella acero 750', estado: 'para_aprobar' }]);
  assert.deepEqual(ordenar(c.asignados[logo.id]), [
    { como: 'logo', producto: `BOT${RUN}`, producto_nombre: 'Botella acero 750' },
    { como: 'logo', producto: `TER${RUN}`, producto_nombre: 'Termo 1 L' },
  ]);
  assert.equal(c.asignados[otro.id], undefined, 'la cotización no está en ningún producto');
  assert.equal(c.asignados[mismoNombre.id], undefined, 'mismo nombre pero otro archivo (otro tamaño): no cuenta');

  // Al aprobar el boceto, la marca lo dice; un boceto quitado deja de contar.
  sql(`UPDATE bocetos SET estado = 'aprobado' WHERE drive_id = 'b-${RUN}'`);
  c = (await call('GET', url)).data;
  assert.equal(c.asignados[boceto.id][0].estado, 'aprobado');
  const msg = c.items.find((i) => i.kind === 'mensaje' && i.adjuntos?.some((a) => a.id === boceto.id));
  assert.deepEqual(msg.adjuntos.find((a) => a.id === boceto.id).asignado, c.asignados[boceto.id], 'también en el adjunto del mensaje');
  assert.equal(msg.adjuntos.find((a) => a.id === otro.id).asignado, undefined);

  // Desde Claude: lo mismo, por la misma ruta.
  const yo = (await call('GET', '/me')).data;
  const admin = herramienta(await tokenDe(yo.id));
  const r = await admin('conversacion_ficha', { id: ped.id });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const desdeClaude = JSON.parse(r.content[0].text);
  assert.deepEqual(desdeClaude.asignados, c.asignados);

  sql(`UPDATE bocetos SET archived = 1 WHERE drive_id = 'b-${RUN}'`);
  assert.equal((await call('GET', url)).data.asignados[boceto.id], undefined, 'boceto quitado: sin marca');

  // Quien no ve el pedido no ve la conversación ni sus marcas, en la pantalla ni con Claude.
  const vera = (await call('POST', '/users', { email: `vera-marca.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const pantalla = await call('GET', url, undefined, { 'x-dev-user': vera.email });
  assert.equal(pantalla.status, 403);
  const v = await herramienta(await tokenDe(vera.id))('conversacion_ficha', { id: ped.id });
  assert.equal(v.isError, true);
  assert.equal(v.content[0].text, `Error: ${pantalla.data.error}`);
});
