// Escala de tickets de Formas. El primer tramo también cubre cierres sin importe.
// La referencia de la tabla solo se usa para elegir el festejo, nunca para contabilizar la venta.
const PESOS_POR_USD = 1_465;
const ESCALA = [
  { desde:          0, escena: 'salto',    titulo: '¡Bien ahí!',       ms: 1300, saltos: 1, papelitos:  7, lluvia: 0 },
  { desde:    293_000, escena: 'salto',    titulo: '¡Adentro!',        ms: 1700, saltos: 2, papelitos: 13, lluvia: 0 },
  { desde:    439_500, escena: 'copa',     titulo: '¡De taquito!',     ms: 2100, saltos: 2, papelitos: 20, lluvia: 0 },
  { desde:    732_500, escena: 'copa',     titulo: '¡Golazo!',         ms: 2600, saltos: 3, papelitos: 26, lluvia: .22 },
  { desde:  1_465_000, escena: 'facha',    titulo: 'Con estilo',       ms: 3100, saltos: 3, papelitos: 28, lluvia: .36 },
  { desde:  2_197_500, escena: 'facha',    titulo: 'Fachero, fachero', ms: 3500, saltos: 4, papelitos: 32, lluvia: .5 },
  { desde:  2_930_000, escena: 'baile',    titulo: '¡Se picó!',        ms: 3800, saltos: 5, papelitos: 32, lluvia: .65 },
  { desde:  4_395_000, escena: 'disco',    titulo: '¡Sale fiesta!',    ms: 4200, saltos: 6, papelitos: 36, lluvia: .8 },
  { desde:  8_790_000, escena: 'vuelta',   titulo: '¡Vuelta olímpica!', ms: 4600, saltos: 7, papelitos: 38, lluvia: .9 },
  { desde: 14_650_000, escena: 'tribuna',  titulo: '¡Hay equipo!',     ms: 5100, saltos: 8, papelitos: 40, lluvia: 1 },
  { desde: 43_950_000, escena: 'estadio',  titulo: '¡Qué locura!',     ms: 5600, saltos: 8, papelitos: 42, lluvia: 1.15 },
  { desde: 87_900_000, escena: 'record',   titulo: '¡Histórico!',      ms: 6500, saltos: 9, papelitos: 46, lluvia: 1.35 },
] as const;

export type Victoria = typeof ESCALA[number];

export function conEscenario({ escena }: Victoria) {
  return escena !== 'salto' && escena !== 'copa' && escena !== 'facha';
}

export function victoriaPorMonto(monto: unknown, moneda?: string): Victoria {
  const valor = typeof monto === 'number' || typeof monto === 'string' ? Number(monto) : 0;
  const pesos = moneda === 'USD' ? valor * PESOS_POR_USD : valor;
  if (Number.isFinite(pesos)) {
    for (let i = ESCALA.length - 1; i > 0; i--) {
      if (pesos >= ESCALA[i].desde) return ESCALA[i];
    }
  }
  return ESCALA[0];
}
