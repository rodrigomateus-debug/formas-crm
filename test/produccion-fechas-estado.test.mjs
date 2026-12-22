// `fechas_estado=1` en GET /api/produccion (produccion.ts, fechasDeEstado): desde cuándo está cada artículo en su estado y el
// «Entregado el» del pedido. Lo lee el tablero de Formas. Sin pedirlo, no viene. Con el CRM corriendo (npm run dev).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });

test('fechas_estado: el último paso al estado actual y la entrega del pedido', async () => {
  const p = (await call('POST', '/records/order', { props: { hs_order_name: `Fechas ${RUN}`, unidad_de_negocio: 'CORPORATE' } })).data;
  sql(`UPDATE records SET props = json_set(props, '$.entregado_el', '2026-12-15') WHERE id = ${p.id};
    INSERT INTO produccion (task_id, record_id, pdv_task, es_pdv, nombre, unidad, estado, asignados) VALUES
      ('f${RUN}', ${p.id}, 'f${RUN}', 1, 'PDV f', 'CORPORATE', 'parcial entregado', '[]'),
      ('fa${RUN}', ${p.id}, 'f${RUN}', 0, 'Taza', 'CORPORATE', 'boceto pendiente', '[]'),
      ('fb${RUN}', ${p.id}, 'f${RUN}', 0, 'Gorra', 'CORPORATE', 'entregados', '[]'),
      ('fc${RUN}', ${p.id}, 'f${RUN}', 0, 'Mate', 'CORPORATE', 'pdv', '[]');
    INSERT INTO produccion_cambios (record_id, task_id, es_pdv, campo, antes, despues, at) VALUES
      (${p.id}, 'fa${RUN}', 0, 'estado', 'pdv', 'boceto pendiente', '2026-12-01T12:00:00.000Z'),
      (${p.id}, 'fa${RUN}', 0, 'estado', 'boceto pendiente', 'pdv', '2026-12-02T12:00:00.000Z'),
      (${p.id}, 'fa${RUN}', 0, 'estado', 'pdv', 'boceto pendiente', '2026-12-05T12:00:00.000Z'),
      (${p.id}, 'fb${RUN}', 0, 'estado', 'en revision', 'entregados', '2026-12-14T12:00:00.000Z')`);

  const ver = async (q) => {
    const r = await call('GET', `/produccion?unidades=CORPORATE&cerrados=1${q}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const pdv = r.data.pdvs.find((x) => x.task_id === `f${RUN}`);
    return { pdv, art: (n) => pdv.articulos.find((a) => a.task_id === `f${n}${RUN}`) };
  };
  const con = await ver('&fechas_estado=1');
  assert.equal(con.pdv.entregado_el, '2026-12-15');
  assert.equal(con.art('a').estado_desde, '2026-12-05T12:00:00.000Z', 'volvió a boceto: vale la última vez');
  assert.equal(con.art('b').estado_desde, '2026-12-14T12:00:00.000Z');
  assert.equal(con.art('c').estado_desde, null, 'sin cambios anotados');
  const sin = await ver('');
  assert.ok(!('estado_desde' in sin.art('a')) && !('entregado_el' in sin.pdv), 'la pantalla no lo pide');
});
