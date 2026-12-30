// Prueba de PANTALLA de «De quién es cada empresa» (30/12/2026, docs/PERFILES.md): una comercial ve en Empresas todas, con
// quién tiene cada una; buscando en «Míos» se le avisa si está en el listado completo; una ajena abre en resumen, sin
// actividad ni historial; en el buscador de arriba y en el celular, lo mismo.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const CAPTURAS = process.env.CAPTURAS;
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const RUN = Date.now().toString(36);
const foto = async (p, nombre) => { if (CAPTURAS) { await p.waitForTimeout(500); await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };

test('pantalla Empresas: una comercial ve todas y de quién son; la ajena, en resumen', opciones, async () => {
  const usuario = (n) => api('POST', '/users', { email: `${n.toLowerCase()}.${RUN}@formas.ar`, name: `${n} Prueba`, role: 'member', profile: 'comercial' });
  const [ana, beto] = [await usuario('Ana'), await usuario('Beto')];
  const emp = (name, owner_id, extra) => api('POST', '/records/company', { props: { name: `${name} ${RUN}`, owner_id, ...extra } });
  await emp('Café del Puerto', ana.id, { city: 'Rosario' });
  const ajena = await emp('Aceros del Sur', beto.id, { city: 'Bahía Blanca', phone: '5492914440000', razon_social: 'Aceros del Sur SA', cuit: '30-11111111-8' });
  const libre = await emp('Vivero Los Álamos', beto.id, { city: 'Tandil' });
  await api('PATCH', `/records/company/${libre.id}`, { props: { owner_id: null } });

  const ctx = await navegador.newContext({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': ana.email } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  try {
    // «Míos» primero, como siempre, con el camino a todas.
    await p.goto(`${CRM}/companies`);
    await p.getByRole('button', { name: 'Ver todas y de quién es cada una' }).waitFor();
    await foto(p, '1-mios');
    await p.getByPlaceholder(/Buscar/).last().fill(`Aceros del Sur ${RUN}`);
    await p.getByRole('button', { name: 'Buscar en todas' }).waitFor();
    await foto(p, '2-aviso-buscando');
    await p.getByRole('button', { name: 'Buscar en todas' }).click();
    const fila = p.locator('table tbody tr', { hasText: `Aceros del Sur ${RUN}` });
    await fila.waitFor();
    assert.match(await fila.innerText(), /Beto Prueba/);
    assert.equal(await fila.locator('input[type=checkbox]').count(), 0, 'no se selecciona');
    assert.ok(!(await p.content()).includes('4440000'), 'el teléfono no llega');
    await p.getByPlaceholder(/Buscar/).last().fill(RUN);
    const filaLibre = p.locator('table tbody tr', { hasText: `Vivero Los Álamos ${RUN}` });
    await filaLibre.waitFor();
    assert.match(await filaLibre.innerText(), /Sin asignar/);
    await foto(p, '3-todas');

    // La ficha: resumen.
    await p.goto(`${CRM}/companies/${ajena.id}`);
    const r = p.locator('.emp-resumen');
    await r.waitFor();
    assert.match(await r.innerText(), /Beto Prueba[\s\S]*La actividad y el historial los ve quien la tiene asignada/);
    assert.equal(await p.locator('.timeline, .composer').count(), 0);
    await foto(p, '4-resumen');

    // El buscador de arriba.
    await p.keyboard.press('Control+k');
    await p.keyboard.type(`Aceros del Sur ${RUN}`);
    await p.getByText('Asignada a', { exact: false }).last().waitFor();
    await foto(p, '5-buscador');
  } finally { await ctx.close(); }

  const cel = await navegador.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': ana.email },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const m = await cel.newPage();
  m.setDefaultTimeout(15000);
  try {
    await m.goto(`${CRM}/companies?todos=1&q=${RUN}`);
    await m.getByText(`Aceros del Sur ${RUN}`).waitFor();
    await foto(m, '6-celular-lista');
    await m.getByText(`Aceros del Sur ${RUN}`).click();
    await m.locator('.emp-resumen').waitFor();
    assert.match(await m.locator('.emp-resumen').innerText(), /Beto Prueba/);
    await foto(m, '7-celular-resumen');
  } finally { await cel.close(); }
});
test.after?.(() => navegador?.close());
