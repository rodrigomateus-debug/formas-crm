// «Última compra» de un vistazo (Rodrigo 21/12/2026: «que lo diga bien abreviada la fecha, que diga hace cuántos días
// fue»). En la lista de Empresas la celda dice «hace 18 d · 3 dic» (los días primero, la fecha corta en gris y la completa
// al pasar el mouse); la columna se sigue ordenando por la fecha guardada, que no cambia (AAAA-MM-DD). El conector
// (preparar_reunion) trae además dias_desde_ultima_compra.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea la parte de pantalla; en CI no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enLaBase } from './enLaBase.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';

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
const sql = (command) => enLaBase(command);
const RUN = Date.now().toString(36);
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// Hoy en Buenos Aires menos `n` días, como AAAA-MM-DD.
const haceDias = (n) => new Date(Date.now() - 3 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);
const corta = (f, conAnio) => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}${conAnio ? ` ${f.slice(0, 4)}` : ''}`;

const fechas = { cerca: haceDias(18), ayer: haceDias(1), lejos: haceDias(500) };
const ids = {};
test('datos: tres empresas con su última compra', async () => {
  for (const [k, f] of Object.entries(fechas)) {
    ids[k] = (await api('POST', '/records/company', { props: { name: `Compra ${k} ${RUN}` } })).id;
    sql(`UPDATE records SET props = json_set(props, '$.fecha_ultima_compra', '${f}', '$.estado_cliente', 'Activo') WHERE id = ${Number(ids[k])}`);
  }
});

test('conector: preparar_reunion trae los días desde la última compra, con la fecha igual que antes', async () => {
  const yo = await api('GET', '/me');
  const tok = (await api('POST', '/tokens', { name: `MCP UC ${RUN}`, source: 'mcp', user_id: yo.id })).token;
  const r = await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'preparar_reunion', arguments: { id: ids.cerca } } }) })).json();
  const prep = r.result.structuredContent ?? JSON.parse(r.result.content[0].text);
  assert.equal(prep.compras.fecha_ultima_compra, fechas.cerca);
  assert.equal(prep.compras.dias_desde_ultima_compra, 18);
});

test('pantalla Empresas: «hace N d · fecha corta», la completa en el tooltip, y el orden sigue siendo por fecha', opciones, async () => {
  const ctx = await navegador.newContext({ viewport: { width: 1500, height: 900 }, timezoneId: 'America/Argentina/Buenos_Aires' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/companies`);
    await p.getByRole('textbox', { name: 'Buscar', exact: true }).fill(RUN);
    await p.waitForFunction((n) => [...document.querySelectorAll('table tbody tr')].filter((tr) => tr.textContent.includes(n)).length === 3, RUN);
    const celda = (k) => p.locator('table tbody tr', { hasText: `Compra ${k} ${RUN}` }).locator('.hace-dias');
    const anio = new Date(Date.now() - 3 * 3600_000).getUTCFullYear();
    assert.equal((await celda('cerca').innerText()).trim(), `hace 18 d · ${corta(fechas.cerca, Number(fechas.cerca.slice(0, 4)) !== anio)}`);
    assert.equal((await celda('ayer').innerText()).trim(), `ayer · ${corta(fechas.ayer, Number(fechas.ayer.slice(0, 4)) !== anio)}`);
    assert.equal((await celda('lejos').innerText()).trim(), `hace 500 d · ${corta(fechas.lejos, true)}`);
    // La fecha completa, al pasar el mouse.
    const title = await celda('cerca').evaluate((el) => el.closest('td').title);
    assert.match(title, new RegExp(`${fechas.cerca.slice(8, 10)} (de )?${MESES[Number(fechas.cerca.slice(5, 7)) - 1]}\\.? (de )?${fechas.cerca.slice(0, 4)}`));
    // Ordenar por la columna: por fecha (la más vieja primero en ascendente), no por el texto.
    const orden = async () => (await p.locator('table tbody tr').allInnerTexts()).map((t) => Object.keys(fechas).find((k) => t.includes(`Compra ${k} ${RUN}`))).filter(Boolean);
    const th = p.locator('table thead th', { hasText: /^Última compra/i }).first();
    // Se espera el orden, no un tiempo fijo: la lista puede tardar en contestar y se leía todavía la de antes.
    const esperado = ['lejos', 'cerca', 'ayer'];
    const vistos = [];
    const espera = async (listas) => {
      for (const hasta = Date.now() + 15000; Date.now() < hasta; await p.waitForTimeout(100)) {
        const o = JSON.stringify(await orden());
        if (vistos.at(-1) !== o) vistos.push(o);
        if (listas.includes(o)) return o;
      }
      return assert.fail(`no quedó ordenada por fecha: ${vistos.join(' / ')}`);
    };
    const sentidos = [JSON.stringify(esperado), JSON.stringify([...esperado].reverse())];
    await th.click();
    const primero = await espera(sentidos);
    await th.click();
    await espera(sentidos.filter((x) => x !== primero));
    if (process.env.CAPTURA) await p.locator('table').first().screenshot({ path: process.env.CAPTURA });
  } finally { await ctx.close(); }
});

test.after(async () => { await navegador?.close(); });
