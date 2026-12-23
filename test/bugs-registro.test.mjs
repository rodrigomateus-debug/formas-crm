// Registro de bugs (docs/BUGS.md): lo leen Claude y Codex antes de tocar código, así que no puede mandar a algo que ya no
// existe. Esta prueba no necesita el servidor: controla que las pruebas, los archivos y los links que nombra existan, que
// cada entrada diga cómo se cuida, y que CLAUDE.md (Claude) y AGENTS.md (Codex) apunten al registro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const RAIZ = new URL('../', import.meta.url).pathname;
const leer = (f) => readFileSync(RAIZ + f, 'utf8');
const sinCodigo = (md) => md.replace(/```[\s\S]*?```/g, '');
const bugs = sinCodigo(leer('docs/BUGS.md'));

// El ancla que arma GitHub con un título.
const ancla = (t) => t.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anclas = (md) => new Set([...sinCodigo(md).matchAll(/^#{1,6} (.+)$/gm)].map((m) => ancla(m[1])));

test('las pruebas y los archivos que nombra el registro existen', () => {
  const rutas = [...new Set([...bugs.matchAll(/`((?:src|web|test|scripts|docs|migrations)\/[\w./-]+\.\w+)`/g)].map((m) => m[1]))];
  assert.ok(rutas.length > 10, 'no encontré las rutas: ¿cambió el formato?');
  assert.deepEqual(rutas.filter((r) => !existsSync(RAIZ + r)), [], 'docs/BUGS.md nombra archivos que no existen: corregí esas entradas.');
});

test('los links del registro llevan a un documento y un título que existen', () => {
  const rotos = [...bugs.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((l) => !/^https?:/.test(l)).filter((l) => {
    const [archivo, titulo] = l.split('#');
    const f = archivo ? `docs/${archivo}` : 'docs/BUGS.md';
    return !existsSync(RAIZ + f) || (titulo && !anclas(leer(f)).has(decodeURIComponent(titulo)));
  });
  assert.deepEqual(rotos, [], 'docs/BUGS.md tiene links rotos.');
});

test('cada entrada dice con qué prueba se cuida (o que falta) y está en «Reglas cortas»', () => {
  const entradas = bugs.split(/^### /m).slice(1).map((e) => e.split(/^## /m)[0]);
  for (const e of entradas) {
    const titulo = e.split('\n')[0];
    assert.match(e, /Pruebas?(\.\*\*|:)/, `«${titulo}» no dice qué prueba la cuida.`);
    assert.ok(bugs.includes(`](#${ancla(titulo)})`), `«${titulo}» no está en «Reglas cortas».`);
  }
});

test('Claude y Codex llegan al registro', () => {
  for (const f of ['CLAUDE.md', 'AGENTS.md']) assert.ok(leer(f).includes('docs/BUGS.md'), `${f} no apunta a docs/BUGS.md.`);
});
