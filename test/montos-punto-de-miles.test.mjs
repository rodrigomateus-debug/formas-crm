// Montos con punto de miles (aviso del 21/12/2026: un negocio figuraba con $ 430,51 y su pedido de Finnegans era de
// $ 430.510; 53 negocios quedaron en miles o en millones). Los campos de montos eran <input type="number">:
// el navegador toma el punto como decimal y tira las comas y los puntos que sobran («1.731.021,5» quedaba 1,7310215).
// Ahora son de texto y se leen como en la Argentina (web/src/numeros.ts), con «Queda $ …» abajo antes de guardar.
//
// La parte de pantalla necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { leerNumero, escribirNumero } from '../web/src/numeros.ts';

test('leerNumero: punto de miles y coma decimal, como se escribe en la Argentina', () => {
  const casos = {
    '430.510': 430510, '2.647.846': 2647846, '1.731.021,5': 1731021.5, '1.234.567,89': 1234567.89, '430510': 430510,
    '430,51': 430.51, '$ 2.300': 2300, 'US$ 1.200,50': 1200.5, '1.500': 1500, '960.300': 960300, ' 3.564.000 ': 3564000,
    // Un solo punto que no es de miles: decimal a la inglesa.
    '430.5': 430.5, '1234.56': 1234.56, '0.500': 0.5, '-1.000': -1000,
  };
  for (const [texto, n] of Object.entries(casos)) assert.equal(leerNumero(texto), n, texto);
  assert.equal(leerNumero(''), null);
  assert.equal(leerNumero('   '), null);
  for (const malo of ['1,2,3', '1,234.5', 'abc', '12a', '.', ',']) assert.ok(Number.isNaN(leerNumero(malo)), malo);
});

test('escribirNumero → leerNumero da el mismo número (el campo muestra lo guardado y lo vuelve a leer igual)', () => {
  for (const n of [0, 5, 430510, 1731021.5, 1234567.89, 430.51, 0.5, 2647846, 99.99, 1e9]) assert.equal(leerNumero(escribirNumero(n)), n, String(n));
});

test('regla: ningún campo de números del Hub es <input type="number"> con montos', () => {
  const raiz = new URL('../web/src/', import.meta.url).pathname;
  const archivos = [];
  const recorrer = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? recorrer(p) : /\.tsx$/.test(f) && archivos.push(p); } };
  recorrer(raiz);
  const malos = [];
  for (const a of archivos) {
    readFileSync(a, 'utf8').split('\n').forEach((l, i) => {
      if (/type="number"/.test(l) && /monto|amount|importe|precio|tope|dolar|currency|costo/i.test(l)) malos.push(`${a.slice(raiz.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(malos, [], 'Usá InputNumero (components.tsx) para montos: el navegador lee mal el punto de miles');
});

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
let servidor = true;
try { await fetch(`${CRM}/api/me`); } catch { servidor = false; motivo ||= 'sin el Hub corriendo'; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador && servidor ? {} : { skip: motivo || 'sin el Hub corriendo' };
if (navegador && !servidor) { await navegador.close(); navegador = null; }

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

test('pantalla: el valor del negocio con «430.510» se guarda como $ 430.510, y «1.731.021,5» como 1.731.021,5', opciones, async () => {
  const RUN = Date.now().toString(36);
  const negocio = await api('POST', '/records/deal', { props: { dealname: `Monto miles ${RUN}`, pipeline: 'default', dealstage: 'qualifiedtobuy' } });
  const ctx = await navegador.newContext({ viewport: { width: 1400, height: 900 }, locale: 'es-AR' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/deals/${negocio.id}`);
    for (const [escrito, esperado, ver] of [['430.510', 430510, '$ 430.510'], ['1.731.021,5', 1731021.5, '$ 1.731.021,5']]) {
      await p.getByRole('button', { name: 'Cambiar el valor del negocio' }).first().click();
      const campo = p.getByRole('textbox', { name: 'Valor del negocio' });
      await campo.fill('');
      await campo.pressSequentially(escrito);
      await p.getByText(`Queda ${ver}`).first().waitFor();
      await campo.press('Enter');
      await p.waitForFunction(async ([id, n]) => (await (await fetch(`/api/records/deal/${id}`)).json()).record.props.amount === n, [negocio.id, esperado]);
    }
    // Lo que no se entiende no se guarda: avisa y deja el valor de antes.
    await p.getByRole('button', { name: 'Cambiar el valor del negocio' }).first().click();
    const campo = p.getByRole('textbox', { name: 'Valor del negocio' });
    await campo.fill('1,2,3');
    await p.getByText('No se entiende').first().waitFor();
    await campo.press('Escape');
    assert.equal((await api('GET', `/records/deal/${negocio.id}`)).record.props.amount, 1731021.5);
  } finally {
    await ctx.close();
    await navegador.close();
  }
});

test('conector y API: el monto como texto «430.510» se guarda 430510; lo que no se entiende rebota', { skip: servidor ? false : 'sin el Hub corriendo' }, async () => {
  const RUN = Date.now().toString(36);
  const n = await api('POST', '/records/deal', { props: { dealname: `Monto texto ${RUN}`, pipeline: 'default', dealstage: 'qualifiedtobuy', amount: '2.647.846' } });
  assert.equal(n.props.amount, 2647846);
  const yo = await api('GET', '/me');
  const tok = (await api('POST', '/tokens', { name: `MCP montos ${RUN}`, source: 'mcp', user_id: yo.id })).token;
  const mcp = async (args) => (await (await fetch(`${CRM}/mcp/${tok}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_record', arguments: args } }) })).json()).result;
  await mcp({ id: n.id, properties: { amount: '430.510' } });
  assert.equal((await api('GET', `/records/deal/${n.id}`)).record.props.amount, 430510);
  await mcp({ id: n.id, properties: { amount: 1731021.5 } });
  assert.equal((await api('GET', `/records/deal/${n.id}`)).record.props.amount, 1731021.5);
  const malo = await mcp({ id: n.id, properties: { amount: '1,2,3' } });
  assert.ok(malo.isError, 'tenía que rebotar');
  assert.match(malo.content[0].text, /No se entiende el monto/);
  assert.equal((await api('GET', `/records/deal/${n.id}`)).record.props.amount, 1731021.5);
});
