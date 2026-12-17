// Prueba de PANTALLA de las pestañas «Esta empresa / Del grupo …» en las tarjetas Negocios y Pedidos de la ficha de una
// empresa que está en un grupo (Rodrigo 17/12/2026: «hay un error de alineación acá»). Las pestañas se salían del borde de
// la tarjeta, el nombre del grupo quedaba cortado por el borde y no arrancaban donde arranca el título.
// Controla, en la compu y en el celular, con un nombre de grupo largo y con las dos pestañas elegidas:
// - que las pestañas queden dentro de la tarjeta, con el mismo margen a la izquierda que el título y a la derecha;
// - que ninguna tarjeta de la columna se salga a lo ancho;
// - que el nombre entero del grupo quede al pasar el mouse.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea, salvo en CI. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
const RUN = Date.now().toString(36);
const FOTOS = process.env.CAPTURAS_DIR ?? '';   // si se pasa, guarda capturas ahí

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

async function revisar(p, donde) {
  const malos = await p.evaluate(() => {
    const out = [];
    for (const seg of document.querySelectorAll('.seg-tarjeta')) {
      const card = seg.closest('.assoc-card');
      const c = card.getBoundingClientRect(), s = seg.getBoundingClientRect();
      const h = card.querySelector('.panel-head h3').getBoundingClientRect();
      const titulo = card.querySelector('.panel-head h3').textContent;
      if (s.left < c.left || s.right > c.right) out.push(`${titulo}: las pestañas se salen de la tarjeta`);
      if (Math.abs(s.left - h.left) > 1) out.push(`${titulo}: las pestañas no arrancan donde el título (${s.left} vs ${h.left})`);
      if (Math.abs((c.right - s.right) - (s.left - c.left)) > 1) out.push(`${titulo}: margen desparejo (${s.left - c.left} / ${c.right - s.right})`);
      for (const b of seg.querySelectorAll('button')) {
        const r = b.getBoundingClientRect();
        if (r.right > s.right + 0.5) out.push(`${titulo}: «${b.textContent}» se sale de las pestañas`);
      }
      if (card.scrollWidth > card.clientWidth + 1) out.push(`${titulo}: la tarjeta se sale a lo ancho`);
    }
    return out;
  });
  assert.deepEqual(malos, [], `${donde}: ${malos.join(', ')}`);
}

test('Empresa en grupo: las pestañas de Negocios y Pedidos quedan alineadas y dentro de la tarjeta', opciones, async (t) => {
  t.after(() => navegador?.close());
  const a = await api('POST', '/records/company', { props: { name: `Distribuidora Ejemplo ${RUN}` } });
  const b = await api('POST', '/records/company', { props: { name: `Ejemplo Logística Patagónica ${RUN}` } });
  const r = await api('PUT', `/grupos/empresa/${a.id}`, { con: b.id, modo: 'junto' });
  await api('PATCH', `/grupos/${r.grupo.id}`, { nombre: `Grupo Ejemplo Internacional ${RUN}` });
  const neg = await api('POST', '/records/deal', { props: { dealname: `Kit de bienvenida ${RUN}`, amount: 1250000 } });
  await api('POST', '/associations', { from_type: 'deal', from_id: neg.id, to_type: 'company', to_id: b.id }).catch(() => null);

  for (const [donde, viewport] of [['compu', { width: 1440, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
    const p = await navegador.newPage({ viewport, deviceScaleFactor: FOTOS ? 2 : 1 });
    await p.goto(`${CRM}/companies/${a.id}`);
    await p.locator('.seg-tarjeta').first().waitFor();
    assert.equal(await p.locator('.seg-tarjeta').count(), 2, 'pestañas en Negocios y en Pedidos');
    const del = p.locator('.seg-tarjeta button', { hasText: 'Del grupo' }).first();
    assert.match(await del.getAttribute('title'), new RegExp(`Grupo Ejemplo Internacional ${RUN}`), 'el nombre entero al pasar el mouse');
    await revisar(p, `${donde}, Esta empresa`);
    const tarjeta = p.locator('.assoc-card', { has: p.locator('.seg-tarjeta') });
    if (FOTOS) await tarjeta.first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${donde}-esta-empresa.png`, clip: await clip(p) });
    await del.click();
    await p.locator('.seg-tarjeta button.on', { hasText: 'Del grupo' }).first().waitFor();
    await revisar(p, `${donde}, Del grupo`);
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${donde}-del-grupo.png`, clip: await clip(p) });
    await p.close();
  }
});

// Recorte de la zona de las dos tarjetas (con un poco de lo de arriba y abajo para ver la columna entera).
async function clip(p) {
  const cajas = await p.locator('.assoc-card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  const con = await p.locator('.assoc-card:has(.seg-tarjeta)').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  const x = Math.max(0, Math.min(...con.map((c) => c.left)) - 12), y = Math.max(0, Math.min(...con.map((c) => c.top)) - 140);
  const w = Math.max(...con.map((c) => c.right)) - x + 12, h = Math.max(...con.map((c) => c.bottom)) - y + 120;
  void cajas;
  return { x, y, width: w, height: h };
}
