// La tarjeta «Referidos» de la ficha: quién recomendó a quién, con el nombre del negocio; los que solo dicen origen
// «Referido» van en un renglón que se abre, y «Agregar referido» se lee entero (30/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const FOTOS = process.env.CAPTURAS_DIR ?? '';   // si se pasa, guarda capturas ahí
const cola = FOTOS ? '' : ` ${RUN}`;            // en las capturas, nombres limpios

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

test('Referidos: sin renglones de «Sin dato», con el nombre de cada negocio y el botón entero', opciones, async (t) => {
  t.after(() => navegador?.close());
  const emp = await api('POST', '/records/company', { props: { name: `Comercial Ejemplo del Sur${cola}` } });
  const otra = await api('POST', '/records/company', { props: { name: `Papelera Ejemplo${cola}` } });
  const vacia = await api('POST', '/records/company', { props: { name: `Sin Referidos Ejemplo${cola}` } });
  const mudos = [];
  for (const [i, n] of ['Agendas 2026', 'Botellas térmicas para el equipo de ventas y la fuerza comercial del interior', 'Mochilas', 'Kit de bienvenida', 'Gorras', 'Cuadernos', 'Lapiceras', 'Remeras', 'Llaveros'].entries()) {
    const d = await api('POST', '/records/deal', { props: { dealname: `${n}${cola}`, origen_del_negocio: 'Ejecutiva de cuentas', ...(i % 4 === 3 ? { dealstage: 'closedwon', amount: 100000 } : {}) }, associations: [emp.id] });
    mudos.push(d.id);
  }
  const soloMudos = `${CRM}/companies/${emp.id}`;

  const abrir = async (url, viewport) => {
    const p = await navegador.newPage({ viewport, deviceScaleFactor: FOTOS ? 2 : 1 });
    await p.goto(url);
    if (FOTOS) await p.addStyleTag({ content: '[class*=chispin] { display: none !important; }' });
    const card = p.locator('.referidos-card');
    await card.waitFor();
    return { p, card };
  };
  const entera = async (card, donde) => {
    const malos = await card.evaluate((e) => {
      const c = e.getBoundingClientRect(), out = [];
      if (e.scrollWidth > e.clientWidth + 1) out.push('la tarjeta se sale a lo ancho');
      for (const x of e.querySelectorAll('.tag, .btn, a')) {
        const r = x.getBoundingClientRect();
        if (r.right > c.right || r.left < c.left) out.push(`«${x.textContent}» se sale`);
        if (x.matches('.btn') && x.scrollWidth > x.clientWidth + 1) out.push(`«${x.textContent}» se corta`);
      }
      return out;
    });
    assert.deepEqual(malos, [], donde);
    assert.ok(!(await card.innerText()).includes('Sin dato'), `${donde}: nada de «Sin dato»`);
  };
  const foto = async (card, n) => { if (FOTOS) { await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: `${FOTOS}/${n}.png` }); } };
  const medidas = [['compu', { width: 1600, height: 1000 }], ['notebook', { width: 1280, height: 600 }], ['celular', { width: 390, height: 844 }]];

  for (const [donde, v] of medidas) {
    const { p, card } = await abrir(soloMudos, v);
    await card.getByRole('button', { name: 'Agregar referido' }).waitFor();
    assert.equal(await card.locator('.assoc-item').count(), 0, 'cerrado: ningún renglón');
    await entera(card, `${donde}, cerrada`);
    await foto(card, `1-cerrada-${donde}`);
    await card.getByRole('button', { name: '9 negocios con origen «Referido»' }).click();
    assert.equal(await card.locator('.assoc-item').count(), 5);
    await card.getByRole('button', { name: 'Mostrar los 9' }).click();
    assert.equal(await card.locator('.assoc-item').count(), 9);
    assert.equal(await card.locator(`a[href$="/deals/${mudos[1]}"]`).count(), 1, 'cada renglón lleva a su negocio, con su nombre');
    await entera(card, `${donde}, abierta`);
    await foto(card, `2-abierta-${donde}`);
    await p.close();
  }

  // Con los tres casos juntos: a quién nos recomendó, quién la recomendó y los que no dicen quién.
  const mail = (n) => `${n}-${RUN}@example.com`;
  await api('POST', '/referidos', { referidor_id: otra.id, nombre: `Nadia Ejemplo${cola}`, empresa: `Comercial Ejemplo del Sur${cola}`, contacto: mail('nadia') });
  await api('POST', '/referidos', { referidor_id: emp.id, nombre: `Bruno Prueba${cola}`, empresa: `Estudio Ejemplo${cola}`, contacto: mail('bruno') });
  await api('POST', '/referidos', { referidor_id: emp.id, nombre: `Carla Muestra${cola}`, contacto: mail('carla') });
  for (const [donde, v] of medidas) {
    const { p, card } = await abrir(soloMudos, v);
    const texto = await card.innerText();
    for (const x of ['Nos recomendó a', 'Bruno Prueba', 'Carla Muestra', 'La recomendó', 'Papelera Ejemplo', 'Nadia Ejemplo', '9 negocios con origen «Referido»']) assert.ok(texto.includes(x), `${donde}: falta «${x}»`);
    await entera(card, `${donde}, completa`);
    await foto(card, `3-completa-${donde}`);
    if (FOTOS && donde === 'compu') {
      await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await foto(card, '3-completa-oscuro');
    }
    await p.close();
  }

  const { p, card } = await abrir(`${CRM}/companies/${vacia.id}`, { width: 1600, height: 1000 });
  assert.match(await card.innerText(), /Todavía no nos recomendó a nadie/);
  await foto(card, '4-vacia');
  await card.getByRole('button', { name: 'Agregar referido' }).click();
  await card.getByLabel('Teléfono o mail').waitFor();
  await p.close();

  // En el negocio que no dice quién lo recomendó no hay nada que mostrar.
  const n = await navegador.newPage();
  const llego = n.waitForResponse((r) => r.url().endsWith(`/records/deal/${mudos[0]}/referidos`));
  await n.goto(`${CRM}/deals/${mudos[0]}`);
  await llego;
  await n.locator('.record .right').waitFor();
  assert.equal(await n.locator('.referidos-card').count(), 0);
});
