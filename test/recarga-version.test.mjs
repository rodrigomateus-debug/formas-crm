// Pantalla abierta desde antes de una publicación: los archivos viejos (Movil-XXXX.js…) ya no están y se veía «Algo falló
// en esta pantalla» (Salud del Hub, 17 y 18/12). web/src/recargaVersion.ts recarga la página sola una vez.
// No necesita el CRM corriendo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

let recargas = 0;
const guardado = new Map();
globalThis.sessionStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, String(v)) };
globalThis.location = { reload: () => { recargas += 1; } };
const { esVersionVieja, importarConRecarga, recargarPorVersionNueva, estaRecargando } = await import('../web/src/recargaVersion.ts');

test('reconoce el archivo que falta en Chrome, Firefox y Safari, y nada más', () => {
  for (const m of ['Failed to fetch dynamically imported module: https://hub.formas.ar/assets/Movil-AbCd1234.js',
    'error loading dynamically imported module: https://hub.formas.ar/assets/App-x.js', 'Importing a module script failed.']) {
    assert.ok(esVersionVieja(new TypeError(m)), m);
  }
  assert.ok(!esVersionVieja(new TypeError("Cannot read properties of undefined (reading 'id')")));
  assert.ok(!esVersionVieja(null));
});

test('con una versión nueva recarga una vez en vez de romper; si vuelve a fallar enseguida, es un error de verdad', async () => {
  const falta = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://hub.formas.ar/assets/Movil-AbCd1234.js'));
  const cargar = importarConRecarga(falta);
  const primera = await Promise.race([cargar().then(() => 'cargó', () => 'error'), new Promise((r) => setTimeout(() => r('esperando'), 30))]);
  assert.equal(primera, 'esperando', 'tiene que quedar esperando la recarga, sin mostrar el error');
  assert.equal(recargas, 1);
  // Ya recargada (página nueva, el mismo sessionStorage):
  const pagina2 = await import('../web/src/recargaVersion.ts?pagina=2');
  await assert.rejects(pagina2.importarConRecarga(falta)(), /dynamically imported module/, 'la segunda vez en el mismo minuto no recarga en bucle');
  assert.equal(recargas, 1);
  // Otros errores pasan de largo.
  await assert.rejects(pagina2.importarConRecarga(() => Promise.reject(new Error('otro')))(), /otro/);
  assert.equal(await pagina2.importarConRecarga(() => Promise.resolve(7))(), 7);
  assert.equal(await pagina2.importarConRecarga(() => Promise.resolve(undefined))(), undefined, 'sin recarga en curso, undefined pasa (error de verdad)');
});

test('si Vite ya recargó por el archivo que falta, el import termina vacío y no rompe la pantalla (reading default)', async () => {
  // Vite (vite:preloadError) cancela el error cuando recargamos y el import() devuelve undefined en vez de fallar.
  guardado.clear();
  const antes = recargas;
  assert.equal(recargarPorVersionNueva(), true, 'lo que hace el aviso vite:preloadError');
  assert.equal(recargas, antes + 1);
  assert.ok(estaRecargando());
  const vacio = importarConRecarga(() => Promise.resolve(undefined));
  const r = await Promise.race([vacio().then((m) => (m === undefined ? 'undefined' : 'cargó'), () => 'error'),
    new Promise((ok) => setTimeout(() => ok('esperando'), 30))]);
  assert.equal(r, 'esperando', 'lazy() leería .default de undefined');
  // Cualquier otro error mientras recarga tampoco se muestra.
  const otro = await Promise.race([importarConRecarga(() => Promise.reject(new Error('x')))().then(() => 'cargó', () => 'error'),
    new Promise((ok) => setTimeout(() => ok('esperando'), 30))]);
  assert.equal(otro, 'esperando');
  assert.equal(recargas, antes + 1, 'no recarga dos veces');
});

test('mientras recarga por versión nueva no se anota nada en Salud del Hub', async () => {
  const enviados = [];
  globalThis.window = { addEventListener() {} };
  globalThis.fetch = (url, op) => { enviados.push([url, op]); return Promise.resolve(); };
  // errores.ts importa './recargaVersion' sin extensión (como lo resuelve Vite): en Node se le agrega «.ts».
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent(
    "export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e; } }"));
  const { avisarError } = await import('../web/src/errores.ts');
  avisarError(new TypeError("Cannot read properties of undefined (reading 'default')"));
  assert.equal(enviados.length, 0);
});

test('toda pantalla que se baja aparte (lazy) recarga sola si se publicó una versión nueva', () => {
  const raiz = fileURLToPath(new URL('../web/src/', import.meta.url));
  const archivos = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? archivos(join(d, f)) : [join(d, f)]));
  const malos = [];
  for (const f of archivos(raiz).filter((x) => /\.tsx?$/.test(x))) {
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (/\blazy\(\s*\(\)\s*=>/.test(l) && !/\.catch\(/.test(l)) malos.push(`${f.slice(raiz.length)}:${i + 1}: ${l.trim()}`);
    });
  }
  assert.deepEqual(malos, [], 'usar lazy(importarConRecarga(() => import(...)))');
});
