// Prueba de PANTALLA de los bocetos al cliente (web/src/pages/BocetosCliente.tsx; Ro, 24/12/2026), con datos inventados y Google
// simulado: no sale ningún mail real. Controla que:
// - la ventana trae todo cargado menos la persona, y no deja mandar sin elegirla; el texto se rearma con su nombre hasta que se edita;
// - al mandar, cada producto figura «Esperando al cliente»; con lo que contestó, aprobado o con lo que pidió;
// - pedir cambios sin decir cuáles no se puede guardar; en el celular nada queda cortado; quien no es comercial no ve el botón.
// Necesita `npm run build` y `npm run dev` corriendo. Sin Chromium se saltea, salvo en CI. CAPTURAS=carpeta guarda las imágenes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { googleFalso } from './google-falso.mjs';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const { CAPTURAS } = process.env;
let navegador = null, motivo = '';
try { const { chromium } = await import('playwright'); navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
let g;
before(async () => { g = await googleFalso(); });
after(async () => { await navegador?.close(); await g.cerrar(); });

async function call(method, path, body) {
  const form = body instanceof FormData;
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined || form ? {} : { 'content-type': 'application/json' }, body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text(), data = t ? JSON.parse(t) : null;
  assert.ok(res.ok, `${method} ${path}: ${t}`);
  return data;
}
const sql = (command) => {
  for (let i = 0; ; i++) {
    try { return execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' }); }
    catch (e) {
      if (i >= 5 || !/database is locked|SQLITE_BUSY/.test(String(e.stderr ?? '') + String(e.stdout ?? '') + e.message)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * (i + 1));
    }
  }
};
// Un producto dibujado con una marca inventada, en lugar del archivo de Drive.
const dibujo = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#f4f4f8"/>${[
  '<path d="M40 120a60 55 0 0 1 120 0z" fill="#2b3a55"/><path d="M40 120h145q-12 16-60 14z" fill="#1e2a40"/><text x="100" y="105" font-size="20"', '<rect x="45" y="55" width="90" height="95" rx="10" fill="#fff" stroke="#c9c9d6" stroke-width="3"/><path d="M135 75q35 2 30 32t-30 26" fill="none" stroke="#c9c9d6" stroke-width="9"/><text x="90" y="110" font-size="20" data-x="1"',
  '<rect x="70" y="60" width="60" height="115" rx="14" fill="#3f7d6b"/><rect x="82" y="35" width="36" height="25" rx="5" fill="#2c5a4d"/><text x="100" y="125" font-size="15"'][n % 3]} text-anchor="middle" font-family="Arial" font-weight="bold" fill="${n % 3 === 1 ? '#b3541e' : '#fff'}">nórdica</text></svg>`;

test('mandar los bocetos al cliente y anotar qué contestó', navegador ? {} : { skip: motivo }, async (t) => {
  if (!(await call('GET', '/integrations/bocetos')).cuenta_de_servicio) { t.skip('wrangler dev sin GOOGLE_SA_JSON de prueba (node test/gmail-dev-vars.mjs)'); return; }
  await call('PUT', '/integrations/bocetos', { carpeta: 'https://drive.google.com/drive/folders/0ARaizDeBocetos123', usuario: 'bocetos@formas.ar' });
  const dom = `nordica-${RUN}.com`;
  const emp = await call('POST', '/records/company', { props: { name: 'Café Nórdica', domain: dom } });
  const ana = await call('POST', '/records/contact', { props: { firstname: 'Ana', lastname: 'Prueba', origen_del_contacto: 'Linkedin', email: `ana@${dom}` }, associations: [emp.id] });
  const ped = await call('POST', '/records/order', { props: { hs_order_name: `Pedido de ejemplo ${RUN}` }, associations: [emp.id] });
  const P = [['GOR', 'Gorra de gabardina', 50], ['TAZ', 'Taza de cerámica', 120], ['BOT', 'Botella térmica', 80]];
  sql(`INSERT INTO line_items (record_id, position, code, name, quantity) VALUES ${P.map(([k, n, q], i) => `(${ped.id}, ${i}, '${k}${RUN}', '${n}', ${q})`).join(', ')};
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999)`);
  const ids = [];
  for (const [i, [k, n]] of P.slice(0, 2).entries()) {
    const fd = new FormData();
    fd.append('archivo', new File([Buffer.alloc(420_000 + i * 90_000, 7)], `${n}.png`, { type: 'image/png' }));
    fd.append('producto', k + RUN); fd.append('producto_nombre', n);
    ids.push((await call('POST', `/records/order/${ped.id}/bocetos`, fd)).id);
  }
  const contexto = await navegador.newContext({ viewport: { width: 1360, height: 960 }, deviceScaleFactor: CAPTURAS ? 2 : 1 });
  const p = await contexto.newPage();
  p.setDefaultTimeout(12000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  let perfil = null;
  await p.addInitScript(() => localStorage.setItem('crm:preview-chat', '0'));
  await p.route('**/api/meta', async (r) => { const meta = await (await r.fetch()).json(); if (perfil) meta.me = { ...meta.me, ...perfil }; await r.fulfill({ json: meta }); });
  await p.route(/\/api\/bocetos\/\d+\/archivo/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: dibujo(Math.max(0, ids.indexOf(Number(/bocetos\/(\d+)/.exec(r.request().url())[1])))) }));
  const foto = async (n, de = p) => { if (CAPTURAS) { await p.waitForTimeout(400); await de.screenshot({ path: `${CAPTURAS}/${n}.png` }); } };
  const panel = p.locator('.productos-pedido');
  const abrir = async () => { await p.goto(`${CRM}/orders/${ped.id}`); await panel.locator('.product-name').first().waitFor(); };
  const entraCasillero = async () => assert.ok(await panel.locator('.producto-casillero').evaluateAll((xs) => xs.every((x) => x.scrollWidth <= x.clientWidth + 1)), 'el estado entra en su casillero');
  const entra = async (d) => assert.deepEqual(await d.evaluate((e) => [e, ...e.querySelectorAll('.bc-lista > li, .mi-datos, .mi-pie, .seg')]
    .filter((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > innerWidth + 1).map((x) => `${x.className} ${x.scrollWidth}/${x.clientWidth}`)), [], 'nada cortado');

  await abrir();
  const fila = panel.locator('.bc-fila');
  await fila.waitFor();
  await fila.getByRole('button', { name: 'Mandar al cliente' }).click();
  const d = p.getByRole('dialog', { name: 'Mandar bocetos al cliente' });
  const enviar = d.getByRole('button', { name: 'Enviar mail' });
  const casilla = (n) => d.getByRole('checkbox', { name: `Mandar el boceto de ${n}` });
  await enviar.waitFor();
  assert.ok(await enviar.isDisabled());
  await d.getByText('Elegí a quién se lo mandás').waitFor();
  assert.ok(await casilla(P[0][1]).isChecked() && await casilla(P[1][1]).isChecked());
  assert.equal(await d.getByRole('button', { name: 'Cargar boceto' }).count(), 1, 'al que le falta se le puede cargar ahí');
  await d.getByLabel('Para', { exact: true }).click();
  await p.getByRole('option', { name: /Ana Prueba/ }).click();
  const texto = d.getByRole('textbox', { name: 'Texto' });
  assert.match(await texto.inputValue(), /Ana/);
  assert.ok(await enviar.isEnabled());
  await foto('5-ventana-real');
  await casilla(P[1][1]).uncheck();
  await d.getByText(/1 boceto adjunto,/).waitFor();
  await casilla(P[1][1]).check();
  await texto.fill('Hola Ana, van los bocetos.');
  await d.getByRole('checkbox', { name: /Necesito que los apruebe/ }).click();
  assert.equal(await texto.inputValue(), 'Hola Ana, van los bocetos.', 'lo escrito a mano no se pisa');
  await d.getByRole('checkbox', { name: /Necesito que los apruebe/ }).click();
  await d.getByRole('button', { name: 'Volver al original' }).click();
  await p.setViewportSize({ width: 390, height: 844 });
  await foto('8-ventana-celular'); await entra(d);
  await p.setViewportSize({ width: 1360, height: 960 });
  await enviar.click();
  await d.waitFor({ state: 'detached' });
  assert.equal(g.gmail.mails.length, 1);
  await fila.getByText('2 bocetos esperando al cliente').waitFor();
  assert.equal(await panel.getByText('Esperando al cliente', { exact: true }).count(), 2);
  await entraCasillero();
  await foto('6-pedido-esperando');

  sql(`INSERT INTO activities (type, direction, subject, body, occurred_at, thread_id, external_id, meta) VALUES ('email', 'in', 'Re: Bocetos', 'Hola! La gorra me encanta, aprobada. En la taza, ¿puede ir el logo más grande? Gracias!', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 minute'), '${g.gmail.mails[0].hilo}', '<pre-${RUN}@x>', '{"from":"ana@${dom}"}');
    INSERT INTO activity_links (activity_id, record_id, object_type) SELECT id, ${ana.id}, 'contact' FROM activities WHERE external_id = '<pre-${RUN}@x>'`);
  await fila.getByRole('button', { name: 'Qué contestó' }).click();
  const q = p.getByRole('dialog', { name: 'Qué contestó el cliente' });
  await q.getByText(/aprobada\. En la taza/).waitFor();
  const guardar = q.getByRole('button', { name: 'Guardar' });
  assert.ok(await guardar.isDisabled());
  await q.getByRole('group', { name: `Qué contestó de ${P[0][1]}` }).getByRole('button', { name: 'Aprobado' }).click();
  await q.getByRole('group', { name: `Qué contestó de ${P[1][1]}` }).getByRole('button', { name: 'Pide cambios' }).click();
  assert.ok(await guardar.isDisabled(), 'falta decir qué cambios');
  await q.getByRole('textbox', { name: `Qué cambios pidió para ${P[1][1]}` }).fill('Logo más grande');
  await foto('7-que-contesto-real');
  await p.setViewportSize({ width: 390, height: 844 });
  await foto('9-que-contesto-celular'); await entra(q);
  await p.setViewportSize({ width: 1360, height: 960 });
  await guardar.click();
  await q.waitFor({ state: 'detached' });
  await panel.getByText('Pide cambios', { exact: true }).waitFor();
  await panel.getByText('Aprobado por el cliente', { exact: true }).waitFor();
  await entraCasillero();
  await foto('10-pedido-contestado');

  perfil = { role: 'member', profile: 'produccion', perfiles: '["produccion"]' };
  await abrir();
  await panel.getByText('Pide cambios', { exact: true }).waitFor();
  assert.equal(await fila.count(), 0, 'Producción lo ve y no lo manda');
  assert.deepEqual(errores, []);
});
