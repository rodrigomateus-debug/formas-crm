// El nombre de los artículos genéricos sigue al renglón de Finnegans (22/12/2026). Un PDV con dos productos del mismo SKU
// genérico y la misma cantidad quedó con el nombre de la ficha («PRODUCCION SIMPLE … GENERICO») aunque el pedido decía qué
// eran: se había armado antes del arreglo del 21/12 y, al releer el pedido, los renglones perdieron su artículo, así que la
// migración 0191 no los encontró. Acá: ese caso, la descripción que llega o cambia después, y el nombre puesto a mano.
// Datos inventados. Réplica a ClickUp apagada y Finnegans simulado en el puerto 8797 (variables de .dev.vars.example).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(70000 + Math.floor(Math.random() * 9000));
const STAGE = { confirmado: '4b27b500-f031-4927-9811-68a0b525cbae' };
const MAZO = `PICPS_GE_M${RUN}`.toUpperCase(), GORRO = `PICPS_GE_G${RUN}`.toUpperCase();
const FICHA = 'PRODUCCION SIMPLE DE PRUEBA GENERICO';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command, json = false) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', ...(json ? ['--json'] : []), '--command', command], { stdio: 'pipe' }).toString();

// Lo que dice Finnegans del pedido; se cambia a mitad de la prueba.
let items = [];
const item = (code, desc, cant) => ({ ProductoCodigo: code, Descripcion: desc, Cantidad: cant, Precio: 100, IncluyeImpuesto: false });
let server;
let antes = null;
let pedidoId = null;
before(async () => {
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (b, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (p === '/fin/oauth/token') return res.end('"token-de-prueba"');
    if (p === `/fin/pedidoVenta/PEDVTAFP - ${NPDV.padStart(8, '0')}`) return send({ Cliente: 'C-NOM', MonedaCodigo: 'PES', Items: items });
    if (p.startsWith('/fin/producto/')) return send({ Nombre: FICHA, ProductoRubroCodigo: 'BAZ' });
    if (p.startsWith('/fin/reports/')) return send([]);
    send({ error: 'no simulado' }, 404);
  });
  await new Promise((r) => server.listen(8797, r));
});
after(async () => {
  server.close();
  // Los avisos de esta prueba salen de la fila (a todo el perfil Producción): si no, la fila de mails de la base compartida
  // crece y las pruebas que vienen después (remitos.test.mjs) no alcanzan a mandar los suyos en una pasada (LIMIT 200).
  if (pedidoId) sql(`UPDATE avisos SET sent_at = COALESCE(sent_at, '2026-01-01T00:00:00Z') WHERE record_id = ${pedidoId}`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});

const pdvDe = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data.pdvs.find((p) => p.npdv === NPDV);
// Releer los renglones de Finnegans, como la corrida de cada 6 horas o «Sincronizar ahora».
const releer = async (id) => (await call('GET', `/records/order/${id}/products?refresh=1`)).data;

test('genéricos: el nombre llega solo a su artículo, también con dos del mismo SKU y cantidad', async (t) => {
  if (!(await call('GET', '/integrations/pedidos')).data.finnegans?.configured) {
    t.skip('wrangler dev sin Finnegans de prueba (ver .dev.vars.example)'); return;
  }
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Nombres ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: STAGE.confirmado, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  pedidoId = p.id;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id}`);
  // Se arma con las descripciones vacías: los cuatro artículos nacen con el nombre de la ficha genérica.
  items = [item(MAZO, '.', 200), item(MAZO, '.', 200), item(GORRO, '', 175), item(GORRO, '', 175)];
  await releer(p.id);
  await call('POST', '/integrations/clickup/sync', {});
  const orden = JSON.parse(sql(`SELECT clickup_task FROM line_items WHERE record_id = ${p.id} ORDER BY position`, true))[0].results.map((x) => x.clickup_task);
  assert.equal(new Set(orden).size, 4, JSON.stringify(orden));
  const nombres = async () => { const arts = (await pdvDe()).articulos; return orden.map((id) => arts.find((a) => a.task_id === id)?.nombre); };
  assert.deepEqual(await nombres(), [FICHA, FICHA, FICHA, FICHA]);
  // Como quedó el PDV real: los renglones sin su artículo.
  sql(`UPDATE line_items SET clickup_task = NULL, status = NULL WHERE record_id = ${p.id}`);

  // Finnegans dice qué son. Salud lo muestra si el Hub todavía no lo pasó.
  const [A, B, C, D] = ['Mazo A', 'Mazo B', 'Gorro A', 'Gorro B'].map((x) => `${x} ${RUN}`);
  sql(`UPDATE line_items SET description = 'Mazo A ${RUN}' WHERE record_id = ${p.id} AND position = 0`);
  const ch = (await call('POST', '/salud/chequeos/correr')).data.chequeos.find((c) => c.clave === 'generico_sin_nombre');
  assert.ok(ch.cantidad >= 1, JSON.stringify(ch));
  items = [item(MAZO, A, 200), item(MAZO, B, 200), item(GORRO, C, 175), item(GORRO, D, 175)];
  let prods = await releer(p.id);
  assert.deepEqual(await nombres(), [A, B, C, D], 'cada nombre en su artículo');
  assert.ok((await pdvDe()).articulos.every((a) => !a.sin_detalle && !a.quitado_fin));
  assert.deepEqual(prods.items.map((i) => i.clickup_task), orden, 'el pedido vuelve a mostrar el estado de cada uno');

  // Releer no los suelta (antes se perdían en la primera relectura), ni si cambia el orden de los renglones.
  items = [item(MAZO, B, 200), item(MAZO, A, 200), item(GORRO, C, 175), item(GORRO, D, 175)];
  prods = await releer(p.id);
  assert.deepEqual(prods.items.map((i) => i.clickup_task), [orden[1], orden[0], orden[2], orden[3]]);
  assert.deepEqual(await nombres(), [A, B, C, D]);

  // Producción renombra uno a mano; después cambian los dos en Finnegans: el puesto a mano queda, el otro sigue al pedido.
  assert.equal((await call('PATCH', `/produccion/${orden[2]}/pieza`, { nombre: `A mano ${RUN}` })).status, 200);
  items = [item(MAZO, B, 200), item(MAZO, A, 200), item(GORRO, `Gorro A azul ${RUN}`, 175), item(GORRO, `Gorro B rojo ${RUN}`, 175)];
  await releer(p.id);
  assert.deepEqual(await nombres(), [A, B, `A mano ${RUN}`, `Gorro B rojo ${RUN}`]);
  // El cambio de un nombre que ya decía el producto se avisa, una sola vez; completar el genérico, no.
  await releer(p.id);
  const avisos = (await call('GET', '/notificaciones?limite=50')).data.items.filter((x) => x.record_id === p.id && x.kind === 'pdv_cambio_fin');
  assert.equal(avisos.length, 1, JSON.stringify(avisos));
  assert.match(avisos[0].texto, new RegExp(`Gorro B ${RUN} ahora es Gorro B rojo ${RUN}`));

  // Si en Finnegans borran la descripción, no se vuelve al genérico.
  items = items.map((x) => ({ ...x, Descripcion: '' }));
  await releer(p.id);
  assert.deepEqual(await nombres(), [A, B, `A mano ${RUN}`, `Gorro B rojo ${RUN}`]);
});
