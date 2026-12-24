// Prueba de PANTALLA de la regla de tablas (docs/TABLAS.md, 17/12/2026): en «Proveedores e impresores» se ordena por
// cualquier columna con un clic en el encabezado, el segundo clic da vuelta el orden, el orden queda guardado al
// recargar, lo vacío queda al final y el total está en la barra de abajo.
//
// Necesita `npm run build` y `npm run dev` corriendo, como el resto. Sin Chromium se saltea; en CI no se saltea nunca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';

let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };

async function api(method, path, body) {
  const res = await fetch(`${CRM}/api${path}`, { method, headers: body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' },
    body: body === undefined || body instanceof FormData ? body : JSON.stringify(body) });
  const t = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'formas-crm', '--local', '--command', command], { stdio: 'pipe' });
const RUN = Date.now().toString(36);
const normal = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

test('pantalla Proveedores e impresores: ordenar por columna', opciones, async (t) => {
  // Con la réplica a ClickUp prendida no se agregan impresores en el Hub: se apaga y al final se deja como estaba.
  const cfgAntes = await api('GET', '/produccion/config');
  t.after(() => api('PUT', '/produccion/config', { replica_clickup: cfgAntes.replica_clickup, unidades: cfgAntes.unidades }));
  await api('PUT', '/produccion/config', { replica_clickup: false });
  // Tres impresores de la prueba, con nombres que se ordenan distinto como texto que como número.
  const nombres = [`Zeta prueba ${RUN}`, `Álamo prueba ${RUN}`, `Beta prueba ${RUN}`];
  for (const nombre of nombres) await api('POST', '/produccion/opciones', { campo: 'impresor', nombre });
  const p = await navegador.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  try {
    await p.goto(`${CRM}/proveedores`);
    const tabla = p.locator('table.pi-tabla');
    await tabla.waitFor();
    // Solo las filas de esta prueba (la base puede tener otros de antes).
    await p.getByRole('textbox', { name: 'Buscar impresor' }).fill(`prueba ${RUN}`);
    const nombresEnTabla = async () => (await tabla.locator('tbody tr td:nth-child(2)').allInnerTexts()).map((s) => s.trim());
    await p.waitForFunction((n) => document.querySelectorAll('table.pi-tabla tbody tr').length === n, nombres.length);

    // Abre ordenada por nombre, de la A a la Z y sin importar la tilde.
    const az = [...nombres].sort((a, b) => normal(a).localeCompare(normal(b)));
    assert.deepEqual(await nombresEnTabla(), az, 'abre de la A a la Z');
    const thNombre = tabla.locator('thead th', { hasText: 'Nombre' }).first();
    assert.equal(await thNombre.getAttribute('aria-sort'), 'ascending');

    // Segundo clic en «Nombre»: de la Z a la A.
    await thNombre.getByRole('button').click();
    assert.deepEqual(await nombresEnTabla(), [...az].reverse(), 'el segundo clic da vuelta');
    assert.equal(await thNombre.getAttribute('aria-sort'), 'descending');

    // Las otras columnas también se ordenan (el encabezado es un botón con la flecha).
    for (const col of ['Mail para Producción', 'En productos', 'Sin entregar']) {
      const th = tabla.locator('thead th', { hasText: col });
      await th.getByRole('button').click();
      assert.notEqual(await th.getAttribute('aria-sort'), 'none', `«${col}» se puede ordenar`);
    }

    // El orden elegido queda al recargar.
    await thNombre.getByRole('button').click();
    await thNombre.getByRole('button').click();
    assert.equal(await thNombre.getAttribute('aria-sort'), 'descending');
    await p.reload();
    await tabla.waitFor();
    assert.equal(await tabla.locator('thead th', { hasText: 'Nombre' }).first().getAttribute('aria-sort'), 'descending', 'el orden quedó guardado');

    // El total está en la barra de abajo, y la búsqueda sin resultados lo dice.
    assert.match(await p.locator('.barra-vista .bv-total').innerText(), /impresores/);
    await p.getByRole('textbox', { name: 'Buscar impresor' }).fill(`no existe ${RUN}`);
    await assert.doesNotReject(() => tabla.locator('td.vacio-tabla', { hasText: 'Ningún impresor con' }).waitFor());
  } finally {
    await p.close();
  }
});

// Tanda 1 (17/12/2026): las listas del día a día. En cada una, todas las columnas con encabezado se ordenan (botón con
// aria-sort), un clic cambia el orden y el total está en la barra de abajo. La prueba crea una fila para cada
// pantalla; si una pantalla nueva no tiene datos, falla y hay que sumarle la suya.
const TANDA_1 = [
  { nombre: 'Tareas (lista)', ruta: '/tasks', antes: () => localStorage.setItem('crm.tasks.vista', 'lista') },
  { nombre: 'Documentos', ruta: '/documentos' },
  { nombre: 'Secuencias', ruta: '/secuencias' },
  { nombre: 'Documentos: visitantes', ruta: '/documentos?tab=visitantes' },
  { nombre: 'Facturación', ruta: '/facturacion' },
  { nombre: 'No conformidades', ruta: '/no-conformidades' },
  { nombre: 'Muestras', ruta: '/recorridos?tab=muestras', antes: () => localStorage.setItem('muestras:vista', 'lista') },
  { nombre: 'Destinos', ruta: '/recorridos?tab=destinos' },
  { nombre: 'Consultas', ruta: '/analiticas?t=consultas' },
];

// Recorre una tanda: en cada pantalla, todas las columnas con título se ordenan, un clic cambia el orden y el total va abajo.
async function probarTanda(t, lista) {
  const sinDatos = [];
  for (const l of lista) {
    const p = await navegador.newPage({ viewport: { width: 1400, height: 900 } });
    p.setDefaultTimeout(15000);
    try {
      if (l.antes) await p.addInitScript(l.antes);
      await p.goto(`${CRM}${l.ruta}`);
      if (l.pestana) await p.locator('.tabs .tab', { hasText: l.pestana }).first().click();
      const sel = l.tabla ?? 'table.grid';
      const hay = await p.locator(`${sel} .th-orden`).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      if (!hay) { sinDatos.push(l.nombre); continue; }
      // Pantallas con varios paneles (Integraciones) cargan tablas de a poco: se espera a que terminen antes de elegir cuál probar.
      await p.waitForLoadState('networkidle').catch(() => {});
      const tabla = p.locator(sel, { has: p.locator('.th-orden') }).first();
      // Toda columna con título se ordena; las que no (casillas, acciones) no tienen texto o lo dicen.
      const encabezados = await tabla.locator('thead th').evaluateAll((ths) => ths.map((th) => ({
        texto: th.textContent.replace(/[▲▼↕]/g, '').trim(), ordena: !!th.querySelector('.th-orden'), nosort: th.classList.contains('nosort'), motivo: th.getAttribute('title') ?? '',
      })));
      const sinOrden = encabezados.filter((h) => h.texto && !h.ordena && !h.motivo && !['Detalle'].includes(h.texto));
      assert.deepEqual(sinOrden.map((h) => h.texto), [], `${l.nombre}: columnas sin orden`);
      // Un clic en la primera columna que ordena: queda marcada con su sentido.
      // Se fija el encabezado (no un localizador que se vuelve a buscar), así otra tabla que aparece después no lo cambia.
      const th = await tabla.locator('thead th', { has: p.locator('.th-orden') }).first().elementHandle();
      const antes = await th.getAttribute('aria-sort');
      await (await th.$('.th-orden')).click();
      await p.waitForFunction(([el, a]) => el.getAttribute('aria-sort') !== a, [th, antes], { timeout: 5000 }).catch(() => {});
      assert.notEqual(await th.getAttribute('aria-sort'), antes, `${l.nombre}: el clic cambió el orden`);
      // El total, en la barra de abajo (Destinos lo tiene en su paginador, también abajo).
      if (!l.sinTotal) {
        const total = l.nombre === 'Destinos' ? p.locator('.ds-pag-cuenta') : p.locator('.barra-vista .bv-total');
        assert.match(await total.innerText(), /\d/, `${l.nombre}: total abajo`);
      }
    } finally { await p.close(); }
  }
  if (sinDatos.length) t.diagnostic(`Sin datos en la base de prueba: ${sinDatos.join(', ')}`);
  return sinDatos;
}

test('pantalla tablas, tanda 1: todas las columnas se ordenan y el total va abajo', opciones, async (t) => {
  const tarea = await api('POST', '/activities', { type: 'task', subject: `Tabla prueba ${RUN}`, due_at: new Date(Date.now() - 3_600_000).toISOString() });
  t.after(() => api('DELETE', `/activities/${tarea.id}`).catch(() => {}));
  // Una fila para cada pantalla: esta prueba no depende de lo que dejaron las otras (en CI cada parte tiene su base).
  await api('POST', '/recorridos/libreta', { nombre: `Destino prueba ${RUN}`, direccion: 'Calle Falsa 123' });
  await api('POST', '/recorridos/muestras', { descripcion: `Muestra prueba ${RUN}`, items: [{ nombre: 'Taza', cantidad: 1 }] });
  const pedido = await api('POST', '/records/order', { props: { hs_order_name: `Tabla prueba ${RUN}` } });
  await api('POST', '/no-conformidades', { record_id: pedido.id, destino: 'Producción', descripcion: `Tabla prueba ${RUN}`, severidad: 'Leve' });
  const pdf = new FormData();
  pdf.append('archivo', new File([Buffer.from(`%PDF-1.4\n% ${RUN}\n%%EOF`)], `Tabla ${RUN}.pdf`, { type: 'application/pdf' }));
  for (const [k, v] of [['nombre', `Tabla prueba ${RUN}`], ['categoria', 'catalogo'], ['paginas', '2']]) pdf.append(k, v);
  const documento = await api('POST', '/documentos', pdf);
  const enlace = await api('POST', `/documentos/${documento.id}/enlaces`, { email: `tabla.${RUN}@ejemplo.com` });
  const visor = async (ruta, cuerpo) => {
    const r = await fetch(`${CRM}/d/${enlace.token}/${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/140' }, body: JSON.stringify(cuerpo) });
    assert.ok(r.ok, `visor ${ruta}: ${r.status}`);
    return r.json().catch(() => null);
  };
  const { visita } = await visor('visita', {});
  await visor('senal', { visita, actual: 1, paginas: { 1: 5000 } });
  const contacto = await api('POST', '/records/contact', { props: { origen_del_contacto: 'Linkedin', firstname: 'Tabla', lastname: RUN } });
  const yo = await api('GET', '/me');
  sql(`INSERT INTO consultas (contact_id, dia, atendio, tipo, producto, cantidad) VALUES (${contacto.id}, date('now'), 'Maru', 'Botellas', 'Botella ${RUN}', 50);
    INSERT INTO facturaciones (record_id, estado, solicitada_por, pregunta) VALUES (${pedido.id}, 'con_preguntas', ${yo.id}, '{"texto":"¿Va con la fecha de hoy?"}')`);
  t.after(() => sql(`UPDATE facturaciones SET estado = 'cancelada' WHERE record_id = ${pedido.id}`));
  const sinDatos = await probarTanda(t, TANDA_1);
  assert.deepEqual(sinDatos, [], 'todas tienen que mostrar la tabla');
});

// Tanda 2 (17/12/2026): Email marketing y Configuración. La prueba crea una plantilla y una lista fija para que esas dos
// pantallas tengan filas; Usuarios, Propiedades y Salud siempre tienen.
const TANDA_2 = [
  { nombre: 'Segmentos y listas', ruta: '/marketing' },
  { nombre: 'Campañas', ruta: '/marketing?t=campanas' },
  { nombre: 'Plantillas', ruta: '/marketing?t=plantillas' },
  { nombre: 'Supresión', ruta: '/marketing?t=supresion' },
  { nombre: 'Usuarios', ruta: '/settings' },
  { nombre: 'Propiedades', ruta: '/settings', pestana: 'Propiedades' },
  { nombre: 'Facturación (permisos)', ruta: '/settings', pestana: 'Facturación', sinTotal: true },
  { nombre: 'Integraciones', ruta: '/settings', pestana: 'Integraciones' },
  { nombre: 'Registro de entradas', ruta: '/settings', pestana: 'Registro de entradas' },
  { nombre: 'Salud del Hub', ruta: '/settings', pestana: 'Salud del Hub' },
];

test('pantalla tablas, tanda 2: Email marketing y Configuración', opciones, async (t) => {
  const plantilla = await api('POST', '/marketing/plantillas', { nombre: `Tabla prueba ${RUN}`, asunto: 'Prueba', preheader: '', bloques: [{ tipo: 'texto', texto: 'Hola' }] });
  t.after(() => api('DELETE', `/marketing/plantillas/${plantilla.id}`).catch(() => {}));
  const lista = await api('POST', '/marketing/segmentos', { nombre: `Tabla prueba ${RUN}`, tipo: 'fijo', descripcion: '', exclusiones: {} });
  t.after(() => api('DELETE', `/marketing/segmentos/${lista.id}`).catch(() => {}));
  const campana = await api('POST', '/marketing/campanas', { nombre: `Tabla prueba ${RUN}`, plantilla_id: plantilla.id, segmento_id: lista.id });
  t.after(() => api('DELETE', `/marketing/campanas/${campana.id}`).catch(() => {}));
  await api('POST', '/marketing/supresion/importar', { filas: [{ email: `tabla.${RUN}@ejemplo.com`, motivo: 'baja' }], fuente: 'hubspot' });
  const sinDatos = await probarTanda(t, TANDA_2);
  assert.deepEqual(sinDatos, [], 'todas tienen que mostrar la tabla');
});

// Tanda 3 (17/12/2026): los tableros. Rankings de Rendimiento y de los Inicio de Dirección y de Producción (tablas
// .dir-tabla). El usuario de prueba pasa a tener «Dirección» mientras dura la prueba, para ver esos Inicio.
const TANDA_3 = [
  { nombre: 'Rendimiento de recorridos', ruta: '/analiticas?t=recorridos', sinTotal: true },
  { nombre: 'Inicio de Dirección', ruta: '/', tabla: 'table.dir-tabla', sinTotal: true, antes: () => localStorage.setItem('crm.inicio.vista', 'comercial') },
  { nombre: 'Inicio de Producción', ruta: '/', tabla: 'table.dir-tabla', sinTotal: true, antes: () => localStorage.setItem('crm.inicio.vista', 'produccion') },
];

test('pantalla tablas, tanda 3: los rankings de los tableros se ordenan', opciones, async (t) => {
  const yo = await api('GET', '/me');
  if (!yo.direccion) {
    await api('PATCH', `/users/${yo.id}`, { direccion: true });
    t.after(() => api('PATCH', `/users/${yo.id}`, { direccion: false }).catch(() => {}));
  }
  // Un negocio ganado hoy y un pedido en curso, para que los Inicio tengan sus tablas.
  const negocio = await api('POST', '/records/deal', { props: { dealname: `Tabla prueba ${RUN}`, pipeline: 'default', dealstage: 'appointmentscheduled', amount: 1000 } });
  await api('PATCH', `/records/deal/${negocio.id}`, { props: { dealstage: 'closedwon' } });
  await api('POST', '/records/order', { props: { hs_order_name: `Tabla prueba ${RUN}`, unidad_de_negocio: 'FORMAS SHOP' } });
  const sinDatos = await probarTanda(t, TANDA_3);
  assert.ok(!sinDatos.includes('Inicio de Dirección'), 'Inicio de Dirección tiene que mostrar sus tablas');
  assert.ok(!sinDatos.includes('Inicio de Producción'), 'Inicio de Producción tiene que mostrar «Por unidad de negocio»');
});

test.after(async () => { await navegador?.close(); });
