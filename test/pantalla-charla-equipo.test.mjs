// Charla semanal, «Las de todas» (src/worker/charlasEquipo.ts, docs/CHARLAS.md, rediseño del 21/12/2026): una semana por vez, quién
// no la hizo aunque no haya entrado nunca, cuántas hizo de las últimas tres y el recordatorio (uno por día). Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString())[0].results;
const lunes = (n) => { const h = new Date(Date.now() - 3 * 3600_000); return new Date(h - (((h.getUTCDay() + 6) % 7) + 7 * n) * 86_400_000).toISOString().slice(0, 10); };
const st = {};
const avisos = (u) => sql(`SELECT detalle FROM avisos WHERE user_id = ${Number(u.id)} AND kind = 'charla'`).map((x) => x.detalle);

test('equipo: quién la hizo, quién no, y un recordatorio por día', async () => {
  st.antes = await ok('GET', '/charlas/config');
  const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
  [st.ana, st.bea, st.caro, st.dani] = await Promise.all(['Ana', 'Bea', 'Caro', 'Dani'].map((n) => usuario(n)));
  const { ana, bea, caro, dani } = st;
  await ok('PUT', '/charlas/config', { agent_id: `agent_${RUN}`, participantes: [ana.id, bea.id, caro.id] });
  // Ana la hizo esta semana y la pasada; Bea entró y no la hizo; Caro nunca entró; Dani no participa y solo miró.
  sql(`INSERT INTO charlas (user_id, semana, agenda, estado, duracion_seg) VALUES (${ana.id}, '${lunes(0)}', '[]', 'para_revisar', 300), (${ana.id}, '${lunes(1)}', '[]', 'revisada', 360),
      (${bea.id}, '${lunes(0)}', '[]', 'pendiente', NULL), (${bea.id}, '${lunes(1)}', '[]', 'pendiente', NULL), (${dani.id}, '${lunes(0)}', '[]', 'pendiente', NULL), (${ana.id}, '${lunes(3)}', '[]', 'revisada', 200);
    INSERT INTO charla_propuestas (charla_id, orden, tipo, datos) SELECT id, 0, 'nota', '{"texto":"x"}' FROM charlas WHERE user_id = ${ana.id} AND semana = '${lunes(0)}';`);

  const e = await ok('GET', '/charlas/equipo');
  const de = (x, u) => x.filas.find((f) => f.user_id === u.id);
  assert.equal(e.semana, lunes(0));
  assert.equal(e.de, 3);
  assert.ok(e.semanas.includes(lunes(1)));
  assert.deepEqual([de(e, ana).falta, de(e, ana).hechas, de(e, ana).pendientes], [false, 2, 1], 'la de hace tres semanas queda afuera');
  assert.deepEqual([de(e, bea).falta, de(e, bea).hechas], [true, 0]);
  assert.deepEqual([de(e, caro).falta, de(e, caro).id], [true, null], 'la que nunca entró también figura');
  assert.equal(de(e, dani), undefined, 'quien no participa y no la hizo no figura');
  assert.equal(de(await ok('GET', `/charlas/equipo?semana=${lunes(1)}`), ana).estado, 'revisada');
  assert.equal((await call('GET', '/charlas/equipo?semana=2026-12-22')).status, 400, 'no es lunes');

  // Solo administradores.
  const h = { 'x-dev-user': ana.email };
  assert.equal((await call('GET', '/charlas/equipo', undefined, h)).status, 403);
  assert.equal((await call('POST', '/charlas/recordar', {}, h)).status, 403);
  assert.equal((await call('POST', '/charlas/recordar', { user_ids: [] })).status, 400, 'una lista vacía no es «a todas»');

  // A una sola; dos pedidos a la vez no mandan dos.
  const dos = await Promise.all([1, 2].map(() => ok('POST', '/charlas/recordar', { user_ids: [bea.id, ana.id] })));
  assert.deepEqual(dos.flatMap((r) => r.avisadas), [bea.name], 'a quien ya la hizo no se le recuerda');
  assert.equal(avisos(bea).length, 1);
  assert.match(avisos(bea)[0], /Te falta la charla de esta semana/);
  assert.equal(avisos(caro).length, 0);

  // Por el conector.
  const yo = await ok('GET', '/me');
  const token = (await ok('POST', '/tokens', { name: `MCP ${RUN}`, source: 'mcp', user_id: yo.id })).token;
  const mcp = async (name, args) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const m = await mcp('charlas_equipo', {});
  assert.ok(m.structuredContent.filas.find((f) => f.user_id === bea.id).recordada_at, JSON.stringify(m).slice(0, 300));
  assert.deepEqual((await mcp('charla_recordar', { user_ids: [bea.id] })).structuredContent, { avisadas: [], ya_avisadas: [bea.name] });
});

test('pantalla «Las de todas»: semana, filtros y recordatorio', opciones, async () => {
  const { ana, bea, caro } = st;
  const ctx = await navegador.newContext({ viewport: { width: 1313, height: 760 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/charla`);
    await p.getByRole('button', { name: 'Las de todas' }).click();
    const fila = (u) => p.locator('.charla-tabla tbody tr', { hasText: u.name });
    await fila(caro).waitFor();
    assert.match(await fila(bea).innerText(), /Para hacer[\s\S]*Recordada el/);
    assert.match(await fila(ana).innerText(), /2 de 3/);
    await p.getByRole('button', { name: 'Con cambios para revisar' }).click();
    assert.equal(await fila(caro).count(), 0);
    assert.equal(await fila(ana).count(), 1);
    await p.getByRole('button', { name: 'Sin hacer' }).click();
    assert.equal(await fila(ana).count(), 0);
    assert.equal(await fila(caro).count(), 1);

    // Caro es la única sin recordar: se confirma y desaparece el botón.
    let texto = '';
    p.once('dialog', (d) => { texto = d.message(); void d.dismiss(); });
    await p.getByRole('button', { name: 'Recordarle a la que falta' }).click();
    assert.match(texto, new RegExp(caro.name));
    assert.equal(avisos(caro).length, 0, 'cancelar no manda nada');
    p.once('dialog', (d) => d.accept());
    await p.getByRole('button', { name: 'Recordarle a la que falta' }).click();
    await fila(caro).getByText('Recordada el').waitFor();
    assert.equal(await p.locator('.charla-recordar').count(), 0);
    assert.equal(avisos(caro).length, 1);

    // La semana pasada: quien no la hizo figura así y no se recuerda. Al volver de una charla sigue la misma semana.
    await p.getByRole('button', { name: 'Sin hacer' }).click();
    await p.getByLabel('Semana', { exact: true }).click();
    await p.getByRole('option', { name: /^Semana del/ }).first().click();
    await fila(bea).getByText('No la hizo').waitFor();
    assert.equal(await p.locator('.charla-recordar').count(), 0);
    await fila(ana).click();
    await p.getByRole('button', { name: 'Volver' }).click();
    await fila(bea).getByText('No la hizo').waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'en angosto no se desborda la página');
  } finally { await ctx.close(); }
});

test.after(async () => {
  if (st.antes) await ok('PUT', '/charlas/config', { activa: st.antes.activa, agent_id: st.antes.agent_id, participantes: st.antes.participantes });
  await navegador?.close();
});
