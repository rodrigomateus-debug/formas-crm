// Salud del Hub, parte 5: solidez de la base (scripts/base.mjs → /api/salud/base; saludBase.ts; saludMcp.ts salud_base).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const usuario = async (nombre, extra) => (await call('POST', '/users', { email: `${nombre}.${RUN}@formas.ar`, name: `${nombre} ${RUN}`, role: 'member', ...extra })).data;
const como = (u) => ({ 'x-dev-user': u.email });
const tokenDe = async (u) => (await call('POST', '/tokens', { name: `MCP ${u.name}`, source: 'mcp', user_id: u.id })).data.token;
const mcp = async (token, name, args = {}) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === 'list' ? 'tools/list' : 'tools/call', params: name === 'list' ? {} : { name, arguments: args } }) })).json()).result;

test('solidez de la base: el informe del día, el plan de las consultas y el semáforo; solo administradores', async () => {
  const vera = await usuario('vera-base', { profile: 'comercial' });
  const informe = {
    tiemposApi: [{ grupo: 'lecturas', ruta: 'GET /api/meta', n: '100', ok: 99, ms: 30000, rapidas: 93, ocupada: 1, aciertos: 85, cargas: 99 }],
    base: { bytes: 9 * 1024 ** 3, tablas: 150 },   // 90 % del límite: rojo
    dias: [{ dia: '2026-12-16', lecturas: 1000, escrituras: 100, filasLeidas: 5_000_000, filasEscritas: 2000 }],
    picos: [{ minuto: '2026-12-17T19:45', consultas: 900, ms: 50_000, filasLeidas: 100, filasEscritas: 8000, principal: 'UPDATE api_tokens SET last_used_at = ? WHERE id = ?', principalVeces: 470, principalMs: 9000 }],
    minutosOcupados: 6, minutosMedidos: 1440,
    consultas: [
      // Sin WHERE por una columna con índice: recorre la tabla entera (si tiene más de 5.000 filas; en la base de prueba puede no tenerlas).
      { consulta: 'SELECT id FROM records WHERE json_extract(props, ?) = ?', veces: 4000, ms: 300_000, msProm: 75, filasLeidas: 40_000_000, filasEscritas: 0, filasDevueltas: 4000 },
      // Una que no es de datos: no se le saca el plan.
      { consulta: 'PRAGMA table_info(records)', veces: 1, ms: 1, msProm: 1, filasLeidas: 1, filasEscritas: 0, filasDevueltas: 1 },
      // Con dos sentencias: tampoco.
      { consulta: 'SELECT 1; DELETE FROM records', veces: 1, ms: 1, msProm: 1, filasLeidas: 1, filasEscritas: 0, filasDevueltas: 1 },
    ],
    problemas: [], corrida: 'https://github.com/x/y/actions/runs/1',
    sobrecargas: { medido: true, total24: 300, motivos: [{ motivo: 'Cola saturada', n: 300 }], porDia: [{ dia: '2026-12-17', origen: 'conector', n: 300 }], minutos: [{ minuto: '2026-12-17T19:45', n: 200, principal: 'SELECT id FROM records WHERE id = ?', principalVeces: 100, principalMs: 4500 }],
      donde: [{ origen: 'conector', donde: 'cronograma_accion', usuario: vera.id, n: 300 }] },
  };
  assert.equal((await call('POST', '/salud/base', informe, como(vera))).status, 403);
  const r = await call('POST', '/salud/base', informe);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.semaforo, 'rojo');
  const claves = r.data.alertas.map((a) => a.clave);
  assert.ok(claves.includes('tamano'), claves.join(','));
  assert.ok(claves.includes('minutos_ocupados'));
  assert.ok(claves.includes('escrituras_masivas'));
  assert.ok(r.data.alertas.find((a) => a.clave === 'base_ocupada')?.detalle.includes(vera.name), 'dice a quién le tocó, con su nombre');
  assert.ok(claves.some((c) => c.startsWith('consulta:SELECT id FROM records')), 'la consulta pesada sale con su aviso');

  const g = (await call('GET', '/salud/base')).data;
  assert.deepEqual(g.informe.sobrecargas.motivos, informe.sobrecargas.motivos);
  assert.deepEqual(g.informe.sobrecargas.minutos, informe.sobrecargas.minutos);
  assert.equal(g.informe.base.bytes, 9 * 1024 ** 3);
  assert.equal(g.informe.tiemposApi.grupos[0].n, 100);
  assert.equal(g.informe.tiemposApi.rutas[0].aciertos, 85);
  assert.ok(g.informe.filas.records >= 0, 'filas por tabla, medidas adentro');
  const [pesada, pragma, dos] = g.informe.consultas;
  assert.ok(Array.isArray(pesada.plan) && pesada.plan.length, 'plan de la consulta (EXPLAIN QUERY PLAN)');
  assert.equal(pragma.plan, undefined);
  assert.equal(dos.plan, undefined);
  assert.ok(g.historia.some((h) => h.bytes === 9 * 1024 ** 3));
  assert.ok(Array.isArray(g.corridas));
  assert.equal((await call('GET', '/salud/base', undefined, como(vera))).status, 403);

  // Desde Claude, solo administradores.
  const admin = await usuario('admin-base', { role: 'admin' });
  const res = await mcp(await tokenDe(admin), 'salud_base');
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.equal(res.structuredContent.semaforo, 'rojo');
  assert.deepEqual(res.structuredContent.informe.tiemposApi, g.informe.tiemposApi);
  const tools = (await mcp(await tokenDe(vera), 'list')).tools.map((t) => t.name);
  assert.ok(!tools.includes('salud_base'));

  // El resumen único: riesgo, frentes y alertas de todas las partes; el riesgo del día queda en la historia.
  const resumen = (await call('GET', '/salud/resumen')).data;
  assert.ok(resumen.riesgo > 0 && resumen.riesgo <= 100, String(resumen.riesgo));
  assert.equal(resumen.frentes.length, 7);
  assert.equal(resumen.frentes.find((f) => f.clave === 'base').estado, 'rojo');
  assert.ok(resumen.motivos.length >= 1);
  assert.ok(resumen.historia.some((h) => h.riesgo === r.data.riesgo));
  assert.equal((await call('GET', '/salud/resumen', undefined, como(vera))).status, 403);
  const rr = await mcp(await tokenDe(admin), 'salud_resumen');
  assert.equal(rr.isError, undefined, rr.content?.[0]?.text);
  assert.equal(typeof rr.structuredContent.riesgo, 'number');
  assert.ok(!tools.includes('salud_resumen'));

  // Vuelve a dejar un informe tranquilo, para no dejar la base de prueba en rojo.
  assert.equal((await call('POST', '/salud/base', { base: { bytes: 100 * 1024 ** 2, tablas: 150 }, dias: [], picos: [], minutosOcupados: 0, consultas: [], problemas: [] })).status, 200);
});
