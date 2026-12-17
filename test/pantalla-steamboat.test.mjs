// Negocios, cierres y sesión simulados. La navegación y la pantalla son las del Hub compilado.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const baseURL = process.env.CRM_URL ?? 'http://localhost:8787';
let navegador, motivo;
try {
  const { chromium } = await import('playwright');
  navegador = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
} catch (e) {
  if (process.env.CI) throw e;
  motivo = e.message.split('\n')[0];
}
after(() => navegador?.close());

async function pagina(t, opciones = {}) {
  const p = await navegador.newPage({ baseURL, serviceWorkers: 'block', ...opciones });
  const errores = [];
  p.on('pageerror', e => errores.push(e.message));
  t.after(async () => { await p.close(); assert.deepEqual(errores, []); });
  p.setDefaultTimeout(10000);
  await p.route('**/*', r => new URL(r.request().url()).origin === new URL(baseURL).origin ? r.continue() : r.abort());
  return p;
}

async function negocio(p, { propia = true, mili = true, verComo = false, moneda = 'ARS' } = {}) {
  const me = { id: 217, name: 'Emilia Formosa', email: mili ? 'emilia.formosa@formaspublicitarias.com' : 'otra@ejemplo.test',
    role: 'admin', permisos: [], active: 1 };
  const record = { id: 90, name: 'Kit de bienvenida', type: 'deal', tags: [],
    props: { pipeline: 'ventas', owner_id: propia ? String(me.id) : '999', dealstage: 'abierto', deal_currency_code: moneda } };
  let aceptar = true;
  const recursos = [];
  p.on('request', r => { if (r.url().includes('/festejos/steamboat-')) recursos.push(r.url()); });
  await p.addInitScript(() => {
    localStorage.setItem('chispin.hola', '1');
    localStorage.setItem('chispin.charla', new Date().toISOString().slice(0, 10));
  });
  await p.route('**/api/**', async r => {
    const path = new URL(r.request().url()).pathname;
    const ok = json => r.fulfill({ json });
    if (path === '/api/meta') return ok({ me, users: [me], teams: [], tags: [],
      properties: [{ object_type: 'deal', name: 'amount', type: 'currency', label: 'Monto', options: [] }],
      real_user: verComo ? { id: 1, name: 'Admin' } : undefined,
      pipelines: [{ id: 'ventas', label: 'Ventas', config: {}, stages: [
        { id: 'abierto', label: 'En curso', probability: .5, is_closed: 0, is_won: 0, config: {} },
        { id: 'ganado', label: 'Cierre ganado', probability: 1, is_closed: 1, is_won: 1, config: { required_props: ['amount'] } },
      ] }] });
    if (path === '/api/records/deal/90') {
      if (r.request().method() === 'PATCH') {
        if (!aceptar) return r.fulfill({ status: 409, json: { error: 'Cierre rechazado' } });
        Object.assign(record.props, r.request().postDataJSON().props);
        return ok(record);
      }
      return ok({ record, associations: { company: [], contact: [], order: [] } });
    }
    if (path === '/api/ideas') return ok({ ideas: [] });
    if (path === '/api/pedidos/festejos') return ok({ pedidos: [] });
    return ok({ conversaciones: [], conexiones: [], results: [], total: 0, tasks: [], views: [], users: [], items: [],
      listo: [], counts: {}, activities: [], faltan: [], avisos: [], recomendo: [], lo_recomendo: [] });
  });
  await p.goto('/deals/90');
  await p.locator('button.chispin').waitFor();
  async function cerrar(monto, confirmado = true) {
    aceptar = confirmado;
    await p.locator('.stagebar').getByRole('button', { name: 'Cierre ganado' }).click();
    const modal = p.getByRole('dialog', { name: /Cierre ganado/ });
    await modal.locator('input').fill(String(monto));
    await modal.getByRole('button', { name: 'Guardar' }).click();
  }
  return { cerrar, recursos };
}

const prueba = (nombre, fn) => test(nombre, { skip: motivo }, fn);

prueba('El timón, la mano y el vapor caben en cada cuadro sin tocar los bordes del recorte', async (t) => {
  const p = await pagina(t);
  await p.goto('/health');
  for (const [clip, ms] of [['mickey', 7719], ['silbatos', 4150]]) {
    const resultado = await p.evaluate(async (nombre) => {
      const r = await fetch('/festejos/steamboat-' + nombre + '.webp');
      const decoder = new ImageDecoder({ data: await r.arrayBuffer(), type: 'image/webp' });
      await decoder.tracks.ready;
      const lienzo = document.createElement('canvas');
      const ctx = lienzo.getContext('2d', { willReadFrequently: true });
      const cortados = [];
      let duracion = 0;
      for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        const w = lienzo.width = image.displayWidth;
        const h = lienzo.height = image.displayHeight;
        ctx.drawImage(image, 0, 0);
        duracion += image.duration / 1000;
        image.close();
        // Se tolera el ruido casi transparente de la compresión WebP.
        const tinta = (x, y, ancho, alto) => ctx.getImageData(x, y, ancho, alto).data.some((v, j) => j % 4 === 3 && v > 16);
        if (tinta(0, 0, w, 1) || tinta(0, h-1, w, 1) || tinta(0, 0, 1, h) || tinta(w-1, 0, 1, h)) cortados.push(i);
      }
      decoder.close();
      return { duracion, cortados };
    }, clip);
    assert.deepEqual(resultado, { duracion: ms, cortados: [] }, clip);
  }
});

prueba('Mili solo ve la película después de confirmar su cierre, puede silenciarla y salir con Esc', async (t) => {
  const p = await pagina(t);
  const { cerrar } = await negocio(p);
  await cerrar(87_900_000, false);
  await p.getByText('Cierre rechazado').first().waitFor();
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
  await cerrar(87_900_000);
  const cine = p.locator('.sb-sala[data-travesia="luna"]');
  await cine.locator('.sb-timon').waitFor();
  await p.waitForFunction(() => document.querySelector('.sb-timon')?.naturalWidth === 420);
  assert.match(await cine.locator('[role="status"]').textContent(), /87\.900\.000.*Kit de bienvenida.*Mili/);
  assert.equal(await p.locator('.victoria-escena, button.chispin').count(), 0);
  const audio = await cine.locator('audio').elementHandle();
  if (await audio.evaluate(a => a.canPlayType('audio/mp4; codecs="mp4a.40.2"'))) {
    await cine.getByRole('button', { name: 'Silenciar' }).click();
    assert.ok(await audio.evaluate(a => a.muted));
  }
  await p.keyboard.press('Escape');
  await p.locator('button.chispin').waitFor();
  assert.ok(await audio.evaluate(a => a.paused));
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
});

prueba('El tramo de globos termina sin cuerda ni chimeneas incluso justo antes de Saturno', async (t) => {
  const p = await pagina(t);
  await p.clock.install();
  const { cerrar } = await negocio(p);
  await cerrar(43_949_999);
  await p.locator('[data-travesia="globos"] .sb-timon').waitFor();
  assert.equal(await p.locator('.sb-cuerda').count(), 0);
  await p.clock.fastForward(7900);
  await p.locator('button.chispin').waitFor();
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
});

prueba('Desde Saturno el tirón da paso a las chimeneas y el movimiento reducido corta la película', async (t) => {
  const p = await pagina(t);
  await p.clock.install();
  const { cerrar } = await negocio(p);
  await cerrar(43_950_000);
  await p.locator('[data-travesia="saturno"] .sb-cuerda').waitFor();
  await p.clock.fastForward(7900);
  await p.locator('.sb-coro').waitFor();
  assert.equal(await p.locator('.sb-timon').count(), 0);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.locator('button.chispin').waitFor();
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
});

prueba('Si falla la descarga se conserva el aviso con el importe y se puede cerrar', async (t) => {
  const p = await pagina(t);
  await p.route('**/festejos/*.webp*', r => r.abort());
  const { cerrar } = await negocio(p);
  await cerrar(732_500);
  const cine = p.locator('[data-travesia="faro"]');
  await cine.locator('[role="status"]').waitFor();
  assert.match(await cine.textContent(), /732\.500/);
  assert.equal(await cine.locator('.sb-plano').count(), 0);
  await cine.getByRole('button', { name: 'Saltear' }).click();
  await p.locator('button.chispin').waitFor();
});

prueba('El corte en dólares usa la misma escala. El cuadro entra completo en un ancho de 320 px', async (t) => {
  const p = await pagina(t);
  const { cerrar } = await negocio(p, { moneda: 'USD' });
  await cerrar(300);
  const cine = p.locator('.sb-mini[data-travesia="peces"]');
  await cine.locator('.sb-timon').waitFor();
  await p.setViewportSize({ width: 320, height: 600 });
  assert.match(await cine.locator('.sb-venta b').textContent(), /US.*300/);
  const caja = await cine.boundingBox();
  assert.ok(caja.x >= 0 && caja.x + caja.width <= 320 && caja.y >= 0 && caja.y + caja.height <= 600);
  await cine.getByRole('button', { name: 'Saltear' }).click();
  await cine.waitFor({ state: 'detached' });
});

for (const [caso, opciones] of [['otra cuenta', { mili: false }], ['dueño ajeno fuera del listado', { propia: false }],
  ['movimiento reducido', { reducido: true }], ['Ver como', { verComo: true }]]) {
  prueba('Steamboat queda fuera del cierre con ' + caso, async (t) => {
    const p = await pagina(t, { reducedMotion: opciones.reducido ? 'reduce' : 'no-preference' });
    const { cerrar, recursos } = await negocio(p, opciones);
    if (!opciones.verComo) {
      await cerrar(293_000);
      await p.locator('.victoria-datos').waitFor();
    }
    assert.equal(await p.locator('.chispin-steamboat').count(), 0);
    if (opciones.propia !== false) assert.deepEqual(recursos, []);
  });
}
