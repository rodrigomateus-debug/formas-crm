// Los links que se pegan en EOS y el «/» para buscar (src/eosLinks.ts, docs/EOS.md «Vínculos»). Sin Worker. Todo inventado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buscando, linkSano, nombreDeLink, registroDeLink } from '../src/eosLinks.ts';

test('solo valen links https, sin usuario ni clave adentro', () => {
  assert.equal(linkSano(' https://docs.google.com/document/d/abc/edit '), 'https://docs.google.com/document/d/abc/edit');
  for (const v of ['http://ejemplo.com', 'javascript:alert(1)', 'https://ana:clave@ejemplo.com', 'https://a b.com', 'https://localhost', 'https://x.com/"><b>', 'nada', '', null, 7, `https://x.com/${'a'.repeat(2100)}`]) assert.equal(linkSano(v), null, String(v).slice(0, 40));
});
test('el link queda con el tipo de página, y se puede cambiar', () => {
  for (const [v, n] of [['https://docs.google.com/document/d/1/edit', 'Documento de Google'], ['https://docs.google.com/spreadsheets/d/1', 'Planilla de Google'], ['https://docs.google.com/presentation/d/1', 'Presentación de Google'],
    ['https://drive.google.com/drive/folders/1', 'Carpeta de Drive'], ['https://drive.google.com/file/d/1/view', 'Archivo de Drive'], ['https://claude.ai/artifact/abc', 'Página de Claude'], ['https://www.ejemplo.com.ar/x', 'ejemplo.com.ar']]) assert.equal(nombreDeLink(v), n);
});
test('el link de una ficha de este Hub es esa ficha', () => {
  const hub = ['https://hub.ejemplo.com'];
  assert.equal(registroDeLink('https://hub.ejemplo.com/orders/123', hub), 123);
  assert.equal(registroDeLink('https://hub.ejemplo.com/deals/9?tab=x#y', hub), 9);
  assert.equal(registroDeLink('https://otro.com/orders/123', hub), null);
  assert.equal(registroDeLink('https://hub.ejemplo.com/orders', hub), null);
  assert.equal(registroDeLink('https://hub.ejemplo.com/eos/5', hub), null);
});
test('«/» busca solo al empezar una palabra y hasta donde se está escribiendo', () => {
  assert.deepEqual(buscando('Se atrasa /bodega'), { q: 'bodega', desde: 10 });
  assert.deepEqual(buscando('/bodega del sur'), { q: 'bodega del sur', desde: 0 });
  assert.deepEqual(buscando('Ver /'), { q: '', desde: 4 });
  assert.deepEqual(buscando('Ver /bod y más', 8), { q: 'bod', desde: 4 });
  for (const v of ['mail y/o llamado', 'el 10/01', 'https://x.com/a', 'nada', 'con / sin']) assert.equal(buscando(v), null, v);
});
