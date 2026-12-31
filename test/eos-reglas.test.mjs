// Las reglas de EOS (src/eosReglas.ts): el reloj de la reunión, las semanas del tablero, las rocas y la nota. Sin servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASUNTOS, atrasoMin, CIERRE, diaSemana, enMeta, esperadoHoy, estadoRoca, finAlSeguir, finDeParte, instanteAr, lunesDe, MINUTOS, nivelNota, reloj, segundosQueQuedan, semanasCerradas, total, verNota, enLineas } from '../src/eosReglas.ts';

const t = (h) => instanteAr('2027-01-11', h), iso = (x) => new Date(x).toISOString();
const r = { inicio: iso(t('12:00')), fin: iso(t('13:30')), minutos: MINUTOS, paso: 0, paso_desde: iso(t('12:00')), paso_fin: iso(t('12:05')) };

test('las semanas del tablero son lunes a domingo cerradas, también en el cambio de año', () => {
  assert.equal(diaSemana('2027-01-11'), 1);
  assert.equal(diaSemana('2027-01-10'), 7);
  assert.equal(lunesDe('2027-01-01'), '2026-12-28');
  assert.deepEqual(semanasCerradas('2027-01-11', 3), ['2027-01-04', '2026-12-28', '2026-12-21']);
  assert.deepEqual(semanasCerradas('2027-01-10', 2), ['2026-12-28', '2026-12-21'], 'el domingo la semana todavía no cerró');
});

test('en hora, cada parte dura lo suyo y Asuntos termina para que el cierre termine a la hora prevista', () => {
  assert.equal(total(MINUTOS), 90);
  assert.equal(finDeParte(r, 1, t('12:05')), t('12:10'));
  assert.equal(finDeParte(r, ASUNTOS, t('12:25')), t('13:20'));
  assert.equal(finDeParte(r, CIERRE, t('13:20')), t('13:30'));
});

test('empezar tarde o pasarse en una parte sale de Asuntos, no del cierre', () => {
  assert.equal(finDeParte(r, ASUNTOS, t('12:40')), t('13:20'), 'empezó 15 minutos después: Asuntos dura 40');
  assert.equal(finDeParte(r, ASUNTOS, t('13:25')), t('13:26'), 'aunque no quede tiempo, un minuto');
  assert.equal(finDeParte(r, CIERRE, t('13:26')), t('13:31'), 'el cierre conserva al menos la mitad');
});

test('la pausa: la parte recupera lo que le quedaba, y Asuntos termina igual a su hora', () => {
  const p = { ...r, pausada_at: iso(t('12:03')) };
  assert.equal(segundosQueQuedan(p, t('12:50')), 120, 'en pausa el reloj no se mueve');
  assert.equal(finAlSeguir(p, t('12:10')), t('12:12'));
  const a = { ...r, paso: ASUNTOS, paso_fin: iso(t('13:20')), pausada_at: iso(t('13:00')) };
  assert.equal(finAlSeguir(a, t('13:05')), t('13:20'));
});

test('el atraso se cuenta contra la hora prevista y nunca es negativo', () => {
  assert.equal(atrasoMin({ prevista: iso(t('12:00')), inicio: iso(t('12:12')) }), 12);
  assert.equal(atrasoMin({ prevista: iso(t('12:00')), inicio: iso(t('11:58')) }), 0);
  assert.equal(atrasoMin({ prevista: null, inicio: iso(t('12:12')) }), 0, 'fuera del día de siempre no hay atraso');
});

test('la meta es piso o techo, y sin dato no está ni bien ni mal', () => {
  assert.equal(enMeta(25, 25, 'min'), true);
  assert.equal(enMeta(24, 25, 'min'), false);
  assert.equal(enMeta(6, 5, 'max'), false);
  assert.equal(enMeta(null, 5, 'max'), null);
  assert.equal(enMeta(3, null, 'min'), null);
});

test('una roca va en camino por sus hitos o por su número, y avisar un riesgo no la pone en verde', () => {
  const base = { estado: 'abierta', desde: '2027-01-01', vence: '2027-03-31', hitos: [] }, hoy = '2027-02-15';
  assert.equal(estadoRoca(base, hoy), 'camino');
  assert.equal(estadoRoca({ ...base, riesgo: 'falta gente' }, hoy), 'riesgo');
  const vencido = { ...base, riesgo: 'falta gente', hitos: [{ vence: '2027-02-10', hecho_at: null }] };
  assert.equal(estadoRoca(vencido, hoy), 'fuera');
  assert.equal(estadoRoca({ ...vencido, hitos: [{ vence: '2027-02-10', hecho_at: 'x' }] }, hoy), 'riesgo');
  assert.equal(estadoRoca({ ...base, vence: '2027-02-14' }, hoy), 'fuera');
  assert.equal(estadoRoca({ ...vencido, estado: 'hecha' }, hoy), 'hecha');
  const num = { ...base, desde: '2027-01-01', vence: '2027-04-01', num_desde: 40, num_meta: 60 };
  assert.equal(esperadoHoy(num, '2027-02-15'), 50);
  assert.equal(estadoRoca(num, hoy, { valor: 50, hasta: '2027-02-15' }), 'camino');
  assert.equal(estadoRoca(num, hoy, { valor: 49, hasta: '2027-02-15' }), 'fuera');
  assert.equal(estadoRoca({ ...num, num_desde: 60, num_meta: 40 }, hoy, { valor: 49, hasta: '2027-02-15' }), 'camino', 'también cuando tiene que bajar');
});

test('la animación de la nota cambia según el promedio', () => {
  assert.deepEqual([10, 9.4, 8, 6].map(nivelNota), [3, 2, 1, 0]);
  assert.equal(verNota(9.4), '9,4');
  assert.equal(verNota(10), '10');
  assert.equal(reloj(125), '2:05');
  assert.equal(reloj(-61), '−1:01');
});

test('lo que se habló, en renglones: corta cuando cambia la voz, en un silencio largo y no deja párrafos eternos', () => {
  const w = (text, start, speaker_id = 'a', type = 'word') => ({ text, start, end: start + 0.3, speaker_id, type });
  assert.deepEqual(enLineas([w('Hola', 0), w(' ', 0.3, 'a', 'spacing'), w('equipo.', 0.5), w('(risas)', 1, 'a', 'audio_event'), w('Buen', 1.2, 'b'), w('día.', 1.5, 'b'), w('Sigo', 9, 'b')]),
    [{ s: 0, q: 'a', t: 'Hola equipo.' }, { s: 1, q: 'b', t: 'Buen día.' }, { s: 9, q: 'b', t: 'Sigo' }]);
  const largo = enLineas(Array.from({ length: 300 }, (_, i) => w(i % 10 === 9 ? 'fin.' : 'palabra', i * 0.4)));
  assert.ok(largo.length > 5 && largo.every((l) => l.t.length < 520 && l.t.endsWith('fin.')));
  assert.deepEqual(enLineas([]), []);
});
