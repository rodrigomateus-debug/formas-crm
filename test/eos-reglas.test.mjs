// Las reglas de EOS (src/eosReglas.ts): el reloj de la reunión, las semanas del tablero, las rocas y la nota. Sin servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASUNTOS, atrasoMin, CIERRE, diaSemana, enMeta, esperadoHoy, estadoRoca, finAlSeguir, finDeParte, instanteAr, lunesDe, MINUTOS, nivelNota, reloj, segundosQueQuedan, semanasCerradas, total, verNota, enLineas, ROLES, sortearRoles, rolesQueQuedan, darRol, otraPersona, loQueFalta, proximaFecha } from '../src/eosReglas.ts';

const t = (h) => instanteAr('2027-01-11', h), iso = (x) => new Date(x).toISOString();
const r = { inicio: iso(t('12:00')), fin: iso(t('13:30')), minutos: MINUTOS, paso: 0, paso_desde: iso(t('12:00')), paso_fin: iso(t('12:05')) };

test('las semanas del tablero son lunes a domingo cerradas, también en el cambio de año', () => {
  assert.equal(diaSemana('2027-01-11'), 1);
  assert.equal(diaSemana('2027-01-10'), 7);
  assert.equal(lunesDe('2027-01-01'), '2026-12-28');
  assert.deepEqual(semanasCerradas('2027-01-11', 3), ['2027-01-04', '2026-12-28', '2026-12-21']);
  assert.deepEqual(semanasCerradas('2027-01-10', 2), ['2026-12-28', '2026-12-21'], 'el domingo la semana todavía no cerró');
});

test('la próxima reunión: hoy si todavía no se hizo, y si no, la semana que viene', () => {
  assert.equal(proximaFecha('2027-01-11', 1, false), '2027-01-11');
  assert.equal(proximaFecha('2027-01-11', 1, true), '2027-01-18');
  assert.equal(proximaFecha('2027-01-12', 1, false), '2027-01-18');
  assert.equal(proximaFecha('2026-12-31', 1, false), '2027-01-04', 'cruza el año');
});

test('lo que le falta a alguien: sus números sin cargar y lo suyo que vence hasta la reunión', () => {
  const n = (id, duenio_id, valor, fuente = null) => ({ id, duenio_id, fuente, valores: [valor, 5] }), v = (id, duenio_id, vence, hecho_at = null) => ({ id, duenio_id, vence, hecho_at });
  const de = {
    numeros: [n(1, 7, null), n(2, 7, 0), n(3, 7, null, 'pedidos_nuevos'), n(4, 8, null)],
    todos: [v(1, 7, '2027-01-11'), v(2, 7, '2027-01-12'), v(3, 7, '2027-01-05', 'ya'), v(4, 8, '2027-01-05')],
    rocas: [{ duenio_id: 7, estado: 'abierta', hitos: [v(1, null, '2027-01-02'), v(2, null, '2027-02-01')] }, { duenio_id: 7, estado: 'hecha', hitos: [v(3, null, '2027-01-02')] }],
  };
  const f = loQueFalta(de, 7, '2027-01-11');
  assert.deepEqual([f.numeros.map((x) => x.id), f.todos.map((x) => x.id), f.hitos.map((x) => x.id), f.cuantos], [[1], [1], [1], 3], 'un cero cargado no falta; lo que carga el Hub, tampoco');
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

// Un azar que siempre sale igual, para que la prueba no dependa de la suerte.
const azarDe = (n) => () => { n = (n + 0x6d2b79f5) | 0; let x = Math.imul(n ^ (n >>> 15), 1 | n); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32; };
test('los roles: un año de sorteos, en equipos de todos los tamaños, sin repetir y pasando por los cuatro', () => {
  for (const n of [2, 3, 4, 5, 6, 7, 9, 12]) for (const semilla of [1, 2, 3]) {
    const gente = Array.from({ length: n }, (_, i) => i + 1), azar = azarDe(semilla * 100 + n), van = [], tiene = (r, id) => ROLES.filter((x) => r[x] === id);
    for (let s = 0; s < 52; s++) {
      const r = sortearRoles(gente, van, {}, azar), carga = gente.map((id) => tiene(r, id).length);
      assert.ok(ROLES.every((x) => gente.includes(r[x])) && Math.max(...carga) - Math.min(...carga) <= 1, `${n} personas: parejo`);
      if (van[0]) for (const x of ROLES) assert.notEqual(r[x], van[0][x], `${n} personas, reunión ${s}: repitió ${x}`);
      van.unshift(r);
    }
    // Nadie vuelve a un rol sin haber pasado antes por los otros tres.
    for (const id of gente) {
      const hizo = [...van].reverse().flatMap((r) => tiene(r, id));
      for (let i = 0; i + 4 <= hizo.length; i += 4) assert.equal(new Set(hizo.slice(i, i + 4)).size, 4, `${n} personas: ${id} no pasó por los cuatro`);
    }
  }
  assert.deepEqual(sortearRoles([], []), {});
  assert.deepEqual(sortearRoles([7], [{ dirige: 7, policia: 7, anota: 7, housekeeping: 7 }]), { dirige: 7, policia: 7, anota: 7, housekeeping: 7 }, 'una sola persona hace todo');
});

test('los roles: se cambia solo lo necesario', () => {
  const r = { dirige: 1, policia: 2, anota: 3, housekeeping: 4 };
  assert.deepEqual(rolesQueQuedan([1, 2, 3, 5], r), { dirige: 1, policia: 2, anota: 3 }, 'el de quien salió');
  assert.deepEqual(rolesQueQuedan([1, 2, 3, 4, 5], r), r, 'entró alguien: no se toca');
  const dos = { dirige: 1, policia: 1, anota: 2, housekeeping: 2 };
  assert.deepEqual(rolesQueQuedan([1, 2, 3, 4], dos), { dirige: 1, anota: 2 }, 'eran dos y entraron otros dos: uno cada uno');
  assert.deepEqual(rolesQueQuedan([1, 2, 3, 4], dos, ['policia']), { policia: 1, anota: 2 }, 'queda el que se eligió a mano');
  assert.deepEqual(darRol(r, 'dirige', 2, [1, 2, 3, 4]), { ...r, dirige: 2, policia: 1 }, 'se los cambian');
  assert.deepEqual(darRol(r, 'dirige', 5, [1, 2, 3, 4, 5]), { ...r, dirige: 5 });
  assert.deepEqual(darRol(r, 'dirige', 2, [2, 3, 4]), { ...r, dirige: 2 }, 'quien lo tenía ya no está');
  for (let i = 0; i < 20; i++) assert.equal(otraPersona(r, 'dirige', [1, 2, 3, 4, 5], { policia: 1, anota: 1, housekeeping: 1 }).dirige, 5, 'a quien estaba libre, y no a quien haría repetir');
  assert.equal(otraPersona(r, 'dirige', [1]), null);
});
