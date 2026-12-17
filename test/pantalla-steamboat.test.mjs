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

async function negocio(p, { propia = true, mili = true, verComo = false, moneda = 'ARS', cola } = {}) {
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
    if (path.startsWith('/api/festejos/cierres')) return cola ? cola(r, path) : ok({ pendientes: 0 });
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

prueba('Un peso por debajo de $14.650.000 la tormenta termina sin cuerda ni chimeneas', async (t) => {
  const p = await pagina(t);
  await p.clock.install();
  const { cerrar } = await negocio(p);
  await cerrar(14_649_999);
  await p.locator('[data-travesia="tormenta"] .sb-timon').waitFor();
  assert.equal(await p.locator('.sb-cuerda').count(), 0);
  await p.clock.fastForward(7900);
  await p.locator('button.chispin').waitFor();
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
});

prueba('En $14.650.000 los globos incluyen las chimeneas y el movimiento reducido corta la película', async (t) => {
  const p = await pagina(t);
  await p.clock.install();
  const { cerrar } = await negocio(p);
  await cerrar(14_650_000);
  await p.locator('[data-travesia="globos"] .sb-cuerda').waitFor();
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
    const consultas = [];
    const { cerrar, recursos } = await negocio(p, { ...opciones, cola: (r, path) => {
      consultas.push(path);
      return r.fulfill({ json: { pendientes: 0 } });
    } });
    if (!opciones.verComo) {
      await cerrar(293_000);
      await p.locator('.victoria-datos').waitFor();
    }
    assert.equal(await p.locator('.chispin-steamboat').count(), 0);
    if (opciones.mili === false || opciones.verComo) assert.deepEqual(consultas, []);
    if (opciones.propia !== false) assert.deepEqual(recursos, []);
  });
}

function colaDelConector() {
  const ventas = [
    { nombre: 'Mochilas', monto: 125000, moneda: 'ARS' },
    { nombre: 'Tazas', monto: 10000, moneda: 'USD' },
  ];
  const vistos = [];
  let reserva, pedidos = 0;
  async function cola(r, path) {
    const ok = json => r.fulfill({ json });
    if (path.endsWith('/siguiente')) {
      if (reserva || !ventas.length) return ok({ cierre: null });
      reserva = 'turno-' + ++pedidos;
      return ok({ cierre: { ...ventas[0], reserva } });
    }
    if (path.endsWith('/terminar')) {
      const dato = r.request().postDataJSON();
      if (reserva === dato.reserva) {
        if (dato.visto) vistos.push(ventas.shift().nombre);
        else await new Promise(resolve => setTimeout(resolve, 100));
        reserva = undefined;
      }
      return ok({ ok: true });
    }
    return ok({ pendientes: reserva ? 0 : ventas.length });
  }
  return { cola, vistos, pedidos: () => pedidos };
}

prueba('El mini Willie espera el clic, pasa los cierres en orden sin repetirlos y desaparece al terminar', async t => {
  const p = await pagina(t);
  await p.clock.install();
  const datos = colaDelConector();
  await negocio(p, datos);
  const mini = p.getByRole('button', { name: 'Ver 2 festejos pendientes' });
  await mini.waitFor();
  assert.equal(datos.pedidos(), 0);
  assert.equal(await p.locator('.chispin-steamboat').count(), 0);
  const marco = await mini.boundingBox(), chispa = await p.locator('button.chispin').boundingBox();
  assert.ok(marco.x >= 0 && marco.x + marco.width < chispa.x);
  await mini.click();
  await p.locator('[data-travesia="silbido"] .sb-timon').waitFor();
  assert.match(await p.locator('.sb-cartel').textContent(), /1 de 2.*Mochilas/);
  assert.deepEqual(datos.vistos, []);
  await p.clock.fastForward(3400);
  await p.locator('[data-travesia="globos"] .sb-cuerda').waitFor();
  assert.match(await p.locator('.sb-cartel').textContent(), /2 de 2.*Tazas/);
  assert.deepEqual(datos.vistos, ['Mochilas']);
  await p.clock.fastForward(7900);
  await p.locator('.sb-coro').waitFor();
  await p.clock.fastForward(4900);
  await p.locator('button.chispin').waitFor();
  assert.deepEqual(datos.vistos, ['Mochilas', 'Tazas']);
  assert.equal(datos.pedidos(), 2);
  const actualizado = p.waitForResponse(r => r.url().endsWith('/api/festejos/cierres'));
  await p.reload();
  await actualizado;
  assert.equal(await p.locator('.sb-pendientes, .chispin-steamboat').count(), 0);
});

prueba('Después y Esc conservan el cierre interrumpido, y Siguiente confirma solo el que se ve', async t => {
  const p = await pagina(t, { viewport: { width: 320, height: 660 } });
  const datos = colaDelConector();
  await negocio(p, datos);
  const cine = p.locator('.chispin-steamboat');
  const mini = p.locator('.sb-pendientes');
  await mini.click();
  await cine.locator('.sb-timon').waitFor();
  await cine.getByRole('button', { name: 'Después' }).click();
  await mini.waitFor();
  assert.deepEqual(datos.vistos, []);
  await mini.click();
  await cine.getByRole('button', { name: 'Siguiente' }).click();
  await cine.locator('.sb-venta').getByText('Tazas').waitFor();
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Ver 1 festejo pendiente' }).waitFor();
  assert.deepEqual(datos.vistos, ['Mochilas']);
  await p.reload();
  await mini.click();
  await cine.locator('.sb-venta').getByText('Tazas').waitFor();
  await cine.getByRole('button', { name: 'Listo' }).click();
  await p.locator('button.chispin').waitFor();
  assert.deepEqual(datos.vistos, ['Mochilas', 'Tazas']);
});

prueba('Con movimiento reducido los pendientes se leen sin bajar películas y sin avanzar solos', async t => {
  const p = await pagina(t, { reducedMotion: 'reduce' });
  await p.clock.install();
  const datos = colaDelConector();
  const { recursos } = await negocio(p, datos);
  await p.locator('.sb-pendientes').click();
  await p.locator('.sb-cartel').waitFor();
  await p.clock.fastForward(14000);
  assert.deepEqual(datos.vistos, []);
  assert.deepEqual(recursos, []);
  assert.equal(await p.locator('.sb-timon, .chispin-steamboat audio').count(), 0);
  await p.locator('.sb-controles').getByRole('button', { name: 'Siguiente' }).click();
  await p.locator('.sb-venta').getByText('Tazas').waitFor();
  assert.deepEqual(datos.vistos, ['Mochilas']);
});

prueba('Los cierres nuevos aparecen al recuperar el foco y pasar a otra pestaña no los consume', async t => {
  const p = await pagina(t);
  await p.clock.install();
  const datos = colaDelConector();
  let llegaron = false;
  const consulta = p.waitForResponse(r => r.url().endsWith('/api/festejos/cierres'));
  await negocio(p, { cola: (r, path) => llegaron ? datos.cola(r, path) : r.fulfill({ json: { pendientes: 0 } }) });
  await (await consulta).finished();
  assert.equal(await p.locator('.sb-pendientes').count(), 0);
  llegaron = true;
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  const mini = p.locator('.sb-pendientes');
  await mini.click();
  await p.locator('.sb-timon').waitFor();
  const ocultar = valor => p.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, valor);
  await ocultar(true);
  await p.locator('.chispin-steamboat').waitFor({ state: 'detached' });
  await p.clock.fastForward(50000);
  await ocultar(false);
  await mini.click();
  await p.locator('.sb-venta').getByText('Mochilas').waitFor();
  await p.locator('.sb-cartel').click();
  await mini.waitFor();
  assert.deepEqual(datos.vistos, []);
});
