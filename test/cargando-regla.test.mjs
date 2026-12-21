// Una sola carga en todo el Hub (Rodrigo 18/12/2026: «cuando carga la tabla de producción no aparece el loader del hub,
// habría que tener consistencia y en todas las cargas que ese ícono sea el por defecto»). Mientras se espera algo, va el
// logo del Hub animado (Cargando, web/src/lib.tsx): grande en el lugar de una lista o un panel, `chico` en un renglón e
// `icono` donde antes giraba una ruedita. Esta prueba no necesita el servidor: lee las pantallas y falla si aparece un
// «Cargando…»/«Buscando…» suelto (texto sin el logo) o una ruedita propia (className="spinner" vacía o un borde que gira).
//
// Los botones que cambian su texto mientras trabajan («Cargando…» en «Cargar», «Buscando…» en «Buscar facturas ahora»,
// «Cargar más») no son cargas de pantalla: el botón ya muestra que está ocupado. Van en BOTONES por archivo y cantidad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// La app del chofer (web/chofer) es aparte: tiene su barra de avance propia para las fotos que manda.
const RAIZ = new URL('../web/', import.meta.url).pathname;
const archivos = [];
const recorrer = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== 'node_modules' && f !== 'public') recorrer(p); } else if (/\.tsx$/.test(f)) archivos.push(p); } };
recorrer(join(RAIZ, 'src'));

// Texto de espera: «Cargando…», «Buscando las ideas…», «Calculando…»…
const ESPERA = /(Cargando|Buscando|Calculando|Leyendo|Trayendo)[^'"`<>{}]*…/;
// Las líneas de un botón (<button, className="btn…", <Boton…, onClick) no cuentan. Lo demás que se permite, por archivo y
// cantidad, con el motivo:
const BOTONES = {
  'src/pages/Board.tsx': 1,             // «Cargar más» (el texto del botón, en su propia línea)
  'src/pages/PropBoard.tsx': 1,         // «Cargar más»
  'src/ContactarCliente.tsx': 1,        // «Escribirle» (el texto del botón)
  'src/pages/Produccion.tsx': 1,        // «Traer pedidos nuevos» (el texto del botón)
  'src/pages/Settings.tsx': 1,          // «Traer fotos de Google» (el texto del botón)
  'src/pages/RecordPage.tsx': 1,        // `empty` de los productos: se muestra con <Cargando chico texto={empty} />
  'src/pages/CronogramaRuta.tsx': 1,    // etiqueta «Buscando en el mapa…» de una parada
  'src/pages/PedidosProductos.tsx': 1,  // comentario
};

test('las esperas usan el logo del Hub (Cargando), no un texto suelto', () => {
  const sueltos = {};
  for (const f of archivos) {
    const rel = relative(RAIZ, f);
    if (rel === 'src/lib.tsx') continue;   // Cargando mismo y el aviso de base ocupada (que usa el logo)
    const lineas = readFileSync(f, 'utf8').split('\n');
    lineas.forEach((l, i) => {
      if (!ESPERA.test(l)) return;
      // Con el logo en la misma línea (Cargando texto="…") o el texto que se le pasa a VistaPdf (que lo muestra con el logo).
      if (/<button|className="btn|<Boton|onClick/.test(l)) return;
      if (/<Cargando\b/.test(l) || /cargando=["{]/.test(l) || /cargando = '/.test(l) || /texto=\{?[`'"]/.test(l)) return;
      (sueltos[rel] ??= []).push(`${i + 1}: ${l.trim().slice(0, 140)}`);
    });
  }
  const fuera = Object.entries(sueltos).filter(([rel, ls]) => ls.length > (BOTONES[rel] ?? 0));
  assert.deepEqual(fuera, [], 'Esperas con texto suelto: usá <Cargando texto="…" /> (o chico / icono).');
  for (const [rel, n] of Object.entries(BOTONES)) {
    assert.ok((sueltos[rel]?.length ?? 0) >= n, `${rel}: ya no tiene tantas, bajá el número en BOTONES`);
  }
});

test('no hay ruedas propias: donde giraba una, va el logo (Cargando icono)', () => {
  const ruedas = [];
  for (const f of archivos) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/<span className="spinner"[^>]*\/>/g)) ruedas.push(`${relative(RAIZ, f)}: ${m[0]}`);
  }
  assert.deepEqual(ruedas, []);
  const css = readFileSync(join(RAIZ, 'src/styles.css'), 'utf8');
  const bordes = css.split('\n').filter((l) => /border-top-color/.test(l) && /animation: girar/.test(l));
  assert.deepEqual(bordes, [], 'Una ruedita de CSS (borde que gira): usá <Cargando icono />.');
});

test('la tabla de Producción espera con el logo del Hub', () => {
  const s = readFileSync(join(RAIZ, 'src/pages/Produccion.tsx'), 'utf8');
  assert.match(s, /<Cargando texto="Cargando la producción…" \/>/);
});
