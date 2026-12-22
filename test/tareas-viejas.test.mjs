// Tareas viejas de HubSpot: ver cuántas hay, archivarlas por tandas (salen de las listas) y deshacer el lote. Solo administradores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
let asUser = null;
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(asUser ? { 'x-dev-user': asUser } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', q], { stdio: 'pipe' });

test('tareas viejas de HubSpot: contar, archivar por tandas y deshacer', async () => {
  const c = (await api('POST', '/records/company', { props: { name: `Viejas ${RUN}` } })).data;
  const ids = [];
  for (let i = 0; i < 3; i++) {
    ids.push((await api('POST', '/activities', { type: 'task', subject: `Enviar correo ${RUN}`, due_at: new Date(Date.now() + 86_400_000).toISOString(), links: [c.id] })).data.id);
  }
  const nueva = (await api('POST', '/activities', { type: 'task', subject: `Enviar correo ${RUN} nueva`, due_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), links: [c.id] })).data.id;
  const propia = (await api('POST', '/activities', { type: 'task', subject: `Enviar correo ${RUN} del Hub`, due_at: '2026-01-01T12:00:00Z', links: [c.id] })).data.id;
  // Tres de HubSpot vencidas hace meses y una de HubSpot vencida hace dos días; una del Hub vieja.
  sql(`UPDATE activities SET source = 'hubspot', due_at = '2026-01-0' || (id % 9 + 1) || 'T12:00:00Z' WHERE id IN (${ids.join(',')})`);
  sql(`UPDATE activities SET source = 'hubspot' WHERE id = ${nueva}`);

  asUser = null;
  const ver = (await api('POST', '/tareas-viejas', { texto: RUN })).data;
  assert.equal(ver.total, 3, JSON.stringify(ver));
  assert.equal(ver.por_titulo[0].n, 3);
  assert.equal((await api('POST', '/tareas-viejas', { texto: RUN, dias: 3 })).status, 400, 'menos de 7 días no');

  const a1 = (await api('POST', '/tareas-viejas', { texto: RUN, archivar: true, limite: 2 })).data;
  assert.deepEqual([a1.archivadas, a1.quedan], [2, 1]);
  const a2 = (await api('POST', '/tareas-viejas', { texto: RUN, archivar: true })).data;
  assert.deepEqual([a2.archivadas, a2.quedan], [1, 0]);
  const abiertas = (await api('GET', `/tasks?record=${c.id}&owner=all&status=open`)).data.results.map((t) => t.id).sort();
  assert.deepEqual(abiertas, [nueva, propia].sort(), 'quedan la reciente y la del Hub');

  const d = (await api('POST', '/tareas-viejas/deshacer', { lote: a1.lote })).data;
  assert.equal(d.restauradas, 2);
  assert.equal((await api('GET', `/tasks?record=${c.id}&owner=all&status=open`)).data.total, 4);
  assert.equal((await api('POST', '/tareas-viejas/deshacer', { lote: 'cualquiera' })).status, 400);

  const comercial = `viejas.${RUN}@formas.ar`;
  await api('POST', '/users', { email: comercial, name: `Viejas ${RUN}`, role: 'member', profile: 'comercial' });
  asUser = comercial;
  assert.equal((await api('POST', '/tareas-viejas', { texto: RUN })).status, 403, 'un comercial no');
  asUser = null;
});
