// Prueba de PANTALLA de los botones para escribirle al cliente en las tareas de reseñas y fotos (ContactarCliente.tsx;
// pedido de Rodrigo del 17/12/2026): en la tarea abierta, en la lista de Tareas, en el Inicio y en el celular aparecen
// Darwin, WhatsApp y mail con el mensaje sugerido, y nada se sale a lo ancho en el celular.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
// Con FOTOS=<carpeta> guarda capturas.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const FOTOS = process.env.FOTOS;

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function api(method, path, body, headers = {}) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const foto = async (page, nombre) => { if (FOTOS) await page.screenshot({ path: `${FOTOS}/${nombre}.png` }); };

test('tareas de reseñas y fotos: Darwin, WhatsApp y mail en la tarea, la lista, el Inicio y el celular', opciones, async () => {
  const vera = await api('POST', '/users', { email: `vera-pant.${RUN}@formas.ar`, name: `Vera Prueba ${RUN}`, role: 'member', profile: 'comercial' });
  const D = { 'x-dev-user': vera.email };
  const contacto = await api('POST', '/records/contact', { props: { origen_del_contacto: 'Contacto por Whatsapp', firstname: 'Juana', lastname: `Ejemplo ${RUN}`, email: `juana.${RUN}@ejemplo.com`, mobilephone: '11 5555-0101', owner_id: vera.id } });
  const negocio = await api('POST', '/records/deal', { props: { dealname: `Botellas ${RUN}`, pipeline: 'default', amount: 1, link_a_darwin: `https://app.getdarwin.ai/agent/1986/conversations/all/15552-${RUN}`, owner_id: vera.id }, associations: [contacto.id] });
  const pedido = await api('POST', '/records/order', { props: { hs_order_name: `PDV 77 · Ejemplo ${RUN}`, owner_id: vera.id }, associations: [contacto.id, negocio.id] });
  // Vencida hace un rato: sale en «para hoy y vencidas» a cualquier hora (CI corre en UTC y el Hub cuenta el día en Buenos Aires).
  const hoy = new Date(Date.now() - 2 * 3600_000);
  const tarea = await api('POST', '/activities', { type: 'task', subject: `Pedir fotos y reseña: Ejemplo ${RUN} (PDV 77)`, owner_id: vera.id, due_at: hoy.toISOString(), links: [pedido.id], body: 'Recibió el pedido.' }, D);

  const revisar = async (scope) => {
    const darwin = scope.locator('a.chat-darwin');
    await darwin.first().waitFor();
    assert.match(await darwin.first().getAttribute('href'), /^https:\/\/app\.getdarwin\.ai\//);
    assert.match(await scope.locator('a.chat-wa').first().getAttribute('href'), /^https:\/\/wa\.me\/5491155550101\?text=.*rese%C3%B1a/);
    assert.match(await scope.locator('a.chat-mail').first().getAttribute('href'), new RegExp(`juana\\.${RUN}%40ejemplo\\.com|juana\\.${RUN}@ejemplo\\.com`));
  };

  // Compu: la tarea abierta, la lista de Tareas y el Inicio.
  const compu = await navegador.newContext({ viewport: { width: 1360, height: 860 }, extraHTTPHeaders: D, deviceScaleFactor: FOTOS ? 2 : 1 });
  const page = await compu.newPage();
  await page.goto(`${CRM}/tasks?tarea=${tarea.id}`);
  const panel = page.locator('.contactar-cliente-panel');
  await panel.waitFor();
  await revisar(panel);
  assert.match(await panel.locator('h3').innerText(), /Juana/);
  await foto(page, '1-tarea');
  // Vínculos como en la ficha: el pedido y, sugerido, el contacto del pedido; al sumarlo queda con su celular y mail.
  const vinc = page.locator('.vinculos-tarea');
  await vinc.waitFor();
  await vinc.locator('.vinculos-sugeridos button', { hasText: 'Juana' }).click();
  const tarjetaContactos = vinc.locator('.vinculo-card', { hasText: 'Contactos' });
  await tarjetaContactos.locator('.assoc-item', { hasText: 'Juana' }).waitFor();
  assert.match(await tarjetaContactos.innerText(), new RegExp(`juana\\.${RUN}@ejemplo\\.com`));
  assert.ok(await tarjetaContactos.locator('a.wa-link').count(), 'el celular abre WhatsApp');
  assert.equal(await vinc.locator('.vinculo-card').count(), 4, 'Contactos, Empresas, Negocios y Pedidos');
  await vinc.scrollIntoViewIfNeeded();
  await foto(page, '1b-vinculos');

  await page.goto(`${CRM}/tasks`);
  const fila = page.locator('.tarea-card', { hasText: `Ejemplo ${RUN}` }).first();
  await fila.locator('.contactar-cliente-abrir').click();
  await revisar(fila);
  await foto(page, '2-lista');

  await page.goto(`${CRM}/`);
  const item = page.locator('.assoc-item', { hasText: `Ejemplo ${RUN}` }).first();
  await item.locator('.contactar-cliente-abrir').click();
  await revisar(item);
  await foto(page, '3-inicio');
  await compu.close();

  // Celular: la fila de la tarea con los logos, sin salirse de la pantalla.
  const cel = await navegador.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: D, hasTouch: true, isMobile: true, deviceScaleFactor: FOTOS ? 3 : 1 });
  const p2 = await cel.newPage();
  await p2.goto(`${CRM}/tasks`);
  const filaCel = p2.locator('.m-tarea', { hasText: `Ejemplo ${RUN}` }).first();
  await filaCel.locator('.contactar-cliente-abrir').click();
  await revisar(filaCel);
  assert.ok(await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nada se sale a lo ancho en el celular');
  await foto(p2, '4-celular');
  await filaCel.locator('.m-tarea-txt').click();
  const panelCel = p2.locator('.contactar-cliente-panel');
  await panelCel.waitFor();
  await revisar(panelCel);
  // En el celular, el mail abre la app de correo (mailto) y no Gmail web.
  assert.match(await panelCel.locator('a.chat-mail').getAttribute('href'), /^mailto:/);
  await p2.locator('.vinculos-tarea .vinculo-card').first().waitFor();
  assert.ok(await p2.evaluate(() => [...document.querySelectorAll('.vinculo-card')].every((e) => e.getBoundingClientRect().right <= window.innerWidth + 1)),
    'las tarjetas de vínculos entran en el celular');
  await foto(p2, '5-celular-tarea');
  await cel.close();
});

test.after(async () => { await navegador?.close(); });
