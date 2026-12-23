// Prueba de humo del Hub en producción (Salud del Hub, parte 3; pedido de Rodrigo del 17/12/2026; docs/SALUD.md).
//
// Abre las pantallas principales en un navegador de verdad, con el token de un administrador, SOLO PARA MIRAR (no
// aprieta nada ni manda formularios), y revisa en cada una que:
//   - cargue y se dibuje (que no quede en «Abriendo Formas Hub…» ni en «Algo falló en esta pantalla»);
//   - no haya errores de JavaScript sin atrapar;
//   - ninguna llamada a la API del Hub conteste 500 o más.
// Al final deja el resultado en el Hub (POST /api/salud/humo) y cada problema en Salud del Hub con origen «humo».
// Sale con código 1 si algo falló, así GitHub lo marca en rojo y avisa.
//
// El token va solo en las llamadas a /api del Hub (page.route), nunca a otros sitios (fuentes, mapas).
//
// Uso: CRM_URL=https://hub.formas.ar CRM_TOKEN=fcrm_… node scripts/humo.mjs
//      Opcionales: HUMO_MOTIVO (deploy | mañana | manual), HUMO_COMMIT, HUMO_CORRIDA (link a la corrida de GitHub).
import { createRequire } from 'node:module';

// Con require para que encuentre Playwright instalado aparte (en el workflow va con npm i --no-save).
const { chromium } = createRequire(import.meta.url)('playwright');

const base = (process.env.CRM_URL ?? '').replace(/\/$/, '');
const token = process.env.CRM_TOKEN;
if (!base || !token) { console.error('Faltan CRM_URL y CRM_TOKEN.'); process.exit(2); }

// Las pantallas de todos los días. Solo listas y tableros: abrirlas no cambia nada.
const PANTALLAS = ['/', '/tasks', '/contacts', '/companies', '/deals', '/orders', '/produccion', '/cronograma', '/proveedores',
  '/recorridos', '/entregas', '/no-conformidades', '/documentos', '/secuencias', '/productos', '/facturacion', '/marketing', '/analiticas', '/settings'];
const ESPERA_MS = 25_000;

const api = async (metodo, ruta, body) => {
  const r = await fetch(`${base}/api${ruta}`, { method: metodo, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let data = null;
  try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { status: r.status, data };
};

const fallas = [];
const fallo = (pagina, problema) => { fallas.push({ pagina, problema: String(problema).slice(0, 500) }); console.log(`✗ ${pagina}: ${problema}`); };

// 1. Que el Worker conteste y que el token sirva (si no, no tiene sentido abrir pantallas).
const salud = await fetch(`${base}/health`).then((r) => r.status).catch((e) => e.message);
if (salud !== 200) fallo('/health', `El Hub no contesta (${salud})`);
const yo = await api('GET', '/me');
if (yo.status !== 200) fallo('/api/me', `El token no sirve (${yo.status}): ${JSON.stringify(yo.data).slice(0, 200)}`);

let abiertas = 0;
if (!fallas.length) {
  const navegador = await chromium.launch();
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(`${base}/api/**`, (route) => route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }));
  for (const ruta of PANTALLAS) {
    const page = await ctx.newPage();
    const problemas = [];
    page.on('pageerror', (e) => problemas.push(`Error de JavaScript: ${e.message}`));
    page.on('response', (r) => {
      if (r.status() >= 500 && r.url().startsWith(`${base}/api/`)) problemas.push(`La API contestó ${r.status()} en ${new URL(r.url()).pathname}`);
    });
    // Para saber POR QUÉ tarda (el log es público: solo los dos primeros tramos de la ruta, sin ids ni nombres).
    const pedidos = new Map();
    const corta = (u) => { const x = new URL(u); return x.pathname.split('/').slice(0, 4).map((t) => (/\d|\./.test(t) ? '…' : t)).join('/'); };
    page.on('request', (q) => { if (q.url().startsWith(`${base}/api/`)) pedidos.set(q, { ruta: corta(q.url()), desde: Date.now(), ms: null }); });
    const fin = (q) => { const x = pedidos.get(q); if (x && x.ms == null) x.ms = Date.now() - x.desde; };
    page.on('requestfinished', fin);
    page.on('requestfailed', fin);
    const inicio = Date.now();
    const lentos = () => [...pedidos.values()].map((x) => ({ ...x, ms: x.ms ?? Date.now() - x.desde, sigue: x.ms == null }))
      .sort((a, b) => b.ms - a.ms).slice(0, 4).map((x) => `${x.ruta} ${(x.ms / 1000).toFixed(1)} s${x.sigue ? ' (sin respuesta)' : ''}`).join(', ');
    try {
      await page.goto(`${base}${ruta}`, { waitUntil: 'domcontentloaded', timeout: ESPERA_MS });
      // Que se dibuje algo más que la animación de carga.
      await page.waitForFunction(() => {
        const root = document.getElementById('root');
        const texto = root?.innerText ?? '';
        return !!root && root.children.length > 0 && !/Abriendo Formas Hub/.test(texto) && texto.trim().length > 40;
      }, null, { timeout: ESPERA_MS });
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
      if (/\/login/.test(new URL(page.url()).pathname)) problemas.push('Mandó a la pantalla de ingreso (el token no alcanzó)');
      if (await page.getByText('Algo falló en esta pantalla').count()) problemas.push('Se rompió al dibujarse («Algo falló en esta pantalla»)');
    } catch (e) {
      const como = await page.evaluate(() => {
        const t = document.getElementById('root')?.innerText ?? '';
        return `${/Abriendo Formas Hub/.test(t) ? 'seguía en «Abriendo Formas Hub»' : /Cargando/.test(t) ? 'seguía «Cargando…»' : 'texto'} (${t.trim().length} letras)`;
      }, null).catch(() => 'la página no contestó');
      problemas.push(`No terminó de cargar en ${ESPERA_MS / 1000} s (${e.message.split('\n')[0]}); ${como}; API más lentas: ${lentos() || 'ninguna'}`);
    }
    const ms = Date.now() - inicio;
    if (process.env.HUMO_DETALLE) {
      const g = {};
      for (const x of pedidos.values()) { const k = x.ruta.split('/').slice(0, 3).join('/'); g[k] ??= [0, 0, 0]; g[k][0]++; if (x.ms == null) g[k][1]++; else g[k][2] = Math.max(g[k][2], x.ms); }
      console.log(`   ${ruta}: ` + Object.entries(g).map(([k, [n, sin, max]]) => `${k} ×${n}${sin ? ` (${sin} sin respuesta)` : ''} máx ${(max / 1000).toFixed(1)} s`).join(' · '));
    }
    abiertas++;
    if (problemas.length) fallo(ruta, [...new Set(problemas)].join(' · '));
    else console.log(`✓ ${ruta} (${(ms / 1000).toFixed(1)} s${ms > 10_000 ? `; API más lentas: ${lentos()}` : ''})`);
    await page.close();
  }
  await navegador.close();
}

// 2. El resultado al Hub: el resumen y cada problema en Salud del Hub.
const resumen = { paginas: abiertas, fallas, commit: process.env.HUMO_COMMIT || null, corrida: process.env.HUMO_CORRIDA || null, motivo: process.env.HUMO_MOTIVO || 'manual' };
const guardado = await api('POST', '/salud/humo', resumen).catch((e) => ({ status: e.message }));
if (guardado.status !== 200) console.log(`No se pudo guardar el resultado en el Hub (${guardado.status}).`);
for (const f of fallas) {
  await api('POST', '/errores', { origen: 'humo', mensaje: `Prueba de humo: ${f.problema}`, ruta: f.pagina,
    detalle: [resumen.commit && `Versión ${resumen.commit}`, resumen.corrida].filter(Boolean).join('\n') || null }).catch(() => undefined);
}

console.log(fallas.length ? `\n${fallas.length} pantalla(s) con problemas de ${abiertas}.` : `\nLas ${abiertas} pantallas cargaron bien.`);
process.exit(fallas.length ? 1 : 0);
