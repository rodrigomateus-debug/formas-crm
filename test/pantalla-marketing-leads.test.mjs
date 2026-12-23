// Marketing carga leads desde la pantalla (Rodrigo, 23/12/2026): en Negocios tiene «Crear negocio», como propietario puede
// elegir solo comerciales activos o a sí mismo, y el negocio queda a nombre de la comercial, «Solo para ver» para Marketing.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);

const RUN = Date.now().toString(36);
async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

test('pantalla Negocios con perfil Marketing: crea un negocio a nombre de una comercial', navegador ? {} : { skip: motivo }, async () => {
  // La comercial es de la unidad de un pipeline que no pide empresa; Marketing arranca en otro.
  const { pipelines } = await api('GET', '/meta');
  const suyo = pipelines.find((p) => p.team_id && !p.config.rules?.require_company);
  const usuario = (n, perfil, team_id) => api('POST', '/users', { email: `${n}.${RUN}@formas.ar`, name: `${n} ${RUN}`, perfiles: [perfil], role: 'member', team_id });
  const eva = await usuario('Eva', 'marketing', pipelines.find((p) => p.team_id && p.id !== suyo.id).team_id), lucia = await usuario('Lucía', 'comercial', suyo.team_id), pedro = await usuario('Pedro', 'produccion');
  const pag = await navegador.newPage({ viewport: { width: 1280, height: 850 }, deviceScaleFactor: process.env.CAPTURA ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': eva.email } });
  try {
    await pag.goto(`${CRM}/deals`);
    await pag.getByRole('button', { name: 'Crear negocio', exact: true }).click();
    const alta = pag.locator('.drawer');
    await alta.locator('label.field', { hasText: 'Nombre' }).first().locator('input').fill(`Lead de prueba ${RUN}`);
    const duenio = alta.locator('label.field', { hasText: 'Propietario' }).first();
    await duenio.locator('button, .select, [role=combobox]').first().click();
    const opcion = pag.getByRole('option', { name: new RegExp(lucia.name) });
    await opcion.waitFor();
    assert.equal(await pag.getByRole('option', { name: new RegExp(pedro.name) }).count(), 0, 'Producción no se ofrece');
    if (process.env.CAPTURA) await pag.screenshot({ path: `${process.env.CAPTURA}/elegir.png` });
    await opcion.click();
    await alta.getByRole('button', { name: 'Crear y abrir' }).click();
    await pag.locator('.rec-solo-ver', { hasText: lucia.name }).waitFor();
    if (process.env.CAPTURA) await pag.screenshot({ path: `${process.env.CAPTURA}/creado.png` });
    const id = Number(new URL(pag.url()).pathname.split('/').pop());
    const { props } = (await api('GET', `/records/deal/${id}`)).record;
    assert.equal(props.owner_id, lucia.id);
    assert.equal(props.pipeline, suyo.id, 'pasa al pipeline de la comercial');
  } finally { await pag.close(); await navegador.close(); }
});
