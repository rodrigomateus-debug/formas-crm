// Regla de tablas del Hub (docs/TABLAS.md, 17/12/2026). Pedido de Rodrigo: «que se pueda ordenar por columna. De hecho
// tenemos que hacer una regla para las tablas, que este tipo de cosas obvias no se nos pasen».
//
// Esta prueba no necesita el servidor: lee el código de la pantalla (web/src) y falla si aparece una tabla que no se
// puede ordenar por columna. Cada `<table>` tiene que cumplir una de estas:
// - Usar `ThOrden` (web/src/tablas.tsx) en sus encabezados: es lo normal.
// - Ordenar en el servidor con su propio encabezado (ObjectIndex y Producción: el orden viaja en la vista guardada).
// - Llevar `data-sin-orden="motivo"`: tablas que no son listas (el detalle de una factura, una tabla dentro de un mail,
//   las etapas en el orden del embudo). El motivo es obligatorio y se lee en el código.
// - Estar en PENDIENTES, con la tanda en la que se arregla. Esa lista solo puede achicarse: si una tabla pendiente se
//   arregla, hay que sacarla de acá (la prueba avisa), y una tabla nueva nunca entra a la lista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const RAIZ = new URL('../web/src/', import.meta.url).pathname;

// Tablas que todavía no se ordenan, al 17/12/2026, por archivo: cuántas y en qué tanda se arreglan (docs/TABLAS.md).
const PENDIENTES = {
  'pages/Tasks.tsx': { tablas: 1, tanda: 1 },
  'pages/Documentos.tsx': { tablas: 3, tanda: 1 },
  'pages/FacturacionBandeja.tsx': { tablas: 1, tanda: 1 },
  'pages/NoConformidades.tsx': { tablas: 1, tanda: 1 },
  'pages/RecorridosMuestras.tsx': { tablas: 1, tanda: 1 },
  'pages/RecorridosDestinos.tsx': { tablas: 1, tanda: 1 },
  'pages/Consultas.tsx': { tablas: 2, tanda: 1 },
  'pages/Charla.tsx': { tablas: 1, tanda: 1 },
  'pages/Campanas.tsx': { tablas: 1, tanda: 2 },
  'pages/Plantillas.tsx': { tablas: 1, tanda: 2 },
  'pages/Segmentos.tsx': { tablas: 2, tanda: 2 },
  'pages/EmailMarketing.tsx': { tablas: 2, tanda: 2 },
  'pages/Settings.tsx': { tablas: 8, tanda: 2 },
  'pages/SaludHub.tsx': { tablas: 1, tanda: 2 },
  'pages/Rendimiento.tsx': { tablas: 2, tanda: 3 },
  'pages/InicioDireccion.tsx': { tablas: 4, tanda: 3 },
  'pages/InicioProduccion.tsx': { tablas: 3, tanda: 3 },
  'pages/Cronograma.tsx': { tablas: 1, tanda: 3 },
  'pages/Direcciones.tsx': { tablas: 1, tanda: 3 },
  'pages/Facturacion.tsx': { tablas: 3, tanda: 3 },
  'pages/EditorMail.tsx': { tablas: 1, tanda: 3 },
};

// Listas que ordenan en el servidor, con el orden guardado en la vista (se reconocen por cómo llaman al orden).
const ORDEN_EN_SERVIDOR = { 'pages/ObjectIndex.tsx': /sortBy\(/, 'pages/Produccion.tsx': /onOrden\(/ };

function archivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivos(p) : /\.(tsx|jsx)$/.test(n) ? [p] : [];
  });
}

// Cada <table …> … </table> del archivo, con su etiqueta de apertura.
function tablas(src) {
  const out = [];
  const re = /<table\b[^>]*>/g;
  let m;
  while ((m = re.exec(src))) {
    const fin = src.indexOf('</table>', m.index);
    out.push({ etiqueta: m[0], cuerpo: src.slice(m.index, fin < 0 ? undefined : fin), linea: src.slice(0, m.index).split('\n').length });
  }
  return out;
}

function revisar() {
  const sinOrden = {}, problemas = [];
  for (const p of archivos(RAIZ)) {
    const rel = relative(RAIZ, p).replaceAll('\\', '/');
    const src = readFileSync(p, 'utf8');
    for (const t of tablas(src)) {
      if (/<ThOrden\b/.test(t.cuerpo)) continue;
      if (ORDEN_EN_SERVIDOR[rel]?.test(t.cuerpo)) continue;
      const motivo = /data-sin-orden=(?:"([^"]*)"|'([^']*)')/.exec(t.etiqueta);
      if (motivo) {
        if ((motivo[1] ?? motivo[2]).trim().length < 8) problemas.push(`${rel}:${t.linea}: data-sin-orden necesita el motivo escrito`);
        continue;
      }
      (sinOrden[rel] ??= []).push(t.linea);
    }
  }
  return { sinOrden, problemas };
}

test('toda tabla del Hub se puede ordenar por columna (o dice por qué no)', () => {
  const { sinOrden, problemas } = revisar();
  assert.deepEqual(problemas, []);
  const nuevas = [];
  for (const [rel, lineas] of Object.entries(sinOrden)) {
    const permitidas = PENDIENTES[rel]?.tablas ?? 0;
    if (lineas.length > permitidas) {
      nuevas.push(`${rel} (líneas ${lineas.join(', ')}): ${lineas.length} tabla(s) sin ordenar${permitidas ? `, y solo ${permitidas} estaban pendientes` : ''}`);
    }
  }
  assert.deepEqual(nuevas, [], 'Hay tablas que no se pueden ordenar por columna. Usá ThOrden y useOrden de web/src/tablas.tsx '
    + '(ver docs/TABLAS.md), o, si no es una lista, poné data-sin-orden="motivo" en el <table>.');
});

test('la lista de tablas pendientes está al día (solo se achica)', () => {
  const { sinOrden } = revisar();
  const sobran = Object.entries(PENDIENTES)
    .filter(([rel, p]) => (sinOrden[rel]?.length ?? 0) < p.tablas)
    .map(([rel, p]) => `${rel}: figuran ${p.tablas} pendientes y quedan ${sinOrden[rel]?.length ?? 0}`);
  assert.deepEqual(sobran, [], 'Se arreglaron tablas pendientes: bajá el número (o sacá el archivo) de PENDIENTES en test/tablas-regla.test.mjs.');
});

test('el orden común: vacíos al final, números de mayor a menor al primer clic, textos como en castellano', async () => {
  // tablas.tsx es TypeScript: se le sacan los tipos lo justo para probar las funciones puras sin compilar el proyecto.
  const ts = await import('typescript').catch(() => null);
  if (!ts) return;
  const src = readFileSync(join(RAIZ, 'tablas.tsx'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    .replace(/^import .*$/gm, '').replace(/^export function (useOrden|ThOrden)[\s\S]*?^}\n/gm, '');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const filas = [{ n: 'Óptima', u: 3 }, { n: 'acme', u: null }, { n: 'Pedido 10', u: 12 }, { n: 'Pedido 9', u: 0 }, { n: '', u: 5 }];
  const cols = { n: (f) => f.n, u: (f) => f.u };
  assert.deepEqual(mod.ordenarFilas(filas, cols, { col: 'n', dir: 'asc' }).map((f) => f.n), ['acme', 'Óptima', 'Pedido 9', 'Pedido 10', '']);
  assert.deepEqual(mod.ordenarFilas(filas, cols, { col: 'n', dir: 'desc' }).map((f) => f.n), ['Pedido 10', 'Pedido 9', 'Óptima', 'acme', '']);
  assert.deepEqual(mod.ordenarFilas(filas, cols, { col: 'u', dir: 'desc' }).map((f) => f.u), [12, 5, 3, 0, null]);
  assert.deepEqual(mod.ordenarFilas(filas, cols, { col: 'u', dir: 'asc' }).map((f) => f.u), [0, 3, 5, 12, null]);
  assert.equal(mod.dirInicial(filas, cols.u), 'desc');
  assert.equal(mod.dirInicial(filas, cols.n), 'asc');
});
