// Secuencias, parte 4 (web/src/SeguimientoSecuencia.tsx): el mail de seguimiento en la tarea, contra el Hub local, un Gmail
// simulado (puerto 8799) y Claude simulado (8797). Datos inventados.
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
const correr = (dia) => call('POST', '/secuencias/correr', undefined, { 'x-hoy-prueba': dia });
// Un miércoles hábil de enero en adelante, después de las señales.
const futuro = (() => { const d = new Date(Date.now() + 14 * 86_400_000); while (d.getUTCDay() !== 3 || /-(01-0[1-9]|12-(08|2\d|3\d)|06-|07-09|03-24|04-)/.test(d.toISOString().slice(0, 10))) d.setTime(d.getTime() + 86_400_000); return d.toISOString().slice(0, 10); })();

const enviados = [];
let gmail, claude;
before(async () => {
  gmail = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const send = (b) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (url.pathname === '/token') return send({ access_token: 'x', expires_in: 3600 });
    if (url.pathname.endsWith('/messages/send')) {
      const crudo = Buffer.from(JSON.parse(body).raw, 'base64url').toString();
      const id = `q${enviados.length + 1}${RUN}`;
      const parte = (t) => Buffer.from(crudo.split(`Content-Type: ${t}`)[1].split('\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString();
      enviados.push({ id, para: crudo.match(/^To: <?([^>\r\n]+)/m)[1], html: parte('text/html'), texto: parte('text/plain') });
      return send({ id, threadId: `t${id}` });
    }
    return send(url.pathname.endsWith('/messages') ? { messages: [] } : {});
  });
  await new Promise((r) => gmail.listen(8799, r));
  claude = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const c = JSON.parse(body).messages[0].content;
    const texto = c.includes('<pedido>') ? 'Hola Marina, ¿cómo estás?\n\nTe puedo mandar una muestra de la botella con tu logo. ¿Te sirve?'
      : 'Hola Marina, ¿cómo estás?\n\nCon lo que viene del verano, te puedo armar dos o tres opciones con el logo de Agro Modelo, en distintos presupuestos.\n\n¿Para cuántas personas sería y para qué fecha lo necesitás?';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ texto }) }] }));
  });
  await new Promise((r) => claude.listen(8797, r));
});
after(async () => { await call('PUT', '/secuencias/config', { activo: false, usuarios: [] }); gmail?.close(); claude?.close(); claude?.closeAllConnections?.(); await browser?.close(); });

async function abrir(u, ruta, viewport = { width: 1440, height: 1000 }) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: u ? como(u) : {} });
  p.setDefaultTimeout(15_000);
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  await p.goto(`${CRM}${ruta}`);
  return p;
}
const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(3000); await p.screenshot({ path: `${FOTOS}/${n}.png` }); } };

test('seguimientos: en la tarea, el mail se corrige, se cambia con Claude y se manda', opciones, async () => {
  const sufijo = FOTOS ? '' : ` ${RUN}`;
  const vera = await call('POST', '/users', { email: `vera.pseg.${RUN}@formas.ar`, name: `Vera Ejemplo${sufijo}`, role: 'member', profile: 'comercial' });
  await call('PUT', '/secuencias/config', { activo: true, usuarios: [vera.id], por_dia: 400, por_corrida: 40, desde: '00:00', hasta: '23:59', rebotes_pct: 50, medir: true, seguir: true, seguir_por_dia: 15 });
  await call('PUT', '/secuencias/firma', { firma: 'Vera Ejemplo\nFormas Publicitarias' }, como(vera));
  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'v.pdf');
  fd.append('nombre', `Catálogo de verano${sufijo}`); fd.append('categoria', 'catalogo'); fd.append('paginas', '17');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();
  const ids = [];
  for (const [n, company] of [['Marina', 'Agro Modelo'], ['Julián', 'Semillas Demo'], ['Carla', 'Maquinarias Ficticia'], ['Tomás', 'Riego Inventado']]) {
    ids.push((await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: n, lastname: 'Prueba', company, email: `${ids.length}.pseg.${RUN}@ejemplo.com`, owner_id: vera.id } })).id);
  }
  const s = await call('POST', '/secuencias', { nombre: 'Catálogo de verano', asunto: 'Ideas para el verano', texto: 'Hola {{nombre}}, ya está el catálogo.', document_id: doc.id }, como(vera));
  await call('POST', `/secuencias/${s.id}/contactos`, { contact_ids: ids }, como(vera));
  const { version } = await call('GET', `/secuencias/${s.id}/vista-previa`, undefined, como(vera));
  await call('POST', `/secuencias/${s.id}/programar`, { version }, como(vera));
  await correr('2026-12-22');
  const mail = (i) => enviados.find((m) => m.para === `${i}.pseg.${RUN}@ejemplo.com`);
  for (const [i, hasta] of [[0, 12], [1, 5], [2, 3]]) {
    const t = mail(i).html.match(/\/d\/([A-Za-z0-9]{22})/)[1];
    const { visita } = await (await fetch(`${CRM}/d/${t}/visita`, { method: 'POST', body: '{}' })).json();
    for (let d = 1; d <= hasta; d += 4) await fetch(`${CRM}/d/${t}/senal`, { method: 'POST', body: JSON.stringify({ visita, actual: d, paginas: Object.fromEntries([0, 1, 2, 3].filter((k) => d + k <= hasta).map((k) => [d + k, 9000])) }) });
  }
  await correr(futuro);
  const { seguimientos } = await call('GET', '/secuencias/seguimientos', undefined, como(vera));
  assert.equal(seguimientos.length, 3);
  const tarea = seguimientos.find((x) => x.contact_id === ids[0]).tarea;

  const p = await abrir(vera, `/tasks?tarea=${tarea}`);
  const panel = p.getByRole('group', { name: 'Mail de seguimiento' });
  await panel.waitFor();
  const texto = panel.getByRole('textbox', { name: 'El mail' });
  assert.match(await texto.inputValue(), /dos o tres opciones[\s\S]*Vera Ejemplo\nFormas/);
  assert.match(await panel.innerText(), /12 páginas de 17/);
  await foto(p, '1-tarea');
  await panel.getByRole('button', { name: 'Cambiar con Claude' }).click();
  await panel.getByRole('textbox', { name: 'Qué le cambiarías' }).fill('ofrecele una muestra');
  await panel.getByRole('button', { name: 'Cambiarlo' }).click();
  await p.waitForFunction(() => /una muestra/.test(document.querySelector('[aria-label="El mail"]')?.value ?? ''));
  // Lo corregido a mano queda guardado al salir del texto.
  await texto.fill('Hola Marina, ¿te mando una muestra?\n\nVera');
  await texto.blur();
  await p.waitForTimeout(500);
  assert.equal((await call('GET', `/secuencias/seguimientos/${tarea}`, undefined, como(vera))).texto, 'Hola Marina, ¿te mando una muestra?\n\nVera');
  p.on('dialog', (d) => d.accept());
  await panel.getByRole('button', { name: 'Mandar', exact: true }).click();
  await panel.getByText('Ya salió.').waitFor();
  assert.equal(enviados.at(-1).texto.trim(), 'Hola Marina, ¿te mando una muestra?\n\nVera');
  assert.deepEqual(p.errores, []);
  await p.close();

  const r = await abrir(vera, `/secuencias/${s.id}`);
  const filas = r.locator('section[aria-label="Contactos de la secuencia"] tbody tr');
  await filas.filter({ hasText: 'Marina Prueba' }).getByRole('link', { name: 'Mandado' }).waitFor();
  assert.equal(await filas.getByRole('link', { name: 'Para mandar' }).count(), 2);
  await foto(r, '2-resultados');
  await filas.filter({ hasText: 'Julián Prueba' }).getByRole('link', { name: 'Para mandar' }).click();
  await r.getByRole('group', { name: 'Mail de seguimiento' }).waitFor();
  assert.deepEqual(r.errores, []);
  await r.close();

  // Con los envíos apagados se lee y se corrige, pero no se manda.
  await call('PUT', '/secuencias/config', { activo: false });
  const otra = seguimientos.find((x) => x.contact_id === ids[1]).tarea;
  const m = await abrir(vera, `/tasks?tarea=${otra}`, { width: 390, height: 844 });
  const mp = m.getByRole('group', { name: 'Mail de seguimiento' });
  await mp.waitFor();
  await mp.getByText('están apagados').waitFor();
  assert.ok(await mp.getByRole('button', { name: 'Mandar', exact: true }).isDisabled());
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'desborda');
  await mp.scrollIntoViewIfNeeded();
  await foto(m, '3-celular');
  await m.close();

  const a = await abrir(null, '/secuencias');
  await a.getByRole('button', { name: 'Configurar envíos' }).click();
  await a.getByRole('spinbutton', { name: 'Tareas por día y persona' }).waitFor();
  await foto(a, '4-configurar');
  await a.close();
});
