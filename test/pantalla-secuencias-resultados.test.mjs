// Secuencias, parte 3 (web/src/pages/Secuencias.tsx): los resultados en la pantalla, contra el Hub local y un Gmail simulado
// (puerto 8799). Quién respondió, quién miró el catálogo y cuánto, rebotes, y la comparación entre comerciales. Datos inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const FOTOS = process.env.CAPTURAS;
const RUN = Date.now().toString(36);
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
const opciones = browser ? {} : { skip: 'sin Chromium' };
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, t);
  return t ? JSON.parse(t) : null;
}
const como = (u) => ({ 'x-dev-user': u.email });
const correr = () => call('POST', '/secuencias/correr', undefined, { 'x-hoy-prueba': '2026-12-22' });

const enviados = [];
const entrantes = [];
let gmail;
before(async () => {
  gmail = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const send = (b) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (url.pathname === '/token') return send({ access_token: JSON.parse(Buffer.from(new URLSearchParams(body).get('assertion').split('.')[1], 'base64url').toString()).sub, expires_in: 3600 });
    const casilla = (req.headers.authorization ?? '').slice(7);
    if (url.pathname.endsWith('/messages/send')) {
      const crudo = Buffer.from(JSON.parse(body).raw, 'base64url').toString();
      const id = `p${enviados.length + 1}${RUN}`;
      enviados.push({ id, para: crudo.match(/^To: <?([^>\r\n]+)/m)[1], html: Buffer.from(crudo.split('Content-Type: text/html')[1].split('\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString() });
      return send({ id, threadId: `t${id}` });
    }
    if (url.pathname.endsWith('/messages')) return send({ messages: (url.searchParams.get('q') ?? '').startsWith('-in:sent') ? entrantes.filter((m) => m.casilla === casilla) : [] });
    const m = entrantes.find((x) => url.pathname.endsWith(`/${x.id}`));
    return send(m ? { ...m, internalDate: String(Date.now()), labelIds: ['INBOX'], payload: { headers: m.headers } } : {});
  });
  await new Promise((r) => gmail.listen(8799, r));
});
after(async () => { await call('PUT', '/secuencias/config', { activo: false, usuarios: [] }); gmail?.close(); await browser?.close(); });

async function abrir(u, ruta, viewport = { width: 1440, height: 1000 }) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: u ? como(u) : {} });
  p.setDefaultTimeout(15_000);
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  await p.goto(`${CRM}${ruta}`);
  return p;
}
const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(3500); await p.screenshot({ path: `${FOTOS}/${n}.png` }); } };

test('secuencias: los resultados se ven por contacto y por comercial', opciones, async () => {
  const sufijo = FOTOS ? '' : ` ${RUN}`;
  const persona = (n, clave) => call('POST', '/users', { email: `${clave}.pres.${RUN}@formas.ar`, name: `${n}${sufijo}`, role: 'member', profile: 'comercial' });
  const [vera, olga] = [await persona('Vera Ejemplo', 'vera'), await persona('Olga Ejemplo', 'olga')];
  await call('PUT', '/secuencias/config', { activo: true, usuarios: [vera.id, olga.id], por_dia: 400, por_corrida: 40, desde: '00:00', hasta: '23:59', rebotes_pct: 50, medir: true });
  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'v.pdf');
  fd.append('nombre', `Catálogo de verano${sufijo}`); fd.append('categoria', 'catalogo'); fd.append('paginas', '17');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();
  const gente = [['Marina', 'Agro Modelo'], ['Julián', 'Semillas Demo'], ['Carla', 'Maquinarias Ficticia'], ['Tomás', 'Riego Inventado'], ['Lucio', 'Campo de Prueba'], ['Nadia', 'Bodega Ejemplo'], ['Bruno', 'Textil Inventada'], ['Sofía', 'Clínica Demo']];
  const mandar = async (u, clave, cuantos) => {
    const ids = [];
    for (const [i, [n, company]] of gente.slice(0, cuantos).entries()) ids.push((await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: n, lastname: 'Prueba', company, email: `${clave}${i}.${RUN}@ejemplo.com`, owner_id: u.id } })).id);
    await call('PUT', '/secuencias/firma', { firma: u.name }, como(u));
    const s = await call('POST', '/secuencias', { nombre: 'Catálogo de verano', asunto: 'Ideas para el verano', texto: 'Hola {{nombre}}, ¿cómo estás?\n\nYa está el catálogo de verano.', document_id: doc.id }, como(u));
    await call('POST', `/secuencias/${s.id}/contactos`, { contact_ids: ids }, como(u));
    const { version } = await call('POST', `/secuencias/${s.id}/vista-previa`, {}, como(u));
    await call('POST', `/secuencias/${s.id}/programar`, { version }, como(u));
    return s;
  };
  const s = await mandar(vera, 'v', gente.length);
  await mandar(olga, 'o', 3);
  await correr();
  const mail = (clave, i) => enviados.find((m) => m.para === `${clave}${i}.${RUN}@ejemplo.com`);
  assert.equal(enviados.length, gente.length + 3);
  const mirar = async (m, paginas) => {
    const t = m.html.match(/\/d\/([A-Za-z0-9]{22})/)[1];
    const { visita } = await (await fetch(`${CRM}/d/${t}/visita`, { method: 'POST', body: '{}' })).json();
    for (let desde = 1; desde <= paginas; desde += 4) await fetch(`${CRM}/d/${t}/senal`, { method: 'POST', body: JSON.stringify({ visita, actual: desde, paginas: Object.fromEntries([0, 1, 2, 3].filter((k) => desde + k <= paginas).map((k) => [desde + k, 9000])) }) });
  };
  await mirar(mail('v', 0), 12); await mirar(mail('v', 1), 17); await mirar(mail('v', 2), 3); await mirar(mail('o', 0), 5);
  for (const m of [mail('v', 0), mail('v', 3), mail('v', 4), mail('o', 1)]) await fetch(CRM + m.html.match(/\/d\/sec\/o\/[^"]+\.gif/)[0], { headers: { 'user-agent': 'Mozilla/5.0 Chrome/130' } });
  const contesta = (m, headers) => entrantes.push({ id: `r${m.id}`, threadId: `t${m.id}`, casilla: vera.email, headers: Object.entries({ From: m.para, Subject: 'Re: Ideas para el verano', ...headers }).map(([name, value]) => ({ name, value })) });
  contesta(mail('v', 0), {}); contesta(mail('v', 5), { 'Auto-Submitted': 'auto-replied' });
  // Las casillas se leen por turno, de a unas pocas por corrida.
  for (let i = 0; i < 40 && !(await call('GET', `/secuencias/${s.id}`, undefined, como(vera))).resultados.automaticas; i++) await correr();

  const p = await abrir(vera, `/secuencias/${s.id}`);
  const tablero = p.getByRole('group', { name: 'Resultados' });
  await tablero.waitFor();
  const kpi = (t) => tablero.locator('.mk-kpi', { hasText: t }).locator('.mk-kpi-v').innerText();
  assert.deepEqual([await kpi('Respondieron'), await kpi('Miraron el catálogo'), await kpi('Abrieron'), await kpi('Rebotaron')], ['1', '3', '5', '0']);
  const filas = p.locator('section[aria-label="Contactos de la secuencia"] tbody tr');
  await filas.filter({ hasText: 'Marina Prueba' }).waitFor();
  assert.equal(await filas.count(), 3, 'primero, los interesados');
  assert.match(await filas.first().innerText(), /Marina Prueba[\s\S]*Respondió[\s\S]*12 de 17 páginas, 2 min[\s\S]*Ver respuesta/);
  assert.match(await filas.nth(1).innerText(), /Julián Prueba[\s\S]*Sin respuesta[\s\S]*17 de 17 páginas/);
  await foto(p, 'r1-resultados');
  await p.getByRole('button', { name: /^Todos/ }).click();
  await filas.filter({ hasText: 'Respuesta automática' }).waitFor();
  assert.equal(await filas.count(), gente.length);
  await p.getByRole('button', { name: /^Rebotes y bajas/ }).click();
  await p.getByText('Ninguno rebotó ni pidió la baja.').waitFor();
  assert.deepEqual(p.errores, []);
  await p.close();

  const a = await abrir(null, '/secuencias');
  await a.getByRole('button', { name: 'Por comercial' }).waitFor();
  await foto(a, 'r2-lista');
  await a.getByRole('button', { name: 'Por comercial' }).click();
  const deVera = a.locator('tbody tr', { hasText: vera.name }).first();
  await deVera.waitFor();
  assert.ok(await a.getByRole('columnheader', { name: 'Rebotaron' }).isVisible());
  await foto(a, 'r3-por-comercial');
  assert.deepEqual(a.errores, []);
  await a.close();

  const m = await abrir(vera, `/secuencias/${s.id}`, { width: 390, height: 844 });
  await m.getByRole('button', { name: 'Abrir la versión completa' }).click();
  await m.getByRole('group', { name: 'Resultados' }).waitFor();
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'desborda');
  await foto(m, 'r4-celular');
  await m.close();
});
