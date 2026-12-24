// Reglas de diseño y de producto (docs/DISENO.md y docs/PRODUCTO.md): se leen antes de tocar una pantalla o una función, así
// que no pueden nombrar algo que ya no existe. No necesita el servidor: controla que los archivos, los links y las piezas que
// nombran existan, y que CLAUDE.md (Claude) y AGENTS.md (Codex) apunten a los dos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const leer = (f) => readFileSync(RAIZ + f, 'utf8');
const REGLAS = ['docs/DISENO.md', 'docs/PRODUCTO.md'];

// El ancla que arma GitHub con un título.
const ancla = (t) => t.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anclas = (md) => new Set([...md.matchAll(/^#{1,6} (.+)$/gm)].map((m) => ancla(m[1])));

for (const doc of REGLAS) {
  test(`${doc}: los archivos y los links que nombra existen`, () => {
    const md = leer(doc);
    const rutas = [...md.matchAll(/`((?:src|web|test|docs)\/[\w./-]+\.\w+)`/g)].map((m) => m[1]);
    assert.deepEqual(rutas.filter((r) => !existsSync(RAIZ + r)), [], `${doc} nombra archivos que no existen.`);
    const links = [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
    assert.ok(links.length > 2, 'no encontré los links: ¿cambió el formato?');
    const rotos = links.filter((l) => {
      const [archivo, titulo] = l.split('#');
      return !existsSync(`${RAIZ}docs/${archivo}`) || (titulo && !anclas(leer(`docs/${archivo}`)).has(decodeURIComponent(titulo)));
    });
    assert.deepEqual(rotos, [], `${doc} tiene links rotos.`);
  });
}

test('las piezas que nombra docs/DISENO.md existen', () => {
  const fuentes = readdirSync(`${RAIZ}web/src`).filter((f) => /\.tsx?$/.test(f)).map((f) => leer(`web/src/${f}`)).join('\n');
  const piezas = [...leer('docs/DISENO.md').matchAll(/`([A-Za-z]+)`/g)].map((m) => m[1]);
  assert.ok(piezas.length > 3, 'no encontré las piezas: ¿cambió el formato?');
  assert.deepEqual(piezas.filter((p) => !new RegExp(`export (?:function|const) ${p}\\b`).test(fuentes)), [], 'esas piezas ya no existen en web/src.');
});

test('Claude y Codex llegan a las reglas', () => {
  for (const f of ['CLAUDE.md', 'AGENTS.md']) for (const doc of REGLAS) assert.ok(leer(f).includes(doc), `${f} no apunta a ${doc}.`);
});
