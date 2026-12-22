// Prueba de PANTALLA de «Propietarios anteriores» (pedido de Rodrigo del 17/12/2026; docs/PROPIETARIOS_ANTERIORES.md): en
// Empresas, el filtro propio «Propietarios anteriores» (aparte de «Propietario») encuentra la empresa que tuvo alguien
// antes, la columna muestra su foto y nombre, se ordena, y la ficha dice cuánto tiempo la tuvo y hasta cuándo.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
// Con CAPTURAS=<carpeta> guarda capturas de cada paso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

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
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const RUN = Date.now().toString(36);
const hace = (dias) => new Date(Date.now() - dias * 86_400_000).toISOString();
const foto = async (p, nombre) => { if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); };

test('pantalla Empresas: filtro, columna y ficha de «Propietarios anteriores»', opciones, async () => {
  const usuario = (n) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} Prueba ${RUN}`, role: 'member', profile: 'comercial' });
  const ana = await usuario('Ana');
  const beto = await usuario('Beto');
  // La empresa la tuvo Ana 4 meses y hoy es de Beto.
  const emp = await api('POST', '/records/company', { props: { name: `Empresa Pantalla ${RUN}`, owner_id: ana.id } });
  sql(`UPDATE records SET created_at = '${hace(120)}' WHERE id = ${emp.id}`);
  sql(`UPDATE changes SET changed_at = '${hace(120)}' WHERE record_id = ${emp.id} AND prop = 'owner_id'`);
  await api('PATCH', `/records/company/${emp.id}`, { props: { owner_id: beto.id } });
  const v = await api('POST', '/views/company', { name: `Anteriores ${RUN}`, shared: false, team_id: null,
    config: { mode: 'table', groups: [], relacion: [], columns: ['name', 'owner_id', 'propietarios_anteriores', 'createdate'] } });

  const p = await navegador.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/companies?v=${v.id}&view=table`);
    await p.locator('.barra-vista').waitFor();
    const th = p.locator('table thead th', { hasText: 'Propietarios anteriores' }).first();
    await th.waitFor();

    // El filtro propio, con foto, aparte de «Propietario»: se elige a Ana.
    await p.getByRole('button', { name: /^Propietarios anteriores/ }).click();
    await foto(p, '1-filtro');
    await p.getByRole('textbox', { name: 'Buscar persona' }).fill(ana.name);
    await p.locator('.qf-pop label.opt', { hasText: ana.name }).click();
    await p.keyboard.press('Escape');
    const fila = p.locator('table tbody tr', { hasText: `Empresa Pantalla ${RUN}` });
    await fila.waitFor();
    // En la columna, Ana con su foto (el avatar); en «Propietario», Beto.
    const celdas = await fila.locator('td').allInnerTexts();
    assert.ok(celdas.some((t) => t.includes(ana.name)), `Ana en la columna: ${celdas.join(' | ')}`);
    assert.ok(celdas.some((t) => t.includes(beto.name)), 'Beto como propietario');
    assert.ok(await fila.locator('.anteriores .avatar').count() >= 1, 'con la foto');
    assert.match(await p.getByRole('button', { name: /^Propietarios anteriores/ }).innerText(), new RegExp(`Ana Prueba ${RUN}`));
    await foto(p, '2-lista-filtrada');

    // Se ordena por la columna (regla de tablas) sin romper la lista.
    await th.click();
    await th.locator('.sort-ind').waitFor();
    await fila.waitFor();

    // La ficha: Ana con su tiempo y hasta cuándo.
    await p.goto(`${CRM}/companies/${emp.id}`);
    const prop = p.locator('.prop', { hasText: 'Propietarios anteriores' }).first();
    await prop.waitFor();
    await prop.locator('.anterior', { hasText: ana.name }).waitFor();
    await prop.locator('.anterior .small', { hasText: /hasta/ }).waitFor();
    assert.match(await prop.innerText(), /meses · hasta/);
    await prop.scrollIntoViewIfNeeded();
    await foto(p, '3-ficha');
  } finally {
    await p.close();
    await api('DELETE', `/views/company/${v.id}`).catch(() => {});
  }
});

test.after(async () => { await navegador?.close(); });
