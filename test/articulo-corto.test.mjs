// El artículo en una palabra para el mail al impresor (src/worker/articuloCorto.ts), con nombres como los de los catálogos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { articuloCorto, nombreParaImpresor, resumenArticulos } from '../src/worker/articuloCorto.ts';

test('qué es el producto, en plural', () => {
  for (const [nombre, varios] of [
    ['Gorro Santa Fe Mesh Combinado Blanco - Azul - Algodon/Poliest - Zecat', 'Gorros'], ["BOLÍGRAFO 'NANDO' - Blanco - CDO", 'Bolígrafos'], ['Boligrafo ACRIL TOUCH 1304AT Blanco', 'Bolígrafos'],
    ['Contigo vaso térmico Huron 2.0 Gris Oscuro', 'Vasos'], ['ECO BOLSA 45X40X10 CON MANIJAS, AZUL CLARO', 'Bolsas'], ['bolso trabajo reforzado', 'Bolsos'], ["SET DE MATE 'MAT&ENZO' - Blanco", 'Sets de mate'],
    ['Set x2 tazas Flat White barista 260 cc', 'Sets x2 tazas'], ['Set de 8 Cubiertos Laguiole', 'Sets de 8 cubiertos'], ['KIT DE ASADO', 'Kits de asado'], ['Set ejecutivo CHARM BOX', 'Set ejecutivo CHARM BOX'],
    ['Tote bag de gabardina negra', 'Tote bags'], ['Mazo de cartas Andes', 'Mazos de cartas'], ['CUELLOS DE VIAJE', 'Cuellos'], ["Power bank 'BATEL' Plata", 'Power banks'],
    // Lo que no se reconoce, o son dos cosas, queda con su nombre.
    ['IW94 BIOBAMBOO Rojo - Nuevas Formas', 'IW94 BIOBAMBOO Rojo'], ['Toallon + Bolsita - Formas', 'Toallon + Bolsita'], ['Libritos para pintar.', 'Libritos para pintar'],
  ]) assert.equal(articuloCorto(nombre).varios, varios, nombre);
});
test('cantidades: se suman los del mismo tipo, con punto de miles y singular', () => {
  assert.deepEqual(resumenArticulos([{ nombre: 'Gorro Negro', cantidad: 5 }, { nombre: 'Lapicera Azul', cantidad: 5000 }, { nombre: 'Lapicera Roja', cantidad: 5000 }, { nombre: 'Mochila', cantidad: 1 }]),
    ['5 Gorros', '10.000 Lapiceras', '1 Mochila']);
});
test('el nombre completo va sin el proveedor ni lo repetido', () => {
  assert.equal(nombreParaImpresor('Mochila Stadt Negro - Negro - Nylon - Zecat'), 'Mochila Stadt Negro - Nylon');
  assert.equal(nombreParaImpresor('Taza Roma - Importadora Sur', ['IMPORTADORA SUR']), 'Taza Roma');
  assert.equal(nombreParaImpresor('Zecat'), 'Zecat');
  assert.equal(nombreParaImpresor('Chomba Lisa - Azul - Zecat - Talle S'), 'Chomba Lisa - Azul - Talle S');
  assert.equal(nombreParaImpresor('Taza Roma (Stocksur)'), 'Taza Roma');
  assert.equal(nombreParaImpresor('Taza Roma (350 cc) - X-Trade'), 'Taza Roma (350 cc)');
});
