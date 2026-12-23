// Prueba de PANTALLA de las acciones de cada artículo en la tabla de Producción (Rodrigo 22/12/2026: «que se vean ahí
// únicamente cuando pasás el mouse arriba», a la derecha del nombre). Con datos inventados controla que:
// - sin el mouse no se ven y al pasarlo aparecen en un solo renglón, sin tapar el nombre ni la columna de al lado y sin que
//   la fila cambie de alto; con la tabla corrida al costado o sin la columna «Creado», quedan dentro de la celda del nombre;
// - se llega con el teclado; en una tablet (sin mouse) están siempre a la vista;
// - la nota cargada se ve siempre; las ventanas se abren aunque el mouse salga de la fila;
// - quien no edita Producción ve las mismas de antes (reportar un problema) y ninguna otra;
// - la fila del PDV no repite la unidad con palabras (la dice el ícono) y subartículos y productos van más adentro que el PDV.
// - ninguna fila pasa de dos renglones: en un producto con talles van el logo y después los talles, con «+N» si no entran.
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const CONFIRMADO = '4b27b500-f031-4927-9811-68a0b525cbae';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

let como = null;
async function call(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(como ? { 'x-dev-user': como } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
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

test('Producción: las acciones del artículo, a la derecha del nombre y solo al pasar el mouse', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(async () => { como = null; await call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }); });
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const vende = (await call('POST', '/users', { email: `vende.ac.${RUN}@formas.ar`, name: `Vende ${RUN}`, role: 'member', profile: 'comercial' })).data;
  const logi = (await call('POST', '/users', { email: `logi.ac.${RUN}@formas.ar`, name: `Logi ${RUN}`, role: 'member', perfiles: ['logistica'] })).data;
  const npdv = String(70000 + Math.floor(Math.random() * 9000));
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Acciones ${RUN}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE',
    cliente_clickup: `Cliente ${RUN}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15', owner_id: vende.id } })).data;
  const largo = `Porta tarjetas de crédito con billetera y cierre reforzado ${RUN}`;
  sql(`UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTAFP - ${npdv}') WHERE id = ${ped.id};
    INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, 0, 'POR${RUN}', '${largo}', 10), (${ped.id}, 1, 'BOT${RUN}', 'Botella ${RUN}', 20);
    INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999);
    INSERT OR IGNORE INTO produccion_opciones (campo, option_id, nombre, orden) VALUES ('impresor', 'imp-ac-${RUN}', 'Imprenta ${RUN}', 99)`);
  await call('POST', '/integrations/clickup/sync', {});
  const arts = async () => (await call('GET', '/produccion?unidades=CORPORATE')).data.pdvs.find((x) => x.npdv === npdv).articulos;
  const [porta, botella] = ['Porta', 'Botella'].map((n) => (x) => x.nombre.startsWith(n));
  const a = (await arts()).find(porta), b = (await arts()).find(botella);
  assert.equal((await call('POST', `/produccion/${a.task_id}/piezas`, { nombre: `Pieza ${RUN}` })).status, 200);
  assert.equal((await call('PATCH', `/produccion/${a.task_id}`, { campo: 'impresor', valor: `imp-ac-${RUN}` })).status, 200);
  sql(`UPDATE produccion SET url = 'https://app.clickup.com/t/${RUN}' WHERE task_id = '${a.task_id}'`);
  const nota = await call('POST', `/productos/sku/${encodeURIComponent(b.sku)}/notas`, { texto: 'La tinta se corre', tipo: 'serigrafia', gravedad: 'ojo' });
  assert.ok(nota.status < 300, JSON.stringify(nota.data));

  const abrir = async (extra = {}, ocultas) => {
    const c = await navegador.newContext({ viewport: { width: 1366, height: 720 }, ...extra });
    t.after(() => c.close());
    if (ocultas) await c.addInitScript((o) => { localStorage.setItem('prod.creado-visible', '1'); localStorage.setItem('produccion:pref', JSON.stringify({ ocultas: o })); }, ocultas);
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await p.goto(`${CRM}/produccion`);
    await p.getByLabel('Buscar', { exact: true }).fill(RUN);
    await p.locator('tr.prod-art', { hasText: `Botella ${RUN}` }).waitFor();
    // Hasta que la búsqueda dejó solo este PDV: si no, la fila se corre abajo del mouse.
    await p.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 1);
    await p.mouse.move(2, 2);
    return p;
  };
  const fila = (p, n) => p.locator('tr.prod-art', { hasText: n }).first();
  const caja = (p, n) => fila(p, n).evaluate((tr) => {
    const r = (x) => { const q = x.getBoundingClientRect(); return { x: q.left, der: q.right, y: q.top, alto: q.height }; };
    const acc = tr.querySelector('.prod-art-acc'), td = tr.querySelector('.prod-nombre');
    return { opacidad: getComputedStyle(acc).opacity, fondo: getComputedStyle(acc).backgroundColor, fondoTd: getComputedStyle(td).backgroundColor, alto: tr.offsetHeight,
      acc: r(acc), td: r(td), creado: td.nextElementSibling && r(td.nextElementSibling), foto: r(tr.querySelector('.prod-foto')), botones: [...acc.children].map((x) => ({ ...r(x), t: x.getAttribute('aria-label') })) };
  });
  const encima = async (p, n) => { await fila(p, n).locator('.prod-art-txt > .ellipsis').hover(); return caja(p, n); };

  // 1) Sin el mouse no se ven; al pasarlo, todas en un renglón sobre la celda vacía de «Creado».
  const p = await abrir();
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  const quieta = await caja(p, largo);
  assert.equal(quieta.opacidad, '0');
  const con = await encima(p, largo);
  assert.equal(con.opacidad, '1');
  assert.equal(con.alto, quieta.alto, 'la fila no cambia de alto');
  assert.deepEqual(con.botones.map((x) => x.t.replace(largo, 'X')), ['Agregar un subartículo a X', 'Agregar una nota de X', 'Mail al impresor de X', 'Reportar un problema con X', 'Abrir X en ClickUp']);
  assert.equal(new Set(con.botones.map((x) => x.y)).size, 1, 'en un solo renglón');
  assert.ok(con.acc.x >= con.td.der - 1 && con.acc.der <= con.creado.der + 1, `entran en la celda de «Creado»: ${JSON.stringify(con)}`);
  assert.equal((await caja(p, `Botella ${RUN}`)).opacidad, '0', 'solo las de la fila del mouse');
  await fila(p, `Botella ${RUN}`).locator('.nota-prod-chip').waitFor();
  assert.deepEqual((await caja(p, `Pieza ${RUN}`)).botones.map((x) => x.t.split(' ')[0]), ['Editar', 'Boceto', 'Reportar']);

  // 2) La sangría: el PDV, el producto y, más adentro, el subartículo. Y la unidad, solo con el ícono.
  const pdv = p.locator('tr.prod-pdv', { hasText: npdv });
  const num = await pdv.locator('.prod-pdv-num').boundingBox();
  const sub = await caja(p, `Pieza ${RUN}`);
  assert.ok(con.foto.x >= num.x + 20 && sub.foto.x >= con.foto.x + 40, `sangría: ${num.x} ${con.foto.x} ${sub.foto.x}`);
  assert.equal(await pdv.locator('img.unidad-circulo').getAttribute('title'), 'Corporate');
  assert.doesNotMatch(await pdv.locator('.prod-nombre').innerText(), /Corporate/i);

  // El estado del PDV, en gris y sin fondo (el color es de los estados de los productos); en Pedidos sigue con color.
  const pinta = (l) => l.first().evaluate((x) => { const c = getComputedStyle(x), i = getComputedStyle(x.querySelector('.etapa-ic')); return { fondo: c.backgroundColor, color: c.color, icono: i.color, peso: c.fontWeight }; });
  const enProd = await pinta(pdv.locator('.etapa'));
  assert.equal(enProd.fondo, 'rgba(0, 0, 0, 0)');
  assert.equal(enProd.icono, enProd.color);
  assert.equal(enProd.peso, '600');
  const pedidos = await p.context().newPage();
  await pedidos.goto(`${CRM}/orders`);
  await pedidos.locator('.etapa').first().waitFor();
  assert.notEqual((await pinta(pedidos.locator('.etapa'))).fondo, 'rgba(0, 0, 0, 0)', 'en Pedidos, con color');
  await pedidos.close();

  // El mail al impresor abre la ventana para revisarlo: sin fecha de retiro dice qué falta y no se puede enviar; con ella, sí.
  const sobre = async () => { await encima(p, largo); await fila(p, largo).getByRole('button', { name: /^Mail al impresor/ }).click(); return p.getByRole('dialog', { name: /^Mail al impresor/ }); };
  let mail = await sobre();
  await mail.getByText(/falta esta fecha/).waitFor();
  assert.equal(await mail.getByRole('button', { name: 'Enviar mail' }).count(), 0);
  // La fecha se carga ahí mismo y sigue al mail, sin cerrar la ventana.
  assert.equal(await mail.getByRole('button', { name: 'Guardar y seguir' }).isDisabled(), true);
  await mail.getByRole('button', { name: /^Lo retiramos de/ }).click();
  await p.locator('.cal-pop button:not([disabled])', { hasText: /^28$/ }).last().click();
  await mail.getByRole('button', { name: 'Guardar y seguir' }).click();
  await mail.getByLabel('Asunto').waitFor();
  assert.match(await mail.getByLabel('Asunto').inputValue(), new RegExp(`^PDV - ${npdv}- 10 Porta tarjetas$`));
  await mail.getByRole('textbox', { name: 'Para', exact: true }).fill('imprenta@ejemplo.com');
  // Sin boceto ni logo pregunta cómo va. «Con» abre de dónde elegirlo; «Sin», el texto deja de nombrarlo y ya se puede enviar.
  const enviar = mail.getByRole('button', { name: 'Enviar mail' }), texto = () => mail.getByLabel('Texto').inputValue();
  assert.equal(await enviar.isDisabled(), true, 'hay que contestar');
  await mail.getByRole('button', { name: 'Con boceto y logo' }).click();
  await mail.getByRole('button', { name: 'Subir boceto' }).waitFor();
  assert.equal(await enviar.isDisabled(), true, 'falta elegirlos');
  await mail.getByRole('group', { name: /^Boceto de / }).getByRole('button', { name: 'No mandar' }).click();
  assert.match(await texto(), /Comparto logo para aplicación en 10 Porta tarjetas\./);
  await mail.getByRole('group', { name: /^Logo de / }).getByRole('button', { name: 'No mandar' }).click();
  assert.match(await texto(), /Les encargamos la aplicación en 10 Porta tarjetas\./);
  assert.equal(await enviar.isEnabled(), true);
  // Lo escrito a mano queda si se cierra sin enviar.
  await mail.getByLabel('Texto').fill(`${await texto()}\nOjo con el color.`);
  await mail.getByRole('button', { name: 'Cancelar' }).click();
  mail = await sobre();
  assert.match(await mail.getByLabel('Texto').inputValue(), /Comparto logo y bocetos[^]*Ojo con el color\.$/);
  await mail.getByRole('button', { name: 'Volver al original' }).click();
  assert.doesNotMatch(await mail.getByLabel('Texto').inputValue(), /Ojo/);
  await mail.getByRole('button', { name: 'Cancelar' }).click();

  // 3) La ventana se abre con el mouse afuera de la fila y no abre la vista previa del pedido.
  await encima(p, largo);
  await fila(p, largo).getByRole('button', { name: /^Reportar un problema/ }).click();
  const nc = p.getByRole('dialog').first();
  await nc.waitFor();
  await p.mouse.move(2, 2);
  assert.ok(await nc.evaluate((d) => { const r = d.getBoundingClientRect(); return d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 20)) && !d.closest('table'); }), 'la ventana queda arriba de todo');
  await p.keyboard.press('Escape');

  // 4) Elegida para editar en lote: el fondo de las acciones es el de la fila.
  await fila(p, largo).locator('input[type=checkbox]').check();
  // 5) Con la tabla corrida al costado: dentro de la celda del nombre, sin tapar otras columnas.
  await p.locator('.prod-wrap').evaluate((w) => { w.scrollLeft = 260; });
  await p.locator('.prod-wrap[data-corrida]').waitFor();
  const corrida = await encima(p, largo);
  assert.ok(corrida.acc.x > corrida.td.x && corrida.acc.der <= corrida.td.der + 1, JSON.stringify(corrida));
  assert.equal(corrida.fondo, corrida.fondoTd);
  assert.notEqual(corrida.fondo, 'rgba(0, 0, 0, 0)');

  // 6) Con el teclado: Tab hasta un botón las muestra.
  const teclado = await abrir();
  await fila(teclado, largo).locator('a.prod-foto, button, input').first().focus();
  for (let i = 0; i < 8 && (await caja(teclado, largo)).opacidad !== '1'; i++) await teclado.keyboard.press('Tab');
  assert.equal((await caja(teclado, largo)).opacidad, '1');

  // 7) Sin la columna «Creado»: también dentro de la celda del nombre.
  const sin = await abrir({}, ['creado']);
  assert.equal(await sin.locator('table.con-creado').count(), 0);
  const s = await encima(sin, largo);
  assert.ok(s.opacidad === '1' && s.acc.der <= s.td.der + 1, JSON.stringify(s));

  // 8) En una tablet (sin mouse), siempre a la vista y debajo del nombre.
  const tablet = await abrir({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  const tab = await caja(tablet, largo);
  assert.equal(tab.opacidad, '1');
  assert.ok(tab.acc.der <= tab.td.der && tab.botones.length === 5, JSON.stringify(tab));
  assert.deepEqual(errores, []);

  // 9) Quien no edita Producción: solo lo que ya podía hacer.
  const mira = await abrir({ extraHTTPHeaders: { 'x-dev-user': logi.email } });
  assert.deepEqual((await caja(mira, largo)).botones.map((x) => x.t.split(' ')[0]), ['Reportar', 'Abrir']);
});

// Rodrigo 22/12/2026: «que no haya más de 2 renglones, en este caso poné los talles después del valor del logo».
test('Producción: ninguna fila pasa de dos renglones; el logo, después los talles y «+N» si no entran', opciones, async (t) => {
  const antes = (await call('GET', '/produccion/config')).data;
  t.after(() => call('PUT', '/produccion/config', { replica_clickup: antes.replica_clickup, unidades: antes.unidades }));
  assert.equal((await call('PUT', '/produccion/config', { replica_clickup: false })).status, 200);
  const npdv = String(60000 + Math.floor(Math.random() * 9000)), marca = `TL${RUN}`.toUpperCase();
  const ped = (await call('POST', '/records/order', { props: { hs_order_name: `PDV ${npdv} · Talles ${marca}`, pdv_finnegans: npdv, unidad_de_negocio: 'CORPORATE',
    cliente_clickup: `Cliente ${marca}`, hs_pipeline_stage: CONFIRMADO, fecha_de_entrega: '2027-01-15' } })).data;
  const TALLES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];
  // [nombre, sku, talles, valor del logo]
  const prods = [['Pantalon', 'PAN', TALLES, 1603.33], ['Chaleco', 'CHA', ['S', 'M'], 1500], ['Chomba', 'CHO', ['S', 'M', 'L'], null]];
  let q = `UPDATE records SET props = json_set(props, '$.pedido_finnegans', 'PEDVTASTP - ${npdv}') WHERE id = ${ped.id};`, i = 0;
  for (const [nombre, sku, talles, logo] of prods) for (const x of talles) {
    const code = `ZZ_ST_RM_${sku}${marca}_M_NE_${x}`;
    q += `INSERT INTO line_items (record_id, position, code, name, quantity) VALUES (${ped.id}, ${i}, '${code}', '${nombre} ${marca} Talle ${x}', 118);`;
    if (logo) q += `INSERT INTO stp_costos_logo (pedido, pos, sku, nombre, cantidad, logo, setup, fuente) VALUES ('PEDVTASTP - ${npdv}', ${i}, '${code}', '${nombre}', 118, ${logo}, 0, 'costos');`;
    i++;
  }
  sql(`${q} INSERT INTO line_item_sync (record_id, fetched_at, error, source, talles_v) VALUES (${ped.id}, '2999-01-01T00:00:00Z', NULL, 'finnegans', 999);`);
  await call('POST', '/integrations/clickup/sync', {});

  const abrir = async (extra) => {
    const c = await navegador.newContext({ viewport: { width: 1366, height: 720 }, ...extra });
    t.after(() => c.close());
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await p.goto(`${CRM}/produccion`);
    await p.getByLabel('Buscar', { exact: true }).fill(marca);
    await p.waitForFunction(() => document.querySelectorAll('tr.prod-pdv').length === 1 && document.querySelectorAll('tr.prod-art-grupo').length === 3);
    return p;
  };
  // Lo que se ve de una fila: cuántos renglones hay abajo del nombre, en qué orden y si algo se corta contra el borde.
  const ver = (p, n) => p.locator('tr.prod-art-grupo', { hasText: n }).evaluate((tr) => {
    const r = (x) => x.getBoundingClientRect(), nom = r(tr.querySelector('.prod-art-txt > .ellipsis')), logo = tr.querySelector('.prod-costo-logo'), en = tr.querySelector('.prod-talles.en-linea');
    const pills = [...en.querySelectorAll(':scope > .prod-talle')].filter((x) => getComputedStyle(x).visibility !== 'hidden'), mas = en.querySelector('.oc-mas');
    const abajo = [...(logo ? [logo] : []), ...pills, ...(mas ? [mas] : []), ...(matchMedia('(hover: none) and (min-width: 701px)').matches ? tr.querySelectorAll('.prod-art-acc > *') : [])].map(r);
    const medio = abajo.map((x) => x.top + x.height / 2);
    return { alto: tr.offsetHeight, unRenglon: Math.max(...medio) - Math.min(...medio) < 6 && Math.min(...medio) > nom.bottom - 2,
      enOrden: abajo.every((x, k) => !k || x.left >= abajo[k - 1].right - 1), entra: Math.max(...[...pills, ...(mas ? [mas] : [])].map((x) => r(x).right)) <= r(en).right + 1,
      logo: !!logo, pills: pills.length, mas: mas?.textContent ?? null };
  });

  for (const [donde, extra] of [['compu', {}], ['tablet', { viewport: { width: 820, height: 1100 }, hasTouch: true, isMobile: true }], ['angosta', { viewport: { width: 600, height: 900 }, hasTouch: true, isMobile: true }]]) {
    const p = await abrir(extra);
    const muchos = await ver(p, 'Pantalon'), pocos = await ver(p, 'Chaleco'), sinLogo = await ver(p, 'Chomba');
    for (const [n, x] of Object.entries({ muchos, pocos, sinLogo })) assert.ok(x.unRenglon && x.enOrden && x.entra && x.alto <= 48, `${donde}, ${n}: ${JSON.stringify(x)}`);
    assert.ok(muchos.logo && (donde === 'angosta' || muchos.pills >= 1) && muchos.mas === `+${9 - muchos.pills}`, `${donde}: ${JSON.stringify(muchos)}`);
    assert.deepEqual([sinLogo.logo, sinLogo.pills, sinLogo.mas], [false, 3, null], donde);
    assert.deepEqual([pocos.logo, pocos.pills, pocos.mas], donde === 'angosta' ? [true, 0, '+2'] : [true, 2, null], donde);

    // El «+N» abre todos los talles con su estado, sin abrir la vista previa del pedido ni la rama.
    const mas = p.locator('tr.prod-art-grupo', { hasText: 'Pantalon' }).locator('.oc-mas');
    await mas.click();
    const globo = p.getByRole('dialog', { name: '9 talles' });
    await globo.waitFor();
    assert.deepEqual(await globo.locator('.prod-talle b').allInnerTexts(), TALLES);
    assert.match(await globo.innerText(), /Pedido confirmado/i);
    assert.equal(await p.getByRole('dialog').count(), 1);
    await p.keyboard.press('Escape');
    await globo.waitFor({ state: 'detached' });
  }

  // Con la tabla corrida al costado, la acción aparece sobre el nombre y el «+N» se sigue pudiendo tocar.
  const p = await abrir();
  await p.locator('.prod-wrap').evaluate((w) => { w.scrollLeft = 260; });
  await p.locator('.prod-wrap[data-corrida]').waitFor();
  const mas = p.locator('tr.prod-art-grupo', { hasText: 'Pantalon' }).locator('.oc-mas');
  await mas.hover();
  assert.ok(await mas.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), 'nada tapa el «+N»');
});
