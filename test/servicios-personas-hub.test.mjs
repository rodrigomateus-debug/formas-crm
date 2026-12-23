// Lo otro que hacía la sincronización con ClickUp y dejó de hacerse al apagar la réplica (23/12/2026): recalcular el estado
// del pedido cuando un renglón pasa a servicio (o vuelve a producto), y sumar al «Asignado» a quien entra a Producción.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const NPDV = String(1100000 + Math.floor(Math.random() * 90000));   // rango propio (docs/BUGS.md, 16)
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae', ENTREGADO = '1237498998', PARCIAL = 'entregado_parcial';
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const sync = () => call('POST', '/integrations/clickup/sync', {});
const vista = async () => (await call('GET', '/produccion?unidades=CORPORATE&cerrados=1')).data;

let antes = null;
const usuarios = [];
after(async () => {
  for (const id of usuarios) await call('DELETE', `/users/${id}`, {});
  sql(`DELETE FROM clickup_personas WHERE nombre LIKE '%${RUN}'`);
  if (antes) await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades });
});
async function pedido() {
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${NPDV} · Servicios ${RUN}`, pdv_finnegans: NPDV,
    unidad_de_negocio: 'CORPORATE', cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2026-12-30' } })).data;
  assert.ok(p?.id, JSON.stringify(p));
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${NPDV}') WHERE id = ${p.id};
    INSERT INTO line_items (record_id, position, code, name, description, quantity) VALUES (${p.id}, 0, 'MOCHI-${RUN}', 'Mochila ${RUN}', 'Mochila ${RUN}', 10), (${p.id}, 1, 'ARMADO-${RUN}', 'Armado ${RUN}', 'Armado ${RUN}', 1);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${p.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  await sync();
  return p.id;
}

test('sin ClickUp, pasar un renglón a servicio recalcula el estado del pedido en el momento', async () => {
  antes = (await call('GET', '/produccion/config')).data;
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).data.replica_clickup, false);
  const id = await pedido();
  const etapa = async () => (await call('GET', `/records/order/${id}`)).data.record.props.hs_pipeline_stage;
  const tipo = async (t) => assert.equal((await call('PUT', `/records/order/${id}/products/tipo`, { code: `ARMADO-${RUN}`, tipo: t })).status, 200);

  // Todavía no arrancó nada: el cambio no toca la etapa que tenga el pedido.
  await tipo('servicio');
  assert.equal(await etapa(), CONFIRMADO);
  await tipo('producto');

  const mochila = (await vista()).pdvs.find((x) => x.npdv === NPDV).articulos.find((a) => a.nombre.startsWith('Mochila'));
  assert.equal((await call('PATCH', `/produccion/${mochila.task_id}`, { campo: 'estado', valor: 'entregados' })).status, 200);
  assert.equal(await etapa(), PARCIAL, 'el armado, como producto, falta entregarlo');
  await tipo('servicio');
  assert.equal(await etapa(), ENTREGADO, 'sin esperar ninguna sincronización');
  await tipo('producto');
  assert.equal(await etapa(), PARCIAL, 'y al revés');
});

test('sin ClickUp, a quien entra a Producción se le puede asignar enseguida', async () => {
  const crear = async (nombre, extra) => { const u = (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`.toLowerCase(), name: `${nombre} ${RUN}`, role: 'member', ...extra })).data; usuarios.push(u.id); return u; };
  const persona = async (u) => (await vista()).personas.filter((p) => p.user_id === u.id);
  const nueva = await crear('Nueva', { profile: 'produccion' });
  const [p] = await persona(nueva);
  assert.equal(p?.produccion, 1, 'está en la lista del «Asignado»');
  const pdv = (await vista()).pdvs.find((x) => x.npdv === NPDV);
  const r = await call('PATCH', `/produccion/${pdv.task_id}`, { campo: 'asignados', valor: [p.clickup_id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const con = (await vista()).pdvs.find((x) => x.npdv === NPDV);
  assert.deepEqual(con.asignados, [p.clickup_id]);
  assert.ok((await call('GET', '/produccion/asignar')).data.responsables.some((x) => x.id === nueva.id), 'y puede ser responsable de una unidad');

  // Una vendedora no entra; si después pasa a Producción, sí, una sola vez.
  const vende = await crear('Vende', { profile: 'comercial' });
  assert.equal((await persona(vende)).length, 0);
  assert.equal((await call('PATCH', `/users/${vende.id}`, { profile: 'produccion' })).status, 200);
  await sync();
  assert.equal((await persona(vende)).length, 1);
  // Al volver a Ventas, deja de poder elegirse.
  assert.equal((await call('PATCH', `/users/${vende.id}`, { profile: 'comercial' })).status, 200);
  assert.equal((await persona(vende))[0].produccion, 0);

  // Si ya figuraba de ClickUp sin usuario, se ata: no queda dos veces.
  const cu = 700000000 + Math.floor(Math.random() * 1e7);
  sql(`INSERT INTO clickup_personas (clickup_id, nombre, email) VALUES (${cu}, 'Vieja ${RUN}', 'vieja.${RUN}@formas.ar')`);
  const vieja = await crear('Vieja', { profile: 'produccion' });
  assert.deepEqual((await persona(vieja)).map((x) => x.clickup_id), [cu]);
});
