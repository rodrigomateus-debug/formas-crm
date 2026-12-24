// Secuencias, parte 2 (web/src/pages/Secuencias.tsx): armar una desde la pantalla, contra el Hub local. Escribir, elegir el
// catálogo y a quién, ver cómo llega, programarla y pausarla; sumar desde Contactos; y que quien no la ve no la tenga. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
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
const usuario = (nombre, clave, extra = {}) => call('POST', '/users', { email: `${clave}.psec.${RUN}@formas.ar`, name: nombre, role: 'member', profile: 'comercial', ...extra });
after(async () => { await call('PUT', '/secuencias/config', { activo: false, usuarios: [] }); await browser?.close(); });

async function abrir(u, ruta, viewport = { width: 1440, height: 1000 }, cabeceras = {}) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: FOTOS ? 2 : 1, extraHTTPHeaders: { ...(u ? como(u) : {}), ...cabeceras } });
  p.setDefaultTimeout(15_000);
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(`${CRM}${ruta}`);
  return p;
}
const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(3500); await p.screenshot({ path: `${FOTOS}/${n}.png` }); } };

test('secuencias: se arma, se revisa y se programa desde la pantalla', opciones, async () => {
  const vale = await usuario('Vera Ejemplo', 'vera');
  const gente = [['Marina', 'Agro Modelo'], ['Julián', 'Semillas Demo'], ['Carla', 'Maquinarias Ficticia'], ['Tomás', 'Riego Inventado'], ['Lucio', 'Campo de Prueba'], ['Nadia', 'Bodega Ejemplo']];
  const cs = [];
  for (const [i, [n, empresa]] of gente.entries()) cs.push(await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: n, lastname: 'Prueba', company: empresa, email: `c${i}.${RUN}@ejemplo.com`, owner_id: vale.id } }));
  await call('POST', '/marketing/supresion', { email: `c5.${RUN}@ejemplo.com`, motivo: 'baja', detalle: 'prueba' }).catch(() => null);
  const fd = new FormData();
  fd.append('archivo', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'verano.pdf');
  fd.append('nombre', FOTOS ? 'Catálogo de verano' : `Catálogo de verano ${RUN}`); fd.append('categoria', 'catalogo');
  const doc = await (await fetch(`${CRM}/api/documentos`, { method: 'POST', body: fd })).json();

  const p = await abrir(vale, '/secuencias');
  await p.getByText('Los envíos están apagados.').waitFor();
  await p.getByText('Todavía no hay secuencias.').waitFor();
  assert.equal(await p.getByRole('button', { name: 'Configurar envíos' }).count(), 0, 'solo administradores');
  await p.getByRole('button', { name: 'Nueva secuencia' }).click();
  await p.getByLabel('Nombre (lo ven solo ustedes)').fill('Catálogo de verano');
  await p.getByRole('button', { name: 'Crear', exact: true }).last().click();
  await p.getByRole('heading', { name: /Catálogo de verano/ }).waitFor();

  await p.getByLabel('Asunto').fill('Ideas para el verano de {{empresa}}');
  const texto = p.locator('.sec-texto');
  await texto.fill('Hola , ¿cómo estás?\n\nYa está el catálogo de verano: botellas, toallones y kits para el equipo.\n\n¿Lo vemos esta semana?');
  // «Agregar nombre» va donde está el cursor.
  await texto.evaluate((t) => t.setSelectionRange(5, 5));
  await p.getByRole('button', { name: 'Agregar nombre' }).click();
  assert.match(await texto.inputValue(), /^Hola \{\{nombre\}\}, ¿cómo/);
  // El desplegable propio del Hub guarda el valor en un <select>.
  const guardada = await p.url().split('/').pop();
  await p.getByRole('button', { name: 'Guardar', exact: true }).click();
  await p.getByText('Guardada', { exact: true }).first().waitFor();
  await call('PUT', `/secuencias/${guardada}`, { document_id: doc.id }, como(vale));
  await p.reload();
  await p.getByRole('button', { name: 'Agregar catálogo' }).waitFor();

  // La pestaña del mail también dice «Escribir»: el de la firma recién está cuando termina de cargar su panel.
  await p.locator('.panel', { has: p.getByRole('heading', { name: 'Tu firma' }) }).last().getByRole('button', { name: 'Escribir', exact: true }).click();
  await p.getByLabel('Tu firma').fill('Vera Ejemplo\nFormas Publicitarias');
  await p.getByRole('button', { name: 'Guardar firma' }).click();
  await p.getByText('Firma guardada').waitFor();

  // Lo escrito sin guardar no se pierde al agregar contactos: se guarda antes.
  await p.getByLabel('Asunto').fill('Ideas para el verano');
  await p.getByRole('button', { name: 'Agregar contactos' }).click();
  await p.getByText(`Todos mis contactos (${cs.length})`).waitFor();
  await foto(p, '2-agregar-contactos');
  await p.getByRole('button', { name: 'Agregar', exact: true }).click();
  await p.locator('.sec-cuenta .total', { hasText: 'Reciben el mail' }).waitFor();
  assert.equal(await p.getByLabel('Asunto').inputValue(), 'Ideas para el verano');
  assert.equal(await p.locator('section[aria-label="Contactos de la secuencia"] tbody tr').count(), cs.length);
  await foto(p, '1-escribir');
  await p.getByRole('button', { name: 'Sacar a Tomás Prueba' }).click();
  await p.waitForFunction((n) => document.querySelectorAll('section[aria-label="Contactos de la secuencia"] tbody tr').length === n, cs.length - 1);

  await p.getByRole('button', { name: 'Ver cómo llega' }).click();
  await p.frameLocator('iframe[title="El mail como llega"]').getByText('Hola Marina, ¿cómo estás?').waitFor();

  // Apagada: se revisa, pero no se manda.
  await p.getByRole('button', { name: 'Revisar y programar' }).click();
  await p.getByRole('dialog').getByText('Los envíos están apagados').waitFor();
  assert.ok(await p.getByRole('dialog').getByRole('button', { name: /^Mandar a/ }).isDisabled());
  await p.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await call('PUT', '/secuencias/config', { activo: true, usuarios: [vale.id] });
  await p.reload();
  await p.getByRole('button', { name: 'Revisar y programar' }).click();
  const d = p.getByRole('dialog');
  await d.getByText('Elegir día y hora').click();
  await d.getByText(/Tarda unos 5 minutos/).waitFor();
  await foto(p, '3-revisar');
  await d.getByRole('button', { name: /^Programar para \d personas$/ }).click();
  await p.getByRole('button', { name: 'Pausar' }).click();
  await p.getByText(/Pausada antes de empezar/).waitFor();
  await p.getByRole('button', { name: 'Volver a borrador' }).click();
  await p.getByRole('button', { name: 'Revisar y programar' }).waitFor();
  assert.deepEqual(p.errores, []);
  await p.close();

  // En el celular no se desborda.
  const m = await abrir(vale, `/secuencias/${guardada}`, { width: 390, height: 844 });
  await m.getByRole('button', { name: 'Abrir la versión completa' }).click();
  await m.getByRole('button', { name: 'Revisar y programar' }).waitFor();
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'desborda');
  await foto(m, '5-celular');
  await m.close();
});

test('secuencias: sumar desde Contactos, configurar y quién no la ve', opciones, async () => {
  const u = await usuario('Olga Ejemplo', 'olga');
  for (let i = 0; i < 2; i++) await call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: `Suma${i}`, lastname: RUN, email: `s${i}.${RUN}@ejemplo.com`, owner_id: u.id } });
  const p = await abrir(u, '/contacts');
  await p.getByLabel(`Seleccionar Suma0 ${RUN}`).check();
  await p.getByLabel(`Seleccionar Suma1 ${RUN}`).check();
  await p.getByRole('button', { name: 'Sumar a una secuencia' }).click();
  await p.getByRole('dialog').getByLabel('Nombre').fill('Desde contactos');
  await p.getByRole('dialog').getByRole('button', { name: 'Sumar', exact: true }).click();
  await p.waitForURL('**/secuencias/*');
  await p.getByRole('link', { name: `Suma0 ${RUN}` }).waitFor();
  assert.deepEqual(p.errores, []);
  await p.close();

  const a = await abrir(null, '/secuencias');
  await a.getByRole('link', { name: 'Desde contactos' }).first().waitFor();
  await foto(a, '4-lista');
  await a.getByRole('button', { name: 'Configurar envíos' }).click();
  await a.getByRole('dialog').getByLabel('Olga Ejemplo').first().waitFor();
  await foto(a, '6-configurar');
  assert.deepEqual(a.errores, []);
  await a.close();

  const prod = await abrir(await usuario('Pablo Ejemplo', 'pablo', { profile: 'produccion' }), '/orders');
  await prod.locator('.sidebar .nav-link').first().waitFor();
  assert.equal(await prod.locator('a[href="/secuencias"]').count(), 0);
  await prod.close();
});

test('secuencias: en «Ver como» se ve el mail, y una vista vieja conserva su filtro de propietario', opciones, async () => {
  const u = await usuario('Vista Ejemplo', 'vista'), otra = await usuario('Otra Ejemplo', 'otra');
  const contacto = (nombre, de) => call('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: nombre, lastname: RUN, email: `${nombre}.${RUN}@ejemplo.com`, owner_id: de.id } });
  await contacto('Propio', u); await contacto('Ajeno', otra);
  const s = await call('POST', '/secuencias', { nombre: `Mirada ${RUN}`, asunto: 'Hola', texto: 'Hola {{nombre}}, texto de prueba' }, como(u));

  // Mirando como otra persona no se cambia nada, pero el mail se ve.
  const v = await abrir(null, `/secuencias/${s.id}`, undefined, { 'x-ver-como': String(u.id) });
  await v.frameLocator('iframe[title="El mail como llega"]').getByText('texto de prueba').waitFor();
  assert.equal((await fetch(`${CRM}/api/secuencias/${s.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-ver-como': String(u.id) }, body: '{"nombre":"no"}' })).status, 403);
  await v.close();

  // Las vistas viejas guardaban un solo propietario (`owner`), no la lista (`owners`).
  const vista = await call('POST', '/views/contact', { name: `Vieja ${RUN}`, shared: 0, config: { q: RUN, groups: [], columns: ['email'], sort: 'hs_lastmodifieddate', dir: 'desc', owner: String(u.id) } });
  const l = await abrir(null, `/contacts?v=${vista.id}`);
  await l.getByText(`Propio ${RUN}`).first().waitFor();
  assert.equal(await l.getByText(`Ajeno ${RUN}`).count(), 0, 'en la lista, solo los de esa persona');
  await l.close();
  const mia = await call('POST', '/secuencias', { nombre: `Con vista ${RUN}` });
  const a = await abrir(null, `/secuencias/${mia.id}`);
  await a.getByRole('button', { name: 'Agregar contactos' }).click();
  const pedido = a.waitForRequest((r) => r.method() === 'POST' && /\/secuencias\/\d+\/contactos$/.test(r.url()));
  await a.getByRole('dialog').getByText('Los de una vista de Contactos').click();
  await a.getByRole('combobox', { name: 'Vista de Contactos' }).click();
  await a.getByRole('option', { name: `Vieja ${RUN}` }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Agregar', exact: true }).click();
  assert.deepEqual((await pedido).postDataJSON().filtro.groups.flat().filter((f) => f.prop === 'owner_id').map((f) => f.values ?? [f.value]).flat().map(String), [String(u.id)]);
  assert.deepEqual(a.errores, []);
  await a.close();
});
