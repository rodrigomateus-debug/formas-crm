// Los mails de campaña en la línea de tiempo (Rodrigo 21/12/2026: que aparezcan, con color y una etiqueta de automático).
// Se leen de mk_envios: no son actividades, así que no mueven «Último contacto» ni cuentan como contacto de la comercial.
// Necesita `npm run build` y `npm run dev` corriendo. Sin Chromium se saltea la parte de pantalla; en CI no.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let navegador = null, motivo = '';
try { const { chromium } = await import('playwright'); navegador = await chromium.launch(); } catch (e) {
  if (process.env.CI) throw e;
  motivo = e.message.split('\n')[0];
}
after(() => navegador?.close());
const opciones = navegador ? {} : { skip: motivo };

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--json', '--command', command], { stdio: 'pipe' }).toString())[0].results;
const RUN = Date.now().toString(36);
const N = Date.now() % 1_000_000_000;
const hace = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const CAMP = { entregada: N, rebotada: N + 1, dudosa: N + 2, simulada: N + 3 };
const s = {};

test('datos: contactos de una empresa, y campañas con envíos de todo tipo', async () => {
  s.empresa = await ok('POST', '/records/company', { props: { name: `Vivero Ejemplo ${RUN}` } });
  s.ana = await ok('POST', '/records/contact', { props: { firstname: 'Ana', lastname: `Prueba ${RUN}`, email: `ana.${RUN}@ejemplo.test`, origen_del_contacto: 'Linkedin' } });
  s.beto = await ok('POST', '/records/contact', { props: { firstname: 'Beto', lastname: `Prueba ${RUN}`, email: `beto.${RUN}@ejemplo.test`, origen_del_contacto: 'Linkedin' } });
  for (const c of [s.ana, s.beto]) await ok('POST', '/associations', { from_id: c.id, to_id: s.empresa.id });
  const camp = (id, n, a) => `(${id}, '${n} ${RUN}', '${a}', 'enviada', 'real')`;
  const env = (c, r, estado, at, entregado, rebote) => `(${c}, '${r === s.ana ? 'ana' : 'beto'}.${RUN}@ejemplo.test', ${r.id}, '${estado}', ${at ? `'${at}'` : 'NULL'}, ${entregado ? `'${entregado}'` : 'NULL'}, ${rebote ? `'${rebote}'` : 'NULL'})`;
  sql(`INSERT INTO mk_campanas (id, nombre, asunto, estado, modo) VALUES ${[camp(CAMP.entregada, 'Regalos de verano', '¿Ya pensaste los regalos?'),
    camp(CAMP.rebotada, 'Vuelta al trabajo', 'Arrancá el año'), camp(CAMP.dudosa, 'Botellas', 'Novedades'), camp(CAMP.simulada, 'Simulada', 'No salió')].join(', ')};
    INSERT INTO mk_envios (campana_id, email, contact_id, estado, enviado_at, entregado_at, rebote) VALUES ${[
    env(CAMP.entregada, s.ana, 'enviado', hace(3), hace(2)), env(CAMP.entregada, s.beto, 'enviado', hace(3), hace(2)),
    env(CAMP.rebotada, s.ana, 'enviado', hace(30), null, 'Permanent'), env(CAMP.dudosa, s.ana, 'dudoso', hace(50)),
    env(CAMP.simulada, s.ana, 'simulado', null), env(CAMP.simulada, s.beto, 'error', null)].join(', ')}`);
  await ok('POST', '/activities', { type: 'email', subject: 'Te paso la cotización', body: 'Hola Ana, va la cotización que me pediste.', direction: 'out', links: [s.ana.id], occurred_at: hace(20) });
});

test('contacto: salen las que se mandaron de verdad, con lo que se sabe, y aparte de las actividades', async () => {
  const tl = await ok('GET', `/records/contact/${s.ana.id}/timeline`);
  assert.deepEqual(tl.campanas.map((c) => [c.campana_id, c.envios[0].resultado]),
    [[CAMP.entregada, 'Entregado'], [CAMP.rebotada, 'Rebotó, no le llegó'], [CAMP.dudosa, 'No se sabe si llegó']]);
  assert.equal(tl.counts.campana, 3);
  assert.equal(tl.counts.email, 1, 'no se suman a los mails del equipo');
  assert.ok(tl.activities.every((a) => !/regalos|año/i.test(a.subject)));
});

test('filtros: por tipo, búsqueda y responsable; y no se pierde ninguna con pocas actividades por página', async () => {
  const tl = (q) => ok('GET', `/records/contact/${s.ana.id}/timeline?${q}`);
  let r = await tl('types=campana');
  assert.equal(r.activities.length, 0); assert.equal(r.campanas.length, 3);
  r = await tl('types=email');
  assert.equal(r.activities.length, 1); assert.equal(r.campanas.length, 0); assert.equal(r.counts.campana, 3);
  assert.deepEqual((await tl('q=arranca%20el%20ano')).campanas.map((c) => c.campana_id), [CAMP.rebotada], 'sin tildes');
  assert.equal((await tl('owner=1')).campanas.length, 0);
  assert.deepEqual((await tl('limit=1')).campanas.map((c) => c.campana_id), [CAMP.entregada], 'las más viejas que lo cargado, con «Ver más»');
});

test('empresa: una por campaña con sus contactos; sin incluir la actividad de los contactos, ninguna', async () => {
  const tl = await ok('GET', `/records/company/${s.empresa.id}/timeline`);
  const c = tl.campanas.find((x) => x.campana_id === CAMP.entregada);
  assert.deepEqual(c.envios.map((e) => e.contact_id).sort(), [s.ana.id, s.beto.id].sort());
  assert.equal((await ok('GET', `/records/company/${s.empresa.id}/timeline?rollup=0`)).campanas.length, 0);
});

test('no cuenta como contacto de la comercial', async () => {
  const p = (await ok('GET', `/records/contact/${s.beto.id}`)).record.props;
  assert.equal(p.notes_last_contacted ?? null, null);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM activity_links WHERE record_id = ${Number(s.beto.id)}`)[0].n, 0);
});

test('con el seguimiento de campañas, dice si lo abrió o hizo clic', async (t) => {
  if (!sql("SELECT 1 FROM pragma_table_info('mk_envios') WHERE name = 'clic_at'").length) { t.skip('todavía sin el seguimiento de campañas'); return; }
  const ver = async () => (await ok('GET', `/records/contact/${s.beto.id}/timeline`)).campanas[0].envios[0].resultado;
  sql(`UPDATE mk_envios SET abierto_at = '${hace(1)}' WHERE contact_id = ${Number(s.beto.id)} AND campana_id = ${CAMP.entregada}`);
  assert.equal(await ver(), 'Lo abrió (estimado)');
  sql(`UPDATE mk_envios SET clic_at = '${hace(1)}' WHERE contact_id = ${Number(s.beto.id)} AND campana_id = ${CAMP.entregada}`);
  assert.equal(await ver(), 'Hizo clic');
});

test('perfiles: una comercial las ve; Producción no (tampoco ve lo de Marketing)', async () => {
  const usuario = (n, extra) => ok('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, role: 'member', ...extra });
  const lola = await usuario('lola-camp', { profile: 'comercial' });
  s.lola = lola.email;
  const pablo = await usuario('pablo-camp', { profile: 'produccion' });
  await ok('PATCH', `/records/contact/${s.ana.id}`, { props: { owner_id: lola.id } });
  // En un pedido, para que Producción vea el contacto.
  const pedido = (await ok('POST', '/records/order', { props: { hs_order_name: `Pedido ${RUN}` } })).id;
  await ok('POST', '/associations', { from_id: s.ana.id, to_id: pedido });
  assert.equal((await ok('GET', `/records/order/${pedido}/timeline`)).campanas.length, 3);
  const deLola = await call('GET', `/records/contact/${s.ana.id}/timeline`, undefined, { 'x-dev-user': lola.email });
  assert.equal(deLola.data.campanas.length, 3);
  const dePablo = await call('GET', `/records/contact/${s.ana.id}/timeline`, undefined, { 'x-dev-user': pablo.email });
  assert.equal(dePablo.status, 200);
  assert.equal(dePablo.data.campanas.length, 0);
  assert.equal(dePablo.data.counts.campana, undefined);
});

test('conector: get_record y preparar_reunion las traen aparte, marcadas como automáticas', async () => {
  const yo = await ok('GET', '/me');
  const tok = (await ok('POST', '/tokens', { name: `MCP camp ${RUN}`, source: 'mcp', user_id: yo.id })).token;
  const mcp = async (name, args) => {
    const r = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
    return r.result.structuredContent ?? JSON.parse(r.result.content[0].text);
  };
  const rec = await mcp('get_record', { id: s.ana.id });
  assert.equal(rec.campanas_recibidas.length, 3);
  assert.equal(rec.campanas_recibidas[0].automatico, true);
  assert.equal(rec.campanas_recibidas[0].envios[0].resultado, 'Entregado');
  assert.equal(rec.activity.length, 1);
  assert.ok((await mcp('preparar_reunion', { id: s.empresa.id })).campanas_recibidas.length >= 1);
});

test('pantalla: tarjeta con la etiqueta de automático y la pestaña «Campañas»; en el celular también', opciones, async () => {
  const p = await navegador.newPage({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: 2, timezoneId: 'America/Argentina/Buenos_Aires' });
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  p.setDefaultTimeout(15000);
  await p.goto(`${CRM}/contacts/${s.ana.id}`);
  const tarjetas = p.locator('.tl-item.campana');
  await tarjetas.first().waitFor();
  assert.equal(await tarjetas.count(), 3);
  assert.match(await tarjetas.first().innerText(), new RegExp(`Automático · Campaña Regalos de verano ${RUN}`));
  assert.equal(await p.locator('.tl-item.email.campana').count(), 0);
  if (process.env.CAPTURAS) await p.screenshot({ path: `${process.env.CAPTURAS}/contacto.png` });
  if (process.env.CAPTURAS) {
    await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.screenshot({ path: `${process.env.CAPTURAS}/oscuro.png` });
    await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  }
  await p.locator('.tabs .tab', { hasText: 'Campañas' }).click();
  await p.locator('.tl-item.email').waitFor({ state: 'detached' });
  assert.equal(await tarjetas.count(), 3);
  await p.goto(`${CRM}/companies/${s.empresa.id}`);
  await tarjetas.first().waitFor();
  assert.match(await tarjetas.first().innerText(), /A 2 contactos/i);
  if (process.env.CAPTURAS) await p.screenshot({ path: `${process.env.CAPTURAS}/empresa.png` });
  await p.close();
  const m = await navegador.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-dev-user': s.lola } });
  m.setDefaultTimeout(15000);
  m.on('pageerror', (e) => errores.push(e.message));
  await m.goto(`${CRM}/contacts/${s.ana.id}`);
  await m.locator('.m-act.t-campana').first().waitFor();
  if (process.env.CAPTURAS) { await m.locator('.m-act.t-campana').first().scrollIntoViewIfNeeded(); await m.screenshot({ path: `${process.env.CAPTURAS}/celular.png` }); }
  await m.close();
  assert.deepEqual(errores, []);
});
