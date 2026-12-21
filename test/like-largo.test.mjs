// Buscadores con texto largo: D1 corta con «LIKE or GLOB pattern too complex» si el patrón de LIKE pasa de 50 bytes
// (pasó en Empresas al pegar un texto largo en el buscador). src/worker/like.ts recorta el texto para que entre.
// Las dos primeras pruebas no necesitan el CRM corriendo; la última va contra `npm run dev` (ver api.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LIKE_MAX_BYTES, likeContiene, likeEmpieza, likeTermina } from '../src/worker/like.ts';

const bytes = (s) => Buffer.byteLength(s, 'utf8');

test('el patrón nunca pasa de 50 bytes y no corta letras por la mitad', () => {
  const largo = 'Distribuidora de artículos de librería y papelería ñandú '.repeat(3);
  for (const f of [likeContiene, likeEmpieza, likeTermina]) {
    const p = f(largo);
    assert.ok(bytes(p) <= LIKE_MAX_BYTES, `${f.name}: ${bytes(p)} bytes`);
    assert.ok(!p.includes('\uFFFD'), `${f.name} cortó una letra`);
    assert.ok(bytes(p) >= LIKE_MAX_BYTES - 2, `${f.name} recortó de más`);
  }
  assert.ok(likeContiene(largo).startsWith('%Distribuidora de art'));
  assert.ok(likeTermina(largo).endsWith('ñandú '));
  assert.equal(bytes(likeContiene('ñ'.repeat(40))), 2 + 48);
  // Lo corto queda igual que antes.
  assert.equal(likeContiene('acme'), '%acme%');
  assert.equal(likeEmpieza('316'), '316%');
  assert.equal(likeTermina('abc'), '%abc');
  assert.equal(likeContiene(null), '%%');
});

test('ningún patrón de LIKE del servidor se arma a mano con el texto buscado', () => {
  const dir = new URL('../src/worker/', import.meta.url);
  const malos = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && x !== 'like.ts')) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((l, i) => {
      // `%${texto}%`, `%${texto}` o `${texto}%` dentro de un bind: usar likeContiene / likeEmpieza / likeTermina.
      if (/`%\$\{[^`]*`|`\$\{[^`]*\}%`/.test(l) && !/toLocaleString|charCodeAt/.test(l)) malos.push(`${f}:${i + 1}: ${l.trim()}`);
    });
  }
  assert.deepEqual(malos, [], 'patrones de LIKE sin recortar (pueden pasar los 50 bytes de D1)');
});

const BASE = process.env.CRM_URL ?? 'http://localhost:8787';
test('buscar un texto de más de 50 letras en las listas contesta bien', async (t) => {
  const vivo = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!vivo) return t.skip('sin el CRM corriendo');
  const q = encodeURIComponent('una búsqueda muy larga pegada en el buscador de empresas del Hub');
  for (const path of [`/records/company?q=${q}`, `/records/contact?q=${q}`, `/records/order?q=${q}`, `/search?q=${q}`, `/tasks?q=${q}`]) {
    const res = await fetch(`${BASE}/api${path}`);
    assert.equal(res.status, 200, `${path}: ${await res.text()}`);
  }
});
