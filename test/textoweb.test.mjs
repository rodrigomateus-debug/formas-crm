// Limpieza de las descripciones de productos que traen shortcodes de WordPress o HTML (src/worker/textoweb.ts).
// No necesita el servidor: importa la función directo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limpiarTextoWeb } from '../src/worker/textoweb.ts';

test('saca los shortcodes de WPBakery y deja el texto', () => {
  const d = '[vc_row][vc_column][vc_column_text css=".vc_custom_1{margin:0}"]Termo de acero inoxidable 1,2 L.[/vc_column_text][/vc_column][/vc_row]';
  assert.equal(limpiarTextoWeb(d), 'Termo de acero inoxidable 1,2 L.');
});

test('HTML y entidades', () => {
  assert.equal(limpiarTextoWeb('<p>Doble pared&nbsp;&amp; tapa</p><br/>Color: negro'), 'Doble pared & tapa Color: negro');
});

test('deja los corchetes comunes y el texto sin marcas', () => {
  assert.equal(limpiarTextoWeb('Remera [Negro] talle M'), 'Remera [Negro] talle M');
  assert.equal(limpiarTextoWeb('  Taza 350 ml  '), 'Taza 350 ml');
  assert.equal(limpiarTextoWeb('[caption id="1"]Foto[/caption] Gorra'), 'Foto Gorra');
});

test('vacío o solo marcas queda en null', () => {
  assert.equal(limpiarTextoWeb(null), null);
  assert.equal(limpiarTextoWeb('[vc_row][/vc_row]'), null);
});
