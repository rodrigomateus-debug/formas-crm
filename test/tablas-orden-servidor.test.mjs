// Regla de tablas (docs/TABLAS.md, 17/12/2026): las listas que se traen de a páginas ordenan en el servidor, con el
// mismo orden en la pantalla y en el conector. Tareas (orden y dir en /tasks y en list_tasks), Consultas (/consultas) y la
// supresión de Email marketing (/marketing/supresion y marketing_supresion).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

test('tareas: se ordenan por columna en el servidor, con lo vacío al final', async (t) => {
  const ids = [];
  t.after(async () => { for (const id of ids) await call('DELETE', `/activities/${id}`); });
  const q = `orden-${RUN}`;
  const dia = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
  const nuevas = [
    { subject: `${q} Beta`, priority: 'low', due_at: dia(3) },
    { subject: `${q} álamo`, priority: 'high', due_at: dia(1) },
    { subject: `${q} Zeta`, priority: 'none', due_at: dia(2) },
  ];
  for (const n of nuevas) {
    const r = await call('POST', '/activities', { type: 'task', status: 'NOT_STARTED', ...n });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    ids.push(r.data.id);
  }
  const lista = async (orden, dir) => (await call('GET', `/tasks?owner=all&status=open&q=${q}&orden=${orden}&dir=${dir}`)).data.results.map((r) => r.subject.slice(q.length + 1));
  // Sin orden: por vencimiento, como siempre.
  assert.deepEqual((await call('GET', `/tasks?owner=all&status=open&q=${q}`)).data.results.map((r) => r.subject.slice(q.length + 1)), ['álamo', 'Zeta', 'Beta']);
  // Por título, sin importar mayúsculas (en el servidor las tildes al principio no se igualan: SQLite no las conoce).
  const az = await lista('tarea', 'asc');
  assert.ok(az.indexOf('Beta') < az.indexOf('Zeta'), `Beta antes que Zeta: ${az}`);
  assert.deepEqual(await lista('tarea', 'desc'), [...az].reverse(), 'el segundo sentido da vuelta');
  assert.deepEqual(await lista('vence', 'desc'), ['Beta', 'Zeta', 'álamo']);
  // Prioridad: alta, baja y, al final, la que no tiene (en los dos sentidos).
  assert.deepEqual(await lista('prioridad', 'desc'), ['álamo', 'Beta', 'Zeta']);
  assert.deepEqual(await lista('prioridad', 'asc'), ['Beta', 'álamo', 'Zeta']);
  // Una columna que no existe no rompe: vuelve al orden de siempre.
  assert.equal((await call('GET', `/tasks?owner=all&q=${q}&orden=cualquiera`)).status, 200);
});

test('consultas: aceptan orden por columna y no rompen con una columna que no existe', async () => {
  for (const [orden, dir] of [['cantidad', 'desc'], ['cliente', 'asc'], ['dia', 'asc'], ['nada', 'asc']]) {
    const r = await call('GET', `/consultas?orden=${orden}&dir=${dir}&limit=5`);
    assert.equal(r.status, 200, `${orden}: ${JSON.stringify(r.data)}`);
    assert.ok(Array.isArray(r.data.consultas));
  }
});

test('supresión de Email marketing: se ordena por columna en el servidor', async () => {
  // Mails de prueba inventados (dominio de ejemplo), uno por motivo y con fechas distintas.
  const dom = `sup-${RUN}.example.com`;
  const filas = [
    { email: `beta@${dom}`, motivo: 'queja', fecha: '2025-03-01' },
    { email: `alfa@${dom}`, motivo: 'baja', fecha: '2025-01-01', detalle: 'pidió la baja' },
    { email: `zeta@${dom}`, motivo: 'hard bounce', fecha: '2025-02-01' },
  ];
  const imp = await call('POST', '/marketing/supresion/importar', { filas, fuente: 'importacion' });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  const lista = async (orden, dir) => {
    const r = await call('GET', `/marketing/supresion?q=${dom}${orden ? `&orden=${orden}&dir=${dir}` : ''}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.filas.map((f) => f.email.split('@')[0]);
  };
  // Sin orden: lo más nuevo primero, como siempre.
  assert.deepEqual(await lista(), ['beta', 'zeta', 'alfa']);
  assert.deepEqual(await lista('email', 'asc'), ['alfa', 'beta', 'zeta']);
  assert.deepEqual(await lista('email', 'desc'), ['zeta', 'beta', 'alfa']);
  assert.deepEqual(await lista('cuando', 'asc'), ['alfa', 'zeta', 'beta']);
  // Motivo en el orden de la pantalla: baja, rebote duro, queja.
  assert.deepEqual(await lista('motivo', 'asc'), ['alfa', 'zeta', 'beta']);
  // El detalle vacío va al final en los dos sentidos.
  assert.equal((await lista('detalle', 'asc'))[0], 'alfa');
  assert.equal((await lista('detalle', 'desc'))[0], 'alfa');
  // Una columna que no existe no rompe: vuelve al orden de siempre.
  assert.deepEqual(await lista('cualquiera', 'asc'), ['beta', 'zeta', 'alfa']);
});
