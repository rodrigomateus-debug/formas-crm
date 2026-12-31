// Pantalla de las cotizaciones de formas.shop: la tarjeta del negocio (elegir qué opciones son el monto, abrir el PDF, pasar de etapa), las que
// llegaron sin negocio y la conexión en Configuración. Con CAPTURAS=<carpeta> guarda las imágenes. Datos inventados.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CAPTURAS = process.env.CAPTURAS;
const NEG = `Café del Puerto - Botellas${CAPTURAS ? '' : ` ${RUN}`}`;
const EMP = `Café del Puerto${CAPTURAS ? '' : ` ${RUN}`}`;
let browser;
try { browser = await chromium.launch(); } catch (e) { if (process.env.CI) throw e; }
after(() => browser?.close());
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(`${CRM}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};

test('cotizaciones de formas.shop en la pantalla', browser ? {} : { skip: 'sin Chromium' }, async () => {
  const mail = `carla.${RUN}@formas.ar`;
  const api = (m, p, b, u = mail) => call(m, `/api${p}`, b, u ? { 'x-dev-user': u } : {});
  await api('POST', '/users', { email: mail, name: 'Carla Ríos', profile: 'comercial', role: 'member' }, null);
  const { clave } = await api('POST', '/stp/claves', { nombre: 'formas.shop' }, null);
  const manda = (b) => call('POST', '/hooks/stp/cotizaciones', { comercial: mail, link: 'https://formas.shop/app/order-cotization/detail/1', ...b }, { authorization: `Bearer ${clave}` });
  const emp = await api('POST', '/records/company', { props: { name: EMP } });
  const neg = await api('POST', '/records/deal', { props: { dealname: NEG }, associations: [emp.id] });
  const botella = (cant) => [{ nombre: 'Botella térmica 500 ml', opciones: cant.map((c, i) => ({ cantidad: c, precio_unitario: 9800 - i * 700 })) }, { nombre: 'Cuaderno A5 tapa dura', opciones: [{ cantidad: 50, precio_unitario: 4200 }] }];
  await manda({ id: `${RUN}-a`, numero: '2481', negocio: neg.id, cliente: 'Café del Puerto', productos: botella([50, 100]) });
  await manda({ id: `${RUN}-a`, numero: '2481', negocio: neg.id, cliente: 'Café del Puerto', productos: botella([30, 100, 200]) });
  await fetch(`${CRM}/hooks/stp/cotizaciones/${RUN}-a/pdf`, { method: 'POST', headers: { authorization: `Bearer ${clave}`, 'content-type': 'application/pdf' }, body: '%PDF-1.4 inventado' });
  await manda({ id: `${RUN}-a2`, numero: '2477', negocio: neg.id, cliente: 'Café del Puerto', productos: [{ nombre: 'Taza enlozada', opciones: [{ cantidad: 100, precio_unitario: 6300 }] }] });
  await manda({ id: `${RUN}-b`, numero: '2490', cliente: 'Estudio Los Álamos', productos: [{ nombre: 'Mochila urbana', opciones: [{ cantidad: 40, precio_unitario: 21500 }] }] });
  await manda({ id: `${RUN}-c`, numero: '2493', cliente: 'Transportes Río Claro', productos: botella([100]) });
  await manda({ id: `${RUN}-e`, numero: '2497', cliente: `${EMP} S.R.L.`, productos: botella([100]) });
  await manda({ id: `${RUN}-d`, numero: '2495', comercial: `tienda.${RUN}@formas.ar`, productos: botella([100]) });

  const abrir = async (user) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: CAPTURAS ? 2 : 1, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    p.errores = [];
    p.on('pageerror', (e) => p.errores.push(e.message));
    return p;
  };
  const foto = async (p, nombre) => { if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); };

  const p = await abrir(mail);
  await p.goto(`${CRM}/deals/${neg.id}`);
  const card = p.locator('.assoc-card', { hasText: 'N° 2481' });
  await card.getByText('N° 2481').waitFor();
  assert.match(await card.innerText(), /Beta[\s\S]*versión 2[\s\S]*4 opciones\s*\$\s210\.000 a \$\s1\.680\.000/);
  await card.getByRole('button', { name: 'Mostrar opciones' }).click();
  await card.getByText('Cuaderno A5 tapa dura').waitFor();
  await card.getByRole('checkbox', { name: /^100 u\./ }).check();
  await card.getByRole('checkbox', { name: /^50 u\./ }).check();
  assert.match(await card.innerText(), /Suma de lo marcado\s*\$\s1\.120\.000/);
  assert.match(await card.getByRole('link', { name: 'PDF', exact: true }).first().getAttribute('href'), /^\/api\/cotizaciones\/pdf\/\d+$/);
  await card.scrollIntoViewIfNeeded();
  await foto(p, '1-negocio');
  await card.getByRole('button', { name: 'Usar como monto' }).click();
  await card.getByText('Monto elegido').waitFor();
  assert.equal((await api('GET', `/records/deal/${neg.id}`)).record.props.amount, 1120000);
  await foto(p, '1b-monto-elegido');
  // En el celular: entra a lo ancho y se elige con el dedo.
  const m = await abrir(mail);
  await m.setViewportSize({ width: 390, height: 844 });
  await m.goto(`${CRM}/deals/${neg.id}`);
  const cm = m.locator('.cot-movil', { hasText: 'N° 2481' });
  await cm.getByText('N° 2481').waitFor();
  await cm.getByRole('button', { name: 'Mostrar opciones' }).click();
  await cm.getByRole('checkbox', { name: /^200 u\./ }).check();
  assert.ok(await cm.evaluate((e) => e.scrollWidth <= e.clientWidth), 'nada se sale de la tarjeta');
  if (CAPTURAS) await cm.screenshot({ path: `${CAPTURAS}/4-celular.png` });
  assert.deepEqual(m.errores, []);
  await m.context().close();
  const etapa = card.getByRole('button', { name: /^Pasar a/ });
  if (await etapa.count()) {
    await etapa.click();
    await p.getByText(/^Pasó a «/).waitFor();
    await etapa.waitFor({ state: 'detached' });
  }

  // En el Inicio, en compu y celular: cuántas esperan y la misma ventana.
  await p.goto(CRM);
  await p.getByRole('heading', { name: /^3 cotizaciones sin negocio/ }).waitFor();
  if (CAPTURAS) await p.waitForTimeout(800);
  await foto(p, '5-inicio');
  const h = await abrir(mail);
  await h.setViewportSize({ width: 390, height: 844 });
  await h.goto(CRM);
  await h.getByRole('heading', { name: /^3 cotizaciones sin negocio/ }).waitFor();
  if (CAPTURAS) await h.waitForTimeout(800);
  await foto(h, '6-inicio-celular');
  await h.getByRole('button', { name: 'Elegir o crear negocio' }).click();
  await h.getByRole('dialog', { name: 'Cotizaciones sin negocio' }).getByText('N° 2493').waitFor();
  assert.ok(await h.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'entra a lo ancho');
  if (CAPTURAS) await h.waitForTimeout(400);
  await foto(h, '7-ventana-celular');
  // La lista de Negocios del celular también: ahí lleva la campanita.
  await h.goto(`${CRM}/deals?cotizaciones=1`);
  await h.getByRole('dialog', { name: 'Cotizaciones sin negocio' }).getByText('N° 2493').waitFor();
  assert.deepEqual(h.errores, []);
  await h.context().close();

  // Sin negocio: desde el aviso se abre la ventana; se elige uno y se crea otro.
  await p.goto(`${CRM}/deals?cotizaciones=1`);
  const v = p.getByRole('dialog', { name: 'Cotizaciones sin negocio' });
  await v.getByText('N° 2493').waitFor();
  assert.ok(!(await v.innerText()).includes('2495'), 'la de un mail sin persona no es de ella');
  if (CAPTURAS) await p.waitForTimeout(400);
  await foto(p, '2-sin-negocio');
  const fila = (n) => v.locator('.cot-sin', { hasText: n });
  await fila('2493').getByRole('button', { name: 'Elegir negocio' }).click();
  await fila('2493').getByPlaceholder('Buscar negocio…').fill(NEG);
  await fila('2493').locator('.picker-opt', { hasText: NEG }).first().click();
  await v.getByText('N° 2493').waitFor({ state: 'detached' });
  await fila('2490').getByRole('button', { name: 'Crear negocio' }).click();
  await p.getByText('Asociar con', { exact: true }).waitFor();
  assert.ok(await p.locator('input').evaluateAll((xs) => xs.some((x) => x.value === 'Estudio Los Álamos - Mochila urbana')), 'el nombre viene cargado');
  await p.getByRole('dialog').getByRole('button', { name: 'Crear', exact: true }).click();
  await v.getByText('N° 2490').waitFor({ state: 'detached' });
  const nuevo = (await api('GET', '/records/deal?q=Estudio%20Los%20%C3%81lamos')).results[0];
  assert.equal((await api('GET', `/cotizaciones?negocio=${nuevo.id}`)).cotizaciones[0]?.numero, '2490', 'la cotización quedó en el negocio nuevo');
  assert.equal(nuevo.props.amount ?? null, null, 'el monto no se carga solo');
  // Con la empresa ya cargada y un negocio abierto de ella: viene asociada y ofrece usar el que está.
  await fila('2497').getByRole('button', { name: 'Crear negocio' }).click();
  await p.getByText('Ya hay un negocio abierto que puede ser este').waitFor();
  await p.locator('.create-assoc-item', { hasText: EMP }).waitFor();
  if (CAPTURAS) await p.waitForTimeout(400);
  await foto(p, '8-crear-negocio');
  await p.getByRole('button', { name: 'Usar este' }).click();
  await v.getByText('N° 2497').waitFor({ state: 'detached' });
  assert.equal((await api('GET', `/cotizaciones?negocio=${neg.id}`)).cotizaciones.length, 4);
  assert.deepEqual(p.errores, []);

  const prueba = (await api('POST', '/stp/claves', { prueba: true }, null)).clave;
  for (const link of ['https://formas.shop/app/order-cotization/detail/9', 'http://otra.com']) {
    await call('POST', '/hooks/stp/cotizaciones', { id: `${RUN}-p`, comercial: mail, negocio: 900000001, cliente: 'Café del Puerto S.R.L.', link, productos: botella([30, 100]) }, { authorization: `Bearer ${prueba}` });
  }
  // Con la de verdad: una que sigue sin entrar (dos intentos), un PDF suelto y una que después entró bien.
  const rech = { id: `${RUN}-r`, numero: '2501', cliente: 'Café del Puerto', productos: botella([100]) };
  for (const estado of ['pedido', 'pedido']) await manda({ ...rech, estado });
  await fetch(`${CRM}/hooks/stp/cotizaciones/${RUN}-suelto/pdf`, { method: 'POST', headers: { authorization: `Bearer ${clave}`, 'content-type': 'application/pdf' }, body: '%PDF-1.4 inventado' });
  await manda({ ...rech, id: `${RUN}-r2`, numero: '2502', link: 'http://otra.com' });
  await manda({ ...rech, id: `${RUN}-r2`, numero: '2502' });
  const a = await abrir(null);
  await a.goto(`${CRM}/settings?tab=integrations`);
  const cfg = a.locator('.panel', { hasText: 'La tienda le pide al Hub' }).last();
  await cfg.getByText(`tienda.${RUN}@formas.ar`).waitFor();
  const rechazada = cfg.locator('.cot-clave', { hasText: 'Cotización N° 2501' }).first();
  await rechazada.waitFor();
  assert.match(await rechazada.innerText(), /2 veces[\s\S]*vigente o anulada[\s\S]*No entra hasta que se corrija/);
  await cfg.getByText(`PDF de la cotización N° ${RUN}-suelto`).waitFor();
  assert.equal(await cfg.getByText('Cotización N° 2502').isVisible(), false, 'la que entró queda plegada');
  await cfg.getByText(/después de un rechazo/).click();
  await cfg.getByText('Cotización N° 2502').first().waitFor();
  assert.match(await cfg.innerText(), /Entró bien después/);
  const envios = cfg.locator('.cot-envio', { hasText: 'Lo que contestó el Hub' });
  await envios.nth(1).waitFor();
  assert.match(await envios.nth(0).innerText(), /Cotización · .* · con error \(400\)/);
  assert.match(await envios.nth(1).innerText(), /recibido bien/);
  await envios.nth(0).locator('summary').click();
  await envios.nth(0).getByText('"campo": "link"').waitFor();
  await cfg.scrollIntoViewIfNeeded();
  if (CAPTURAS) await cfg.screenshot({ path: `${CAPTURAS}/3-configuracion.png` });
  await a.setViewportSize({ width: 390, height: 844 });
  assert.ok(await cfg.evaluate((x) => x.scrollWidth <= x.clientWidth + 1), 'entra en el celular');
  if (CAPTURAS) await cfg.screenshot({ path: `${CAPTURAS}/4-configuracion-celular.png` });
  await cfg.getByRole('button', { name: 'Crear clave de prueba' }).click();
  await cfg.getByText(/^fstp_prueba_/).waitFor();
  assert.deepEqual(a.errores, []);
});
