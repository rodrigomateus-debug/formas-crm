// Lo que está en beta (src/worker/betaLista.ts, beta.ts, betaMcp.ts, web/src/beta.tsx; docs/BETA.md; pedido de Rodrigo del 23/12/2026):
// una sola lista dice qué lleva la etiqueta y qué falta para sacarla, el aviso sale una vez y sacarla es de los superadmins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { enLaBase } from './enLaBase.mjs';
import { createServer } from 'vite';
import { BETA, medirCriterio } from '../src/worker/betaLista.ts';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);

const RUN = Date.now().toString(36);
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const sql = (command) => JSON.parse(enLaBase(command))[0].results;
const usuario = (n, extra = {}) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });

test('la lista: cada función tiene etiqueta en alguna pantalla, fecha y algo que cumplir', () => {
  const fuentes = ['web/src', 'web/rotulador/src'].flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(`${d}/${f}`, 'utf8'))).join('\n');
  assert.equal(new Set(BETA.map((f) => f.clave)).size, BETA.length, 'claves repetidas');
  for (const f of BETA) {
    assert.match(f.desde, /^\d{4}-\d{2}-\d{2}$/, f.clave);
    assert.ok(f.criterios.length >= 2, `${f.clave}: sin criterios nunca se sabe cuándo sacarla`);
    assert.ok(fuentes.includes(`<Beta de="${f.clave}"`), `${f.clave}: ninguna pantalla muestra su etiqueta`);
  }
});

test('un criterio: llega a la meta, no pasa el máximo, y sin datos no se da por cumplido', () => {
  const m = { texto: 'x', sql: '', meta: 6 };
  assert.deepEqual(medirCriterio(m, 5), { texto: 'x', ok: false, valor: '5 de 6' });
  assert.equal(medirCriterio(m, 6).ok, true);
  assert.deepEqual(medirCriterio({ ...m, meta: 3, maximo: true, pct: true }, 3.5), { texto: 'x', ok: false, valor: '3,5 % (máximo 3 %)' });
  assert.equal(medirCriterio({ ...m, meta: 0, maximo: true }, 0).ok, true);
  assert.equal(medirCriterio({ ...m, meta: 3, maximo: true }, null).ok, false, 'sin datos');
  assert.equal(medirCriterio({ texto: 'x', hecho: false }).ok, false);
});

test('cada madrugada: mide sobre datos de verdad y avisa una sola vez, sin sacar nada', async (t) => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom', logLevel: 'silent' });
  const sq = new DatabaseSync(':memory:');
  t.after(async () => { sq.close(); await vite.close(); });
  for (const f of readdirSync('migrations').filter((x) => x.endsWith('.sql')).sort()) sq.exec(readFileSync(`migrations/${f}`, 'utf8'));
  // Los parámetros numerados (?1) de D1, en node:sqlite van por nombre.
  const correr = (q, a) => { const st = sq.prepare(q); return { results: /\?1/.test(q) ? st.all(Object.fromEntries(a.map((v, i) => [`?${i + 1}`, v]))) : st.all(...a) }; };
  const prepare = (q, a = []) => ({ bind: (...b) => prepare(q, b), first: async () => correr(q, a).results[0] ?? null, run: async () => correr(q, a), all: async () => correr(q, a), ya: () => correr(q, a) });
  const env = { ADMIN_EMAIL: 'jefe@example.test', DB: { prepare, batch: async (l) => l.map((x) => x.ya()) } };
  const { BETA: lista } = await vite.ssrLoadModule('/src/worker/betaLista.ts');
  const { funcionesBeta, revisarBeta, enBeta } = await vite.ssrLoadModule('/src/worker/beta.ts');

  // Las consultas de la lista de hoy andan sobre la base real y, sin uso, ninguna está para salir.
  const vacias = await funcionesBeta(env.DB);
  assert.equal(vacias.length, lista.length);
  assert.ok(vacias.every((f) => !f.lista));

  // Las charlas: cuentan las comerciales, no las pruebas de un administrador.
  const u = (id, role, extra = '0') => sq.exec(`INSERT INTO users (id, email, name, role, active, superadmin) VALUES (${id}, 'u${id}@example.test', 'U${id}', '${role}', 1, ${extra})`);
  u(901, 'member'); u(902, 'member'); u(903, 'member'); u(904, 'admin'); u(905, 'admin', '1');
  for (const id of [901, 902, 903, 904]) sq.exec(`INSERT INTO charlas (user_id, semana, estado) VALUES (${id}, '2026-12-21', 'para_revisar')`);
  const charla = (await funcionesBeta(env.DB)).find((f) => f.clave === 'charla');
  if (charla) {
    assert.equal(charla.criterios.find((c) => c.texto.startsWith('Comerciales')).valor, '3 de 6');
    assert.equal(charla.criterios.find((c) => c.texto.startsWith('Semanas')).valor, '1 de 3');
  }

  // Con una función inventada que cumple todo: avisa solo al superadmin, una vez, y la etiqueta sigue.
  lista.splice(0, lista.length, { clave: 'x', nombre: 'Función X', ruta: '/x', desde: '2026-12-01', criterios: [{ texto: 'a', hecho: true }, { texto: 'b', sql: 'SELECT 5 AS n', meta: 5 }] });
  assert.equal(await revisarBeta(env), 1);
  assert.equal(await revisarBeta(env), 0, 'no repite');
  assert.deepEqual(sq.prepare("SELECT user_id, detalle FROM avisos WHERE kind = 'beta'").all().map((x) => [x.user_id, x.detalle]), [[905, 'Función X']]);
  const valor = () => sq.prepare("SELECT value FROM settings WHERE key = 'beta'").get().value;
  assert.deepEqual(enBeta(valor()), ['x']);
  // Deja de cumplir y vuelve a cumplir: avisa de nuevo.
  lista[0].criterios[0].hecho = false;
  await revisarBeta(env);
  lista[0].criterios[0].hecho = true;
  assert.equal(await revisarBeta(env), 1);
});

test('quién ve qué, sacarla y volver a ponerla', async () => {
  const f = BETA[0];
  if (!f) return;
  const antes = sql("SELECT value FROM settings WHERE key = 'beta'")[0]?.value;
  sql("DELETE FROM settings WHERE key = 'beta'");
  const vera = await usuario('vera-beta');
  const admin = await usuario('admin-beta', { role: 'admin', profile: undefined });   // administrador, no superadmin
  try {
    // Una comercial sabe qué está en beta, sin los criterios.
    const deVera = await ok('GET', '/beta', undefined, como(vera));
    assert.ok(deVera.funciones.some((x) => x.clave === f.clave));
    assert.equal(deVera.funciones[0].criterios, undefined);
    assert.ok((await ok('GET', '/meta', undefined, como(vera))).beta.includes(f.clave));
    // Un administrador ve cómo viene, pero no la saca.
    const deAdmin = await ok('GET', '/beta', undefined, como(admin));
    assert.equal(deAdmin.puede_sacar, false);
    assert.equal(deAdmin.funciones[0].criterios.length, f.criterios.length);
    for (const u of [vera, admin]) assert.equal((await call('PUT', `/beta/${f.clave}`, { en_beta: false, igual: true }, como(u))).status, 403);
    // El superadmin: si le falta algo, tiene que confirmarlo.
    assert.equal((await ok('GET', '/beta')).puede_sacar, true);
    const falta = await call('PUT', `/beta/${f.clave}`, { en_beta: false });
    assert.equal(falta.status, 409, 'recién publicada le faltan los días de prueba');
    assert.match(falta.data.error, /todavía le falta/);
    assert.equal((await call('PUT', '/beta/no-existe', { en_beta: false })).status, 404);
    assert.equal((await call('PUT', `/beta/${f.clave}`, {})).status, 400);
    await ok('PUT', `/beta/${f.clave}`, { en_beta: false, igual: true });
    assert.ok(!(await ok('GET', '/meta', undefined, como(vera))).beta.includes(f.clave), 'la etiqueta desaparece para todos');
    assert.ok(!(await ok('GET', '/salud/resumen')).beta.some((x) => x.clave === f.clave), 'la guardia ya no la mira');
    // Si vuelve a entrar en beta con otra fecha en la lista, lo guardado de antes no vale.
    sql(`UPDATE settings SET value = replace(value, '${f.desde}', '2020-01-01') WHERE key = 'beta'`);
    assert.ok((await ok('GET', '/meta', undefined, como(vera))).beta.includes(f.clave));
    await ok('PUT', `/beta/${f.clave}`, { en_beta: false, igual: true });
    await ok('PUT', `/beta/${f.clave}`, { en_beta: true });
    assert.ok((await ok('GET', '/meta', undefined, como(vera))).beta.includes(f.clave));
  } finally {
    sql(antes ? `INSERT OR REPLACE INTO settings (key, value) VALUES ('beta', '${antes.replaceAll("'", "''")}')` : "DELETE FROM settings WHERE key = 'beta'");
  }
});

test('desde Claude: cada uno ve lo suyo y sacarla respeta los mismos permisos', async () => {
  const f = BETA[0];
  if (!f) return;
  const vera = await usuario('vera-beta-mcp');
  const mcp = async (u) => {
    const { token } = await ok('POST', '/tokens', { name: 'MCP', source: 'mcp', ...(u ? { user_id: u.id } : {}) });
    return async (method, params) => (await (await fetch(`${CRM}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  };
  const deVera = await mcp(vera), deRo = await mcp();
  const nombres = (await deVera('tools/list', {})).tools.map((t) => t.name);
  assert.ok(nombres.includes('funciones_beta') && !nombres.includes('beta_cambiar'));
  assert.match(JSON.stringify(await deVera('tools/call', { name: 'funciones_beta', arguments: {} })), new RegExp(f.nombre));
  assert.match((await deRo('tools/call', { name: 'funciones_beta', arguments: {} })).content[0].text, /criterios/);
  const no = await deRo('tools/call', { name: 'beta_cambiar', arguments: { clave: f.clave, en_beta: false } });
  assert.ok(no.isError, 'sin confirmar, dice qué falta y no la saca');
  assert.match(no.content[0].text, /todavía le falta/);
});

test('pantalla: la etiqueta en el menú, el título y Salud del Hub', navegador ? {} : { skip: motivo }, async () => {
  const pag = await navegador.newPage({ viewport: { width: 1280, height: 900 } });
  // EOS lo ve solo quien participa de un equipo, también entre los superadmins (docs/EOS.md).
  const yo = (await ok('GET', '/meta')).me.id, { id: equipo } = await ok('POST', '/eos/equipos', { nombre: `Beta ${RUN}`, lider_id: yo, miembros: [yo], dia: 1, hora: '09:00' });
  try {
    for (const f of BETA.filter((x) => x.ruta)) {   // las que no tienen pantalla propia la llevan en su ventana (pantalla-boceteador)
      await pag.goto(`${CRM}${f.ruta}`);
      await pag.locator(`.sidebar a[href="${f.ruta}"] .beta`).waitFor();
      assert.equal(await pag.locator('.page-head h1 .beta').innerText(), 'Beta', f.clave);
    }
    await pag.goto(`${CRM}/settings?tab=salud`);
    await pag.locator('.beta-fn').first().waitFor();
    assert.equal(await pag.locator('.beta-fn').count(), BETA.length);
  } finally { await ok('PATCH', `/eos/equipos/${equipo}`, { activo: false }); await navegador.close(); }
});
