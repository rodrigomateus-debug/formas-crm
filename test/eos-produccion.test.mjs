// «EOS - KPIs» del Inicio de Producción (pedido de Rodrigo del 17/12/2026; src/worker/eosProduccion.ts): asignados a la
// persona, en producción por unidad, nuevos, con menos de 10 días hábiles y entregados. Días hábiles se prueban solos; lo
// demás con el CRM corriendo (npm run dev).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { diasHabiles } from '../src/worker/eosCalc.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const usuario = async (nombre, extra) => {
  const r = await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const dia = (dias) => new Date(Date.now() - 3 * 3_600_000 + dias * 86_400_000).toISOString().slice(0, 10);

test('días hábiles: sin fines de semana ni feriados', () => {
  assert.equal(diasHabiles('2026-12-18', '2026-12-21', new Set()), 1, 'viernes → lunes: 1');
  assert.equal(diasHabiles('2026-12-14', '2026-12-28', new Set(['2026-12-25'])), 9, 'dos semanas con Navidad');
  assert.equal(diasHabiles('2026-12-14', '2026-12-14', new Set()), 0);
});

test('KPIs EOS de Producción: asignados, por unidad, nuevos, cortos y entregados', async () => {
  const ceci = await usuario('ceci-eos', { profile: 'produccion', perfiles: ['produccion'] });
  const sole = await usuario('sole-eos', { profile: 'produccion', perfiles: ['produccion'] });
  const cuCeci = 700000000 + Math.floor(Math.random() * 1e6), cuSole = cuCeci + 1;
  sql(`INSERT INTO clickup_personas (clickup_id, nombre, user_id) VALUES (${cuCeci}, 'Ceci ${RUN}', ${ceci.id}), (${cuSole}, 'Sole ${RUN}', ${sole.id})`);
  const C = { 'x-dev-user': ceci.email };
  const antes = (await call('GET', '/dashboard/eos-produccion', undefined, C)).data;

  const pedido = async (unidad, extra = {}) => (await call('POST', '/records/order', { props: { hs_order_name: `EOS prod ${RUN} ${unidad}`, unidad_de_negocio: unidad, ...extra } })).data;
  // Shop: un PDV con dos artículos en curso de Ceci (dos talles de la misma prenda cuentan una vez) y uno listo.
  const p1 = await pedido('FORMAS SHOP', { fecha_de_entrega: dia(5) });
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, asignados) VALUES
    ('e1${RUN}', ${p1.id}, 'e1${RUN}', 1, 'PDV 1', 'FORMAS SHOP', 'pedido al proveedor', '[]'),
    ('e1a${RUN}', ${p1.id}, 'e1${RUN}', 0, 'Remera S', 'FORMAS SHOP', 'en el impresor', '[${cuCeci}]'),
    ('e1b${RUN}', ${p1.id}, 'e1${RUN}', 0, 'Remera M', 'FORMAS SHOP', 'en el impresor', '[${cuCeci}]'),
    ('e1c${RUN}', ${p1.id}, 'e1${RUN}', 0, 'Taza', 'FORMAS SHOP', 'listo para entergar', '[${cuCeci}]')`);
  sql(`UPDATE produccion SET grupo_talle = 'remera' WHERE task_id IN ('e1a${RUN}', 'e1b${RUN}')`);
  // Corporate: asignado a Sole en el PDV. NoEstrés: todo listo para entregar (no está en producción).
  const p2 = await pedido('CORPORATE', { fecha_de_entrega: dia(60) });
  const p3 = await pedido('NO ESTRÉS');
  sql(`INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, asignados) VALUES
    ('e2${RUN}', ${p2.id}, 'e2${RUN}', 1, 'PDV 2', 'CORPORATE', 'pedido al proveedor', '[${cuSole}]'),
    ('e2a${RUN}', ${p2.id}, 'e2${RUN}', 0, 'Gorra', 'CORPORATE', 'pedido al proveedor', '[]'),
    ('e3${RUN}', ${p3.id}, 'e3${RUN}', 1, 'PDV 3', 'NO ESTRÉS', 'listo para entergar', '[${cuCeci}]'),
    ('e3a${RUN}', ${p3.id}, 'e3${RUN}', 0, 'Mate', 'NO ESTRÉS', 'listo para entergar', '[${cuCeci}]')`);

  const r = await call('GET', '/dashboard/eos-produccion', undefined, C);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data;
  assert.deepEqual(d.asignados, { pedidos: antes.asignados.pedidos + 1, items: antes.asignados.items + 1 }, 'un pedido y una prenda (dos talles)');
  const u = (k, x) => x.en_produccion.find((y) => y.unidad === k);
  assert.equal(u('shop', d).total, u('shop', antes).total + 1);
  assert.equal(u('shop', d).mios, u('shop', antes).mios + 1);
  assert.equal(u('corporate', d).total, u('corporate', antes).total + 1);
  assert.equal(u('corporate', d).mios, u('corporate', antes).mios, 'el de Sole no es de Ceci');
  assert.equal(u('noestres', d).total, u('noestres', antes).total, 'todo listo para entregar: no está en producción');
  assert.equal(d.nuevos.total, antes.nuevos.total + 3, 'los tres pedidos de hoy');
  assert.equal(d.menos_de_10_habiles.n, antes.menos_de_10_habiles.n + 1, 'el de Shop (5 días) sí, el de Corporate (60) no');
  assert.equal(d.personas, undefined, 'Producción no elige persona');

  // Ceci no puede ver los de Sole: le da los suyos. Un administrador sí.
  assert.deepEqual((await call('GET', `/dashboard/eos-produccion?persona=${sole.id}`, undefined, C)).data.asignados, d.asignados);
  const deSole = (await call('GET', `/dashboard/eos-produccion?persona=${sole.id}`)).data;
  assert.equal(deSole.persona.id, sole.id);
  assert.equal(u('corporate', deSole).mios >= 1, true);
  assert.ok(Array.isArray(deSole.personas) && deSole.personas.some((p) => p.id === ceci.id));

  // Entregados en la semana.
  // «Entregado el» es de solo lectura (lo pone el cierre de la entrega): directo en la base local.
  sql(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', '1237498998', '$.entregado_el', '${dia(0)}') WHERE id = ${Number(p3.id)}`);
  const e = (await call('GET', '/dashboard/eos-produccion', undefined, C)).data;
  assert.equal(e.entregados.por_unidad.noestres, d.entregados.por_unidad.noestres + 1);

  // Ventas y Marketing: no.
  const vera = await usuario('vera-eosp', { profile: 'comercial' });
  assert.equal((await call('GET', '/dashboard/eos-produccion', undefined, { 'x-dev-user': vera.email })).status, 403);
  const mkt = await usuario('mkt-eosp', { profile: 'comercial', perfiles: ['marketing'] });
  assert.equal((await call('GET', '/dashboard/eos-produccion', undefined, { 'x-dev-user': mkt.email })).status, 403);
});
