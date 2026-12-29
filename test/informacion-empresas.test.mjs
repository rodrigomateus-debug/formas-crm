// «Información» de la empresa (docs/INFORMACION-EMPRESAS.md): lo que investiga el Claude de cada ejecutiva. Datos inventados.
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

const [carla, otra, prod, mira] = await Promise.all([usuario('carla'), usuario('otra'), usuario('prod', { profile: undefined, perfiles: ['produccion'] }), usuario('mira', { role: 'viewer' })]);
const empresa = (name, u) => api('POST', '/records/company', { props: { name, owner_id: u.id } });
const E = await empresa(FOTOS ? 'Laboratorio Inventado' : `Dermavita ${RUN}`, carla);
const info = `/records/company/${E.id}/informacion`;

const novedad = { tipo: 'novedad', titulo: 'Lanzó una línea de protección solar', detalle: 'Sale a la venta en enero.', fecha: dia(20), fuente: 'Revista Farma', url: 'https://www.revista.example/nota-1?utm_source=x' };
const disparador = { tipo: 'disparador', titulo: 'Abre una planta en marzo', ofrecer: 'Kits de bienvenida y ropa de trabajo para unas 120 personas.', fecha: dia(11), fuente: 'Diario Económico', url: 'https://diario.example/planta' };

async function claudeDe(u) {
  const { token } = await api('POST', '/tokens', { name: `Claude ${RUN}`, source: 'mcp', user_id: u.id });
  const rpc = async (method, params) => (await llamar('POST', `/mcp/${token}`, { jsonrpc: '2.0', id: 1, method, params })).data.result;
  return { lista: async () => (await rpc('tools/list')).tools.map((t) => t.name), usar: async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return { error: r.isError ? r.content[0].text : null, datos: r.structuredContent }; } };
}

test('desde Claude: empieza, guarda con fuente y fecha, no repite y lo ve el equipo', async () => {
  const c = await claudeDe(carla);
  const ini = await c.usar('investigacion_empezar', { empresa_id: E.id, pedido: 'Si exporta' });
  assert.equal(ini.error, null);
  assert.equal(ini.datos.pedido, 'Si exporta');
  assert.ok(ini.datos.buscar.length >= 4 && ini.datos.reglas.length >= 5);
  assert.deepEqual(ini.datos.ya_guardado, []);

  const g = await c.usar('investigacion_guardar', { empresa_id: E.id, terminada: true, sin_datos: ['Premios'], datos: [
    novedad, disparador, { ...novedad, url: 'https://revista.example/nota-1/' }, { ...novedad, titulo: 'Sin link', url: undefined }, { ...novedad, titulo: 'Vieja', url: 'https://a.example/v', fecha: dia(120) },
    { ...novedad, titulo: 'Futura', url: 'https://a.example/f', fecha: dia(-5) }, { ...novedad, titulo: 'Otro protocolo', url: 'javascript:alert(1)' }, { ...disparador, titulo: 'Sin oferta', url: 'https://a.example/o', ofrecer: '' },
    { tipo: 'base', campo: 'rubro', titulo: 'Medicamentos de venta libre', fuente: 'Su sitio', url: 'https://dermavita.example' },
    { tipo: 'base', campo: 'constructor', titulo: 'x', fuente: 'x', url: 'https://dermavita.example' },
    { tipo: 'marca', titulo: 'Solárea', fuente: 'Su sitio', url: 'https://dermavita.example/marcas' },
    { tipo: 'extra', titulo: 'Exporta a Uruguay' }] });
  assert.equal(g.datos.guardados, 5, JSON.stringify(g));
  assert.equal(g.datos.no_entraron.length, 7, JSON.stringify(g.datos.no_entraron));
  assert.match(g.datos.no_entraron[0].motivo, /Ya estaba/);

  const d = await api('GET', info, undefined, como(carla));
  assert.deepEqual([d.novedades.length, d.disparadores.length, d.extras.length, d.marcas_propuestas.length], [1, 1, 1, 1]);
  assert.equal(d.base.find((b) => b.campo === 'rubro').dato.titulo, 'Medicamentos de venta libre');
  assert.deepEqual([d.ultima.quien, d.ultima.sin_datos, d.en_curso, d.puede], ['Carla', ['Premios'], null, true]);

  // Un dato fijo se actualiza, no se duplica; lo guardado y lo descartado no vuelven a entrar.
  await api('POST', `${info}/${d.novedades[0].id}`, { accion: 'descartar' }, como(carla));
  const g2 = await c.usar('investigacion_guardar', { empresa_id: E.id, datos: [novedad, { tipo: 'base', campo: 'rubro', titulo: 'Cuidado de la piel', fuente: 'Su sitio', url: 'https://dermavita.example' }] });
  assert.deepEqual([g2.datos.guardados, g2.datos.actualizados, g2.datos.no_entraron[0].motivo], [0, 1, 'Ya lo descartaron.']);
  const v = await c.usar('investigacion_ver', { empresa_id: E.id });
  assert.equal(v.datos.novedades.length, 0);
  assert.equal(v.datos.base.find((b) => b.campo === 'rubro').dato.titulo, 'Cuidado de la piel');
  const ini2 = await c.usar('investigacion_empezar', { empresa_id: E.id });
  assert.ok(ini2.datos.ya_guardado.some((x) => x.descartado && x.titulo === novedad.titulo));
  await c.usar('investigacion_guardar', { empresa_id: E.id, terminada: true });
});

test('la marca se suma sin pisar las que hay, y el buscador encuentra la empresa por ella', async () => {
  await api('PATCH', `/records/company/${E.id}`, { props: { marcas: 'Tosilén' } }, como(carla));
  const m = (await api('GET', info, undefined, como(carla))).marcas_propuestas[0];
  const d = await api('POST', `${info}/${m.id}`, { accion: 'agregar_marca' }, como(carla));
  assert.deepEqual([d.marcas, d.marcas_propuestas], [['Tosilén', 'Solárea'], []]);
  for (const q of ['tosilen', 'solarea']) {
    const r = await api('GET', `/records/company?q=${q}`, undefined, como(carla));
    assert.ok((r.results ?? r.records).some((x) => x.id === E.id), q);
  }
});

test('permisos: investiga y cambia quien puede cambiar la empresa; Producción no la ve', async () => {
  const datos = { datos: [{ tipo: 'extra', titulo: 'x' }] };
  for (const u of [otra, mira, prod]) {
    assert.equal((await llamar('POST', `/api${info}`, datos, como(u))).status, 403, u.name);
    assert.equal((await llamar('POST', `/api${info}/empezar`, {}, como(u))).status, 403, u.name);
  }
  assert.equal((await llamar('GET', `/api${info}`, undefined, como(prod))).status, 403);
  const c = await claudeDe(otra);
  assert.match((await c.usar('investigacion_guardar', { empresa_id: E.id, ...datos })).error, /403|es de|perfil|propietari/i);
  assert.ok(!(await (await claudeDe(prod)).lista()).some((n) => n.startsWith('investigacion_')));
  // Un dato de otra empresa no se toca desde esta.
  const F = await empresa(`Ajena ${RUN}`, otra), suya = `/records/company/${F.id}/informacion`;
  await api('POST', suya, datos, como(otra));
  const id = (await api('GET', suya, undefined, como(otra))).extras[0].id;
  assert.equal((await llamar('POST', `/api${info}/${id}`, { accion: 'descartar' }, como(carla))).status, 404);
});

test('mientras una investiga, la otra se entera; a las dos horas se libera', async () => {
  const S = await api('POST', '/records/company', { props: { name: `Compartida ${RUN}` } });
  await api('PATCH', `/records/company/${S.id}`, { props: { owner_id: null } });   // sin propietario: la puede tomar cualquiera
  const ruta = `/records/company/${S.id}/informacion`;
  await api('POST', `${ruta}/empezar`, {}, como(carla));
  await api('POST', `${ruta}/empezar`, {}, como(carla));
  assert.equal(JSON.parse(enLaBase(`SELECT COUNT(*) AS n FROM empresa_investigaciones WHERE company_id = ${S.id}`))[0].results[0].n, 1);
  const r = await llamar('POST', `/api${ruta}/empezar`, {}, como(otra));
  assert.equal(r.status, 409); assert.match(r.data.error, /Carla/);
  enLaBase(`UPDATE empresa_investigaciones SET empezada_at = '2026-01-01T00:00:00.000Z' WHERE company_id = ${S.id}`);
  await api('POST', `${ruta}/empezar`, {}, como(otra));
});

test('cómo compra se calcula con lo del Hub: productos sin servicios y cotizaciones del año', async () => {
  const [d1, o1] = await Promise.all([api('POST', '/records/deal', { props: { dealname: `Neg ${RUN}`, owner_id: carla.id } }), api('POST', '/records/order', { props: { hs_order_name: `Ped ${RUN}`, owner_id: carla.id } })]);
  for (const x of [d1, o1]) await api('POST', '/associations', { from_id: E.id, to_id: x.id });
  enLaBase(`INSERT INTO line_items (record_id, position, code, description, quantity) VALUES (${o1.id}, 0, 'INV-${RUN}', 'Botella térmica', 400), (${o1.id}, 1, 'SRV-${RUN}', 'Flete', 1);
    INSERT INTO line_item_tipos (record_id, code, tipo) VALUES (${o1.id}, 'SRV-${RUN}', 'servicio');`);
  const c = (await api('GET', info, undefined, como(carla))).compra;
  assert.deepEqual(c.productos.map((p) => p.nombre), ['Botella térmica']);
  assert.equal(c.cotizaciones, 1);
});

test('la pantalla: pestaña, botón con el mensaje, tarea, descartar y sin desbordes', { skip: !navegador && motivo }, async () => {
  await api('POST', info, { datos: [{ ...disparador, titulo: 'Cumple 60 años en mayo', ofrecer: 'Regalos para empleados y clientes.', url: 'https://dermavita.example/historia', fuente: 'Su sitio' },
    { ...novedad, titulo: 'Cambió la dirección de Marketing', detalle: 'El área pasa a depender de la gerencia regional.', url: 'https://portal.example/cambio', fuente: 'Portal Negocios' },
    { tipo: 'marca', titulo: 'Pielsana', fuente: 'Su sitio', url: 'https://dermavita.example/m2' }] }, como(carla));
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: como(carla) });
  // Con Claude conectado (la conexión real pasa por claude.ai).
  await ctx.route('**/api/claude/conexiones', (r) => r.fulfill({ json: { conexiones: [{ id: 1, name: 'Claude', tipo: 'oauth', created_at: new Date().toISOString(), last_used_at: null }], mcp: 'x' } }));
  const page = await ctx.newPage(), errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(`${CRM}/companies/${E.id}`);
  await page.locator('.centro-tabs').getByRole('button', { name: 'Información' }).click();
  await page.getByPlaceholder('¿Algo puntual para buscar?').fill('Si van a ferias & eventos');
  const href = await page.getByRole('link', { name: 'Investigar con mi Claude' }).getAttribute('href');
  const q = new URL(href).searchParams.get('q');
  assert.ok(href.startsWith('https://claude.ai/new?q=') && q.includes(`empresa ${E.id}`) && q.endsWith('Si van a ferias & eventos'), q);
  await page.getByPlaceholder('¿Algo puntual para buscar?').fill('');
  if (FOTOS) await page.locator('.record').screenshot({ path: `${FOTOS}/pr-ficha.png` });
  const fila = page.locator('.inv-it', { hasText: 'Abre una planta en marzo' });
  await fila.getByRole('button', { name: 'Crear tarea' }).click();
  assert.match(await page.locator('.tarea-titulo-nuevo').inputValue(), /Abre una planta/);
  await page.locator('.modal').getByRole('button', { name: 'Crear tarea' }).click();
  await fila.getByText('Con tarea').waitFor();
  await page.getByRole('button', { name: 'Descartar: Cambió la dirección de Marketing' }).click();
  await page.locator('.inv-it', { hasText: 'Cambió la dirección' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Agregar Pielsana' }).click();
  await page.locator('.inv .chip', { hasText: 'Pielsana' }).waitFor();
  await page.reload();
  await page.locator('.inv').waitFor();   // queda en la pestaña elegida
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  if (FOTOS) await page.waitForTimeout(600);   // que termine el cambio de colores
  if (FOTOS) await page.locator('.record').screenshot({ path: `${FOTOS}/pr-oscuro.png` });
  const cel = await navegador.newContext({ viewport: { width: 390, height: FOTOS ? 1500 : 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: como(carla) });
  await cel.route('**/api/claude/conexiones', (r) => r.fulfill({ json: { conexiones: [], mcp: 'x' } }));
  const m = await cel.newPage();
  await m.goto(`${CRM}/companies/${E.id}`);
  await m.locator('.inv').waitFor();
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se desborda en el celular');
  if (FOTOS) { await m.locator('.inv').scrollIntoViewIfNeeded(); await m.screenshot({ path: `${FOTOS}/pr-celular.png` }); }
  await m.getByRole('button', { name: 'Investigar con mi Claude' }).click();
  await m.getByText('Conectar con Claude').first().waitFor();
  assert.deepEqual(errores, []);
  await ctx.close(); await cel.close();
});
