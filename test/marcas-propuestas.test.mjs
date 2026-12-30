// Qué marcas propone el Hub (src/worker/marcasPropuestas.ts, docs/MARCAS.md). Sin servidor. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidatas } from '../src/worker/marcasPropuestas.ts';

const empresas = [
  { id: 1, nombre: 'Grupo Lunaria SA', grupo: null, personas: ['Marta Quiroga'] }, { id: 2, nombre: 'Tienda Sur', grupo: null, personas: [] },
  { id: 3, nombre: 'Lácteos Alba', grupo: 9, personas: [] }, { id: 4, nombre: 'Alba Logística', grupo: 9, personas: [] },
];
const neg = (company_id, ...ts) => ts.map((texto) => ({ company_id, texto, de: 'negocio' }));
const nombres = (r, id) => r.filter((x) => x.company_id === id).map((x) => x.nombre).sort();

test('propone lo que se repite en un cliente y no aparece en otros', () => {
  const r = candidatas(empresas, [
    ...neg(1, 'Solarix - Remeras', 'Reposición gorras Solarix', 'Casa Nube | Posavasos evento', 'Bolsas Casa Nube', 'Lunaria posavasos', 'Quiroga Marta tazas', 'Quiroga lapiceras', 'Posavasos 2026'),
    ...neg(2, 'Posavasos', 'Mochilas'), { company_id: 1, texto: 'Color | solarix-color', de: 'logo' },
  ]);
  assert.deepEqual(nombres(r, 1), ['Casa Nube', 'Solarix']);
  assert.match(r.find((x) => x.nombre === 'Solarix').origen, /^En 2 negocios/);
});

test('con una sola, o si ya está o se descartó, no propone', () => {
  const uno = neg(1, 'Solarix remeras', 'Solarix gorras');
  assert.deepEqual(candidatas(empresas, uno), []);
  const dos = [...uno, ...neg(1, 'Brumal tazas', 'Brumal vasos')];
  assert.deepEqual(nombres(candidatas(empresas, dos, new Map([[1, new Set(['solarix'])]])), 1), ['Brumal']);
});

test('en un grupo, cada marca una vez: en la empresa que más la nombra', () => {
  const r = candidatas(empresas, [...neg(3, 'Tamboril tazas', 'Tamboril gorras', 'Tamboril vasos', 'Ferrana kit', 'Ferrana agenda'), ...neg(4, 'Tamboril bolsas', 'Tamboril buzos', 'Ostral tazas', 'Ostral vasos')]);
  assert.deepEqual([nombres(r, 3), nombres(r, 4)], [['Ferrana', 'Tamboril'], ['Ostral']]);
});

test('una marca no se pierde porque otro cliente la nombró una vez, y las siglas, áreas y lugares no se proponen', () => {
  const empresas = [{ id: 1, nombre: 'Grupo Lunaria', grupo: null, personas: [] }, { id: 2, nombre: 'Otra', grupo: null, personas: [] }];
  const de = (company_id, ...textos) => textos.map((texto) => ({ company_id, texto, de: 'negocio' }));
  const salen = candidatas(empresas, [
    ...de(1, 'VASOS SOLARIX', 'GORRAS SOLARIX', 'REMERAS SOLARIX', 'BOLSAS SOLARIX', 'TAZAS LA MARMITA', 'KIT LA MARMITA', 'CINTAS TIP TOP', 'TERMOS TIP TOP',
      'Materiales DPP', 'Cuadernos DPP', 'Boligrafos Cardio', 'Kit Cardio', 'REGALOS SAN TELMO', 'CHOMBAS SAN TELMO', 'Stand Alfa Brisa', 'Taza Alfa Brisa', 'Stand Brisa Norte', 'Taza Brisa Norte'),
    ...de(2, 'Bolso Solarix')]);
  const nombres = salen.map((c) => c.nombre);
  for (const n of ['SOLARIX', 'LA MARMITA', 'TIP TOP']) assert.ok(nombres.includes(n), n);
  assert.ok(!nombres.some((n) => /DPP|Cardio|TELMO|Bolsa/i.test(n)), nombres.join());
  assert.equal(nombres.filter((n) => /Brisa/.test(n)).length, 1, nombres.join());
});
