// La búsqueda diaria de información de las empresas (docs/INFORMACION-EMPRESAS.md, src/worker/investigacionDiaria.ts). Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36), FOTOS = process.env.CAPTURAS;
let navegador = null, motivo = '';
try { navegador = await (await import('playwright')).chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
test.after(() => navegador?.close());

const llamar = async (method, path, body, headers = {}) => {
  const res = await fetch(`${CRM}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
};
const api = async (m, p, ...a) => { const r = await llamar(m, `/api${p}`, ...a); assert.ok(r.status < 300, `${m} ${p}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const usuario = (n, extra = {}) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: n[0].toUpperCase() + n.slice(1), role: 'member', profile: 'comercial', ...extra });
const como = (u) => ({ 'x-dev-user': u.email });
const dia = (menos) => new Date(Date.now() - 3 * 3600_000 - menos * 86_400_000).toISOString().slice(0, 10);
const nom = (n) => (FOTOS ? n : `${n} ${RUN}`);

const [dana, prod, mira] = await Promise.all([usuario('dana'), usuario('prodd', { profile: undefined, perfiles: ['produccion'] }), usuario('mirad', { role: 'viewer' })]);
// Los campos calculados (compras, estado) van directo a la base: por la API no se cargan a mano.
const empresa = async (name, props = {}) => {
  const e = await api('POST', '/records/company', { props: { name: nom(name), owner_id: dana.id } });
  const pares = Object.entries(props).map(([k, v]) => `, '$.${k}', ${typeof v === 'number' ? v : `'${v}'`}`).join('');
  if (pares) enLaBase(`UPDATE records SET props = json_set(props${pares}) WHERE id = ${e.id}`);
  return e;
};
async function claudeDe(u) {
  const { token } = await api('POST', '/tokens', { name: `Claude ${RUN}`, source: 'mcp', user_id: u.id });
  const rpc = async (method, params) => (await llamar('POST', `/mcp/${token}`, { jsonrpc: '2.0', id: 1, method, params })).data.result;
  return { lista: async () => (await rpc('tools/list')).tools.map((t) => t.name), usar: async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return { error: r.isError ? r.content[0].text : null, datos: r.structuredContent ?? (r.isError ? null : JSON.parse(r.content[0].text)) }; } };
}

// Gente de la casa con ficha de empresa (docs/BENEFICIOS.md): una por el documento y otra por el nombre. Van primero: sin el filtro,
// saldrían antes que «Taller Supuesto».
const casa = [await empresa('Zulema Inventada', { cuit: '20-91234567-3' }), await empresa('Horacio Supuesto')];
enLaBase(`INSERT INTO personal (nombre, doc, created_at) VALUES ('Otra Forma ${RUN}', '91234567', '2026-12-29'), ('${nom('Horacio Supuesto')}', NULL, '2026-12-29')`);
test.after(() => enLaBase(`UPDATE personal SET borrada_at = '2026-12-29' WHERE nombre LIKE '%${RUN}' OR doc = '91234567'`));
const negocio = await empresa('Aseguradora Inventada');
const epoca = await empresa('Bodega Ficticia', { fecha_ultima_compra: dia(90), cada_cuanto_compra: 90, compra_12m_usd: 9000, estado_cliente: 'Activo' });
const fria = await empresa('Club Imaginario', { fecha_ultima_compra: dia(500), estado_cliente: 'Dormido', compra_historica_usd: 4000 });
const grande = await empresa('Farmacia de Ejemplo', { fecha_ultima_compra: dia(10), compra_12m_usd: 20000, estado_cliente: 'Activo' });
const resto = await empresa('Taller Supuesto');
const proveedor = await empresa('Proveedor', { tipo_de_relacion: 'proveedor' });
const deal = await api('POST', '/records/deal', { props: { dealname: nom('Kits de fin de año'), owner_id: dana.id, amount: 1000 } });
await api('POST', '/associations', { from_id: deal.id, to_id: negocio.id });
enLaBase(`UPDATE records SET last_activity_at = '${dia(12)}T12:00:00.000Z' WHERE id = ${deal.id}`);

test('qué toca hoy: una de cada motivo, sin proveedores, y al pedir de nuevo devuelve lo que falta', async () => {
  const c = await claudeDe(dana);
  assert.equal((await c.usar('investigacion_hoy')).datos.activa, false);
  assert.equal((await c.usar('investigacion_diaria_cambiar', { activa: true })).datos.estado, 'esperando');
  const r = (await c.usar('investigacion_hoy')).datos;
  assert.deepEqual(r.empresas.map((e) => e.id), [negocio, epoca, fria, grande, resto].map((e) => e.id), JSON.stringify(r));
  assert.ok(!r.empresas.some((e) => e.id === proveedor.id));
  assert.ok(!r.empresas.some((e) => casa.some((x) => x.id === e.id)), 'a la gente de la casa no se la busca');
  assert.match(r.empresas[0].motivo, /sin movimiento hace 12 días/);
  assert.match(r.empresas[1].motivo, /cada 90 días y pasaron 90/);
  await c.usar('investigacion_empezar', { empresa_id: negocio.id });
  const g = await c.usar('investigacion_guardar', { empresa_id: negocio.id, terminada: true, datos: [
    { tipo: 'disparador', titulo: 'Inaugura una sede en Rosario en febrero', ofrecer: 'Kits de bienvenida para el equipo nuevo.', fecha: dia(3), fuente: 'Diario Económico', url: `https://diario.example/${RUN}` },
    { tipo: 'novedad', titulo: 'Nombró a una gerenta de Personas', detalle: 'Asume en enero.', fecha: dia(6), fuente: 'Portal Negocios', url: `https://portal.example/${RUN}` }] });
  assert.equal(g.datos.guardados, 2, JSON.stringify(g));
  assert.deepEqual((await c.usar('investigacion_hoy')).datos.empresas.map((e) => e.id), [epoca, fria, grande, resto].map((e) => e.id));
  const d = await api('GET', '/investigacion/diaria', undefined, como(dana));
  assert.deepEqual([d.estado, d.por_dia, d.hoy, d.novedades.length, d.equipo], ['andando', 5, { total: 5, hechas: 1 }, 2, undefined]);
  assert.equal(d.novedades[0].tipo, 'disparador');
});

test('no repite la empresa ya mirada, ni la de otra persona, ni dos del mismo grupo', async () => {
  enLaBase(`DELETE FROM investigacion_dia WHERE user_id = ${dana.id}; INSERT INTO investigacion_dia (dia, company_id, user_id, motivo, orden) VALUES ('${dia(0)}', ${epoca.id}, ${mira.id}, 'x', 0);
    INSERT INTO grupo_empresas (company_id, grupo_id) VALUES (${grande.id}, ${grande.id}), (${resto.id}, ${grande.id});`);
  const r = (await (await claudeDe(dana)).usar('investigacion_hoy')).datos;
  const salen = r.empresas.map((e) => e.id);
  // Un fin de semana o feriado, la segunda corrida no trae nada.
  if (salen.length) assert.deepEqual(salen, [fria.id, grande.id]);
  else assert.match(r.que_hacer[0], /día hábil/);
  enLaBase(`DELETE FROM grupo_empresas WHERE grupo_id = ${grande.id}`);
});

test('me sirvió y no me sirvió: salen del Inicio y su Claude los recibe', async () => {
  // Sin la lista de hoy (la prueba anterior la rehízo), lo encontrado se cuelga del día en que tocó.
  enLaBase(`DELETE FROM investigacion_dia WHERE company_id = ${negocio.id}; INSERT INTO investigacion_dia (dia, company_id, user_id, motivo, orden, hecha_at) VALUES ('${dia(1)}', ${negocio.id}, ${dana.id}, 'Tiene un negocio abierto', 0, 'x');
    INSERT OR IGNORE INTO investigacion_dia (dia, company_id, user_id, motivo, orden) VALUES ('${dia(0)}', ${resto.id}, ${dana.id}, 'x', 9);`);
  const [si, no] = (await api('GET', '/investigacion/diaria', undefined, como(dana))).novedades;
  await api('POST', `/records/company/${negocio.id}/informacion/${si.id}`, { accion: 'sirve' }, como(dana));
  await api('POST', `/records/company/${negocio.id}/informacion/${no.id}`, { accion: 'descartar' }, como(dana));
  assert.equal((await api('GET', '/investigacion/diaria', undefined, como(dana))).novedades.length, 0);
  const r = (await (await claudeDe(dana)).usar('investigacion_hoy')).datos;
  assert.deepEqual([r.le_sirvio, r.no_le_sirvio], [[si.titulo], [no.titulo]]);
  // «Me sirvió» no la saca de la ficha.
  assert.equal((await api('GET', `/records/company/${negocio.id}/informacion`, undefined, como(dana))).disparadores.length, 1);
});

test('avisa si dejó de correr y se apaga', async () => {
  enLaBase(`UPDATE investigacion_diaria SET activada_at = '${dia(30)}T12:00:00.000Z', ultima_at = '${dia(15)}T12:00:00.000Z' WHERE user_id = ${dana.id}`);
  assert.equal((await api('GET', '/investigacion/diaria', undefined, como(dana))).estado, 'parada');
  assert.ok((await api('GET', '/investigacion/diaria')).equipo.some((e) => e.persona === 'Dana' && e.estado === 'parada'));
  assert.equal((await llamar('PUT', '/api/investigacion/diaria', { por_dia: 500 }, como(dana))).status, 400);
  assert.equal((await api('PUT', '/investigacion/diaria', { por_dia: 3 }, como(dana))).por_dia, 3);
  assert.equal((await api('PUT', '/investigacion/diaria', { activa: false }, como(dana))).estado, 'apagada');
  const r = (await (await claudeDe(dana)).usar('investigacion_hoy')).datos;
  assert.deepEqual([r.activa, r.empresas], [false, []]);
});

test('permisos: Producción no la tiene y «Solo mira» no la activa', async () => {
  assert.equal((await llamar('GET', '/api/investigacion/diaria', undefined, como(prod))).status, 403);
  assert.equal((await llamar('PUT', '/api/investigacion/diaria', { activa: true }, como(mira))).status, 403);
  assert.equal((await llamar('POST', '/api/investigacion/diaria/hoy', {}, como(mira))).status, 403);
  assert.ok(!(await (await claudeDe(prod)).lista()).some((n) => n.startsWith('investigacion_')));
});

test('la pantalla: activar, esperar, revisar, avisar que paró y el celular', { skip: !navegador && motivo }, async () => {
  const errores = [];
  const abrir = async (opciones) => {
    const ctx = await navegador.newContext({ deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: como(dana), ...opciones });
    await ctx.route('**/api/claude/conexiones', (r) => r.fulfill({ json: { conexiones: [{ id: 1, name: 'Claude', tipo: 'oauth', created_at: new Date().toISOString(), last_used_at: null }], mcp: 'x' } }));
    await ctx.route('https://claude.ai/**', (r) => r.fulfill({ body: 'Claude' }));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errores.push(e.message));
    return { ctx, page };
  };
  const { ctx, page } = await abrir({ viewport: { width: 1280, height: 900 } });
  const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(600); await p.locator('.nov').screenshot({ path: `${FOTOS}/${n}.png` }); } };
  await page.goto(CRM);
  const boton = page.getByRole('link', { name: 'Activar búsqueda diaria' });
  const q = new URL(await boton.getAttribute('href')).searchParams.get('q');
  assert.match(q, /tarea programada/); assert.match(q, /investigacion_hoy/);
  await foto(page, 'diaria-1-activar');
  await boton.click();
  await page.getByRole('link', { name: 'Abrir Claude de nuevo' }).waitFor();
  await foto(page, 'diaria-2-falta');

  enLaBase(`DELETE FROM investigacion_dia WHERE user_id = ${dana.id}; UPDATE investigacion_diaria SET por_dia = 5 WHERE user_id = ${dana.id}; UPDATE empresa_info SET voto = NULL, estado = 'activo' WHERE company_id = ${negocio.id};
    UPDATE empresa_investigaciones SET terminada_at = '2026-01-01T00:00:00.000Z' WHERE company_id = ${negocio.id}; DELETE FROM investigacion_dia WHERE company_id IN (${[negocio, epoca, fria, grande, resto].map((e) => e.id).join(', ')})`);
  const c = await claudeDe(dana);
  const hoy = (await c.usar('investigacion_hoy')).datos.empresas;
  assert.equal(hoy.length, 5);
  await c.usar('investigacion_guardar', { empresa_id: epoca.id, terminada: true, datos: [{ tipo: 'disparador', titulo: 'Cumple 50 años en abril', ofrecer: 'Regalos para clientes y para el equipo.', fecha: dia(5), fuente: 'Su sitio', url: `https://bodega.example/${RUN}` }] });
  for (const e of [negocio, fria]) await c.usar('investigacion_guardar', { empresa_id: e.id, terminada: true, datos: [] });
  await page.reload();
  await page.locator('.nov li').nth(2).waitFor();
  await foto(page, 'diaria-3-novedades');
  await page.getByRole('button', { name: 'No me sirvió: Nombró a una gerenta de Personas' }).click();
  await page.locator('.nov li', { hasText: 'gerenta' }).waitFor({ state: 'detached' });
  await page.locator('.nov li', { hasText: 'Cumple 50 años' }).getByRole('button', { name: 'Crear tarea' }).click();
  assert.match(await page.locator('.tarea-titulo-nuevo').inputValue(), /Bodega Ficticia.*Cumple 50 años/);
  await page.locator('.modal').getByRole('button', { name: 'Crear tarea' }).click();
  await page.locator('.nov li', { hasText: 'Cumple 50 años' }).waitFor({ state: 'detached' });

  const cel = await abrir({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await cel.page.goto(CRM);
  await cel.page.locator('.nov li').first().waitFor();
  assert.ok(await cel.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se desborda en el celular');
  await foto(cel.page, 'diaria-5-celular');
  enLaBase(`UPDATE investigacion_diaria SET activada_at = '${dia(30)}T12:00:00.000Z', ultima_at = '${dia(6)}T12:00:00.000Z' WHERE user_id = ${dana.id}`);
  await page.reload();
  await page.getByRole('link', { name: 'Volver a activar' }).waitFor();
  await foto(page, 'diaria-4-parada');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.getByRole('button', { name: 'Apagar' }).click();
  await page.getByRole('link', { name: 'Activar búsqueda diaria' }).waitFor();
  assert.deepEqual(errores, []);
  await ctx.close(); await cel.ctx.close();
});
