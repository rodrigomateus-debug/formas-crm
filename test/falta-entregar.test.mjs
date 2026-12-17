// «Pedidos en curso hoy» del Inicio de Producción (inicioprod.ts): en la fila «Entregado parcial» el monto es solo lo que
// falta entregar de cada pedido (pedido de Rodrigo del 17/12/2026), no el total del pedido. Tres casos: un producto con su
// artículo ya entregado, un pedido repartido en dos lugares con uno hecho y un pedido sin renglones (queda el total).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const parcial = async () => {
  const r = await call('GET', '/dashboard/pedidos?unidades=corporate');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const e = r.data.etapas.find((x) => x.etapa === 'entregado_parcial');
  return { n: e?.n ?? 0, monto: e?.monto ?? 0, corp: e?.unidades.corporate?.monto ?? 0 };
};

test('Entregado parcial muestra solo el monto de lo que falta entregar', async () => {
  const antes = await parcial();
  const pedido = async (nombre, total) => {
    const p = (await call('POST', '/records/order', { props: { hs_order_name: `${nombre} ${RUN}`, unidad_de_negocio: 'CORPORATE', hs_total_price: total } })).data;
    assert.ok(p?.id, JSON.stringify(p));
    sql(`UPDATE records SET props = json_set(props, '$.hs_pipeline_stage', 'entregado_parcial') WHERE id = ${p.id}`);
    return p.id;
  };
  // A: dos productos de $500 cada uno; el primero ya se entregó (su artículo está «entregados»). Falta la mitad: 1210 → 605.
  const a = await pedido('Parcial por artículo', 1210);
  sql(`INSERT INTO produccion (task_id, pdv_task, es_pdv, record_id, nombre, estado) VALUES ('fe-art-${RUN}', 'fe-pdv-${RUN}', 0, ${a}, 'Gorra', 'entregados')`);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity, unit_price, clickup_task) VALUES
    (${a}, 0, 'FEG${RUN}', 'Gorra', 10, 50, 'fe-art-${RUN}'), (${a}, 1, 'FET${RUN}', 'Taza', 5, 100, NULL)`);
  // B: un producto de 10 unidades repartido en dos lugares (4 y 6); el de 4 ya se entregó. Falta el 60 %: 2000 → 1200.
  const b = await pedido('Parcial por lugar', 2000);
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity, unit_price) VALUES (${b}, 0, 'FEB${RUN}', 'Botella', 10, 100)`);
  sql(`INSERT INTO entrega_direcciones (record_id, position, direccion, hecho_at) VALUES (${b}, 0, 'Lugar uno ${RUN}', '2026-12-17T12:00:00Z'), (${b}, 1, 'Lugar dos ${RUN}', NULL)`);
  sql(`INSERT INTO entrega_cantidades (direccion_id, clave, cantidad)
    SELECT id, 'FEB${RUN.toUpperCase()}', CASE position WHEN 0 THEN 4 ELSE 6 END FROM entrega_direcciones WHERE record_id = ${b}`);
  // C: sin productos cargados no hay cómo saber qué falta: queda el total del pedido.
  await pedido('Parcial sin productos', 300);

  const despues = await parcial();
  assert.equal(despues.n - antes.n, 3);
  assert.equal(Math.round((despues.monto - antes.monto) * 100) / 100, 605 + 1200 + 300);
  assert.equal(Math.round((despues.corp - antes.corp) * 100) / 100, 605 + 1200 + 300, 'la columna de la unidad también');
});
