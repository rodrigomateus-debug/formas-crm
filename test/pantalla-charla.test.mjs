// Prueba de PANTALLA de «Mi charla» (docs/CHARLAS.md, rediseño del 21/12/2026): los temas agrupados con su total y su monto,
// «Empezar la charla» a la vista sin bajar (compu y celular), los prospectos sin cotizar aparte (no ocupan la charla) y lo
// que quedó de la charla anterior con lo que se cumplió y lo que no.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea la parte de pantalla; en CI no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

const RUN = Date.now().toString(36);
let como = {};
async function api(method, path, body, headers = como) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const enDias = (n) => new Date(Date.now() - 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const st = {};

test('agenda: los prospectos quietos sin cotizar van aparte y la charla anterior dice qué se cumplió', async () => {
  const vera = await api('POST', '/users', { email: `vera.pantalla.${RUN}@formas.ar`, name: `Vera ${RUN}`, role: 'member', profile: 'comercial' }, {});
  st.antes = await api('GET', '/charlas/config', undefined, {});
  await api('PUT', '/charlas/config', { agent_id: `agent_pantalla_${RUN}` }, {});
  como = { 'x-dev-user': vera.email };
  const etapas = (await api('GET', '/meta')).pipelines.find((p) => p.id === 'default').stages;
  const id = (n) => etapas.find((s) => s.label === n).id;
  const crear = async (dealname, etapa, extra) => (await api('POST', '/records/deal', { props: { dealname, pipeline: 'default', dealstage: id(etapa), owner_id: vera.id, ...extra } }, {})).id;
  st.cierre = await crear(`Cooperativa ${RUN}`, 'Envío de cotización', { amount: 4850000, closedate: enDias(8) });
  st.cierre2 = await crear(`Estudio ${RUN}`, 'Envío de cotización', { amount: 314000, closedate: enDias(12) });
  st.riesgo = await crear(`Grupo ${RUN}`, 'Pasos operativos', { amount: 2260000, closedate: enDias(-3) });
  st.riesgo2 = await crear(`Textil ${RUN}`, 'Respuesta de cotización', { amount: 926000, closedate: enDias(-82) });
  st.prospecto = await crear(`Julia Ferro ${RUN}`, 'Lead', {});
  st.nuevo = await crear(`Lead de hoy ${RUN}`, 'Lead', {});
  const viejo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  sql(`UPDATE records SET last_activity_at = '${viejo}', updated_at = '${viejo}', created_at = '${viejo}' WHERE id = ${Number(st.prospecto)}`);
  // La charla de hace dos semanas: prometió cerrar un negocio que sigue abierto y se cambió una etapa.
  const lunes = new Date(Date.now() - 3 * 3600_000 - (((new Date(Date.now() - 3 * 3600_000).getUTCDay() + 6) % 7) + 14) * 86_400_000).toISOString().slice(0, 10);
  sql(`INSERT INTO charlas (user_id, semana, agenda, estado, duracion_seg) VALUES (${Number(vera.id)}, '${lunes}', '[]', 'para_revisar', 300);
    INSERT INTO charla_propuestas (charla_id, orden, tipo, record_id, datos, estado) SELECT id, 0, 'etapa', ${Number(st.cierre2)}, '{"stage_id":"${id('Envío de cotización')}","etapa":"otra"}', 'aprobada' FROM charlas WHERE user_id = ${Number(vera.id)};
    INSERT INTO charla_propuestas (charla_id, orden, tipo, record_id, datos, estado) SELECT id, 1, 'cierre', ${Number(st.riesgo)}, '{"fecha":"${enDias(-1)}"}', 'aprobada' FROM charlas WHERE user_id = ${Number(vera.id)};
    INSERT INTO charla_propuestas (charla_id, orden, tipo, record_id, datos, estado) SELECT id, 2, 'monto', ${Number(st.cierre)}, '{"monto":5}', 'pendiente' FROM charlas WHERE user_id = ${Number(vera.id)};`);

  const c = await api('GET', '/charlas/mia');
  assert.ok(!c.agenda.some((x) => [st.prospecto, st.nuevo].includes(x.id)), 'un prospecto sin monto no ocupa un tema');
  assert.deepEqual(c.prospectos.map((p) => p.id), [st.prospecto], 'el quieto va aparte; el que tiene actividad, no');
  assert.equal(c.prospectos[0].dias, 30);
  assert.equal(c.anterior.semana, lunes);
  assert.equal(c.anterior.sin_revisar, 1);
  assert.deepEqual(c.anterior.items.map((i) => [i.tipo, i.estado]), [['cierre', 'falta'], ['etapa', 'hecho']], 'lo que falta, primero');
  assert.match(c.anterior.items[1].texto, /Envío de cotización/, 'la etapa que quedó, no la que se había propuesto');
});

const abrir = async (viewport, extra = {}) => {
  const ctx = await navegador.newContext({ viewport, extraHTTPHeaders: como, ...extra });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  await p.goto(`${CRM}/charla`);
  await p.locator('.charla-grupo').first().waitFor();
  return p;
};
// «Empezar» entero adentro de la pantalla, sin bajar y sin nada encima.
const aLaVista = (p) => p.getByRole('button', { name: 'Empezar la charla' }).evaluate((b) => {
  const r = b.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight && [0.1, 0.5, 0.95].every((x) => b.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)));
});
const sinDesborde = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('pantalla «Mi charla» en la compu', opciones, async () => {
  const p = await abrir({ width: 1313, height: 760 });
  try {
    assert.ok(await aLaVista(p), '«Empezar la charla» se ve sin bajar');
    const cierres = p.getByRole('region', { name: 'Próximos cierres' });
    assert.match(await cierres.innerText(), /2 negocios, \$\s?5\.164\.000/);
    assert.match(await cierres.innerText(), /\$\s?4\.850\.000/);
    assert.deepEqual(await p.locator('.charla-grupo h3').allInnerTexts(), ['Lo que prometiste', 'Próximos cierres', 'Negocios en riesgo', 'Prospectos quietos', 'Para cerrar']);
    const pros = p.getByRole('region', { name: 'Prospectos quietos' });
    await pros.getByRole('button', { name: 'Mostrar la lista' }).click();
    assert.match(await pros.getByRole('listitem').innerText(), /Julia Ferro[\s\S]*hace 30 días/);
    assert.match(await p.locator('.charla-anterior').innerText(), /Sigue abierto/);
    assert.match(await p.locator('.charla-anterior').innerText(), /Quedó 1 cambio sin revisar/);
    // Actualizar vuelve a armar la lista.
    await Promise.all([p.waitForResponse((r) => r.url().includes('/agenda') && r.ok()), p.getByRole('button', { name: 'Actualizar' }).click()]);
    assert.ok(await sinDesborde(p));
    if (process.env.CAPTURAS) await p.screenshot({ path: `${process.env.CAPTURAS}/compu.png` });
    await p.setViewportSize({ width: 1000, height: 760 });
    assert.ok(await aLaVista(p), 'angosta: el estado y el botón pasan arriba');
    assert.ok(await sinDesborde(p));
  } finally { await p.context().close(); }
});

test('pantalla «Mi charla» en el celular', opciones, async () => {
  const p = await abrir({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  try {
    await p.locator('body.movil').waitFor();
    assert.ok(await aLaVista(p), 'el botón queda fijo, sin nada encima');
    assert.ok(await sinDesborde(p));
    if (process.env.CAPTURAS) await p.screenshot({ path: `${process.env.CAPTURAS}/celular.png` });
    // Bajando hasta el final, el último tema no queda tapado por el botón.
    await p.locator('.content.charla').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const [fin, boton] = await p.evaluate(() => [document.querySelector('.charla-anterior').getBoundingClientRect().bottom, document.querySelector('.charla-empezar').getBoundingClientRect().top]);
    assert.ok(fin <= boton, `el final de la lista (${fin}) queda arriba del botón (${boton})`);
  } finally { await p.context().close(); }
});

test('pantalla: agregar un tema, sacar otro y el mail que escribe Claude', opciones, async () => {
  const p = await abrir({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  try {
    await p.getByRole('button', { name: 'Agregar un tema' }).click();
    const modal = p.getByRole('dialog');
    assert.ok(await modal.getByRole('button', { name: 'Agregar', exact: true }).isDisabled(), 'vacío no se agrega');
    await modal.getByLabel('De qué querés hablar').fill('Me piden un descuento');
    await modal.getByRole('button', { name: 'Agregar', exact: true }).click();
    const propios = p.getByRole('region', { name: 'Lo que agregaste' });
    assert.match(await propios.innerText(), /Me piden un descuento/);
    await propios.getByRole('button', { name: 'Quitar' }).click();
    await propios.waitFor({ state: 'detached' });

    const cierres = p.getByRole('region', { name: 'Próximos cierres' });
    await cierres.getByRole('button', { name: `Más acciones de Estudio ${RUN}` }).click();
    await p.getByRole('menuitem', { name: 'No hablarlo esta semana' }).click();
    await cierres.getByText(`Estudio ${RUN}`).waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Volver a ponerlo' }).click();
    await cierres.getByText(`Estudio ${RUN}`).waitFor();

    // El borrador, simulado: se corrige y sale con lo corregido; cancelar no manda nada.
    const mandados = [];
    await p.route('**/mail/borrador', (r) => r.fulfill({ json: { contactos: [{ id: 1, nombre: 'Juana Prueba', email: 'juana@ejemplo.com' }], para: { id: 1, nombre: 'Juana Prueba', email: 'juana@ejemplo.com' }, asunto: 'Tu cotización', texto: 'Hola' } }));
    await p.route(/\/charlas\/\d+\/mail$/, (r) => { mandados.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
    await cierres.getByRole('button', { name: 'Que le escriba Claude' }).first().click();
    await modal.getByLabel('Mensaje').fill('Hola Juana, ¿la viste?');
    await modal.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal(mandados.length, 0);
    await cierres.getByRole('button', { name: 'Que le escriba Claude' }).first().click();
    await modal.getByLabel('Mensaje').fill('Hola Juana, ¿la viste?');
    await modal.getByRole('button', { name: 'Mandar desde mi casilla' }).click();
    await modal.waitFor({ state: 'detached' });
    assert.deepEqual([mandados.length, mandados[0].email, mandados[0].texto], [1, 'juana@ejemplo.com', 'Hola Juana, ¿la viste?']);
    assert.ok(await sinDesborde(p));
  } finally { await p.context().close(); }
});

test('pantalla: el modo queda elegido y un mail dudoso se completa antes de mandarlo', opciones, async () => {
  const p = await abrir({ width: 1313, height: 760 });
  try {
    const auto = p.locator('.charla-modo').getByRole('button', { name: 'Automático' });
    assert.equal(await p.getByRole('button', { name: 'Con validación' }).getAttribute('aria-pressed'), 'true', 'por defecto, con validación');
    await Promise.all([p.waitForResponse((r) => r.url().includes('/charlas/modo') && r.ok()), auto.click()]);
    await p.reload();
    await p.locator('.charla-grupo').first().waitFor();
    assert.equal(await auto.getAttribute('aria-pressed'), 'true', 'queda el último que eligió');
    assert.ok(await aLaVista(p));
    const id = (await api('GET', '/charlas/mia')).id;
    sql(`UPDATE charlas SET estado = 'para_revisar', modo = 'automatico' WHERE id = ${Number(id)};
      INSERT INTO charla_propuestas (charla_id, orden, tipo, record_id, datos) VALUES (${Number(id)}, 0, 'mail', ${Number(st.cierre)},
        '{"email":"","nombre":"","contacto_id":null,"asunto":"Tu cotización","texto":"Hola, ¿la viste?","revisar":"No quedó claro a quién va.","opciones":[{"id":1,"nombre":"Juana Prueba","email":"juana@ejemplo.com"},{"id":2,"nombre":"Pedro Prueba","email":"pedro@ejemplo.com"}]}');`);
    await p.reload();
    const fila = p.locator('.charla-prop');
    await fila.waitFor();
    assert.match(await fila.innerText(), /No quedó claro a quién va/);
    assert.ok(await fila.getByRole('button', { name: 'Mandar' }).isDisabled(), 'sin destinatario no se manda');
    await fila.getByRole('button', { name: 'Pedro Prueba' }).click();
    assert.equal(await fila.getByLabel('Mail para').inputValue(), 'pedro@ejemplo.com');
    assert.ok(await fila.getByRole('button', { name: 'Mandar' }).isEnabled());
    assert.ok(await sinDesborde(p));
  } finally { await p.context().close(); }
});

test.after(async () => {
  if (st.antes) await api('PUT', '/charlas/config', { activa: st.antes.activa, agent_id: st.antes.agent_id }, {});
  await navegador?.close();
});
