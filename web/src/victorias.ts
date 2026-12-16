// Escala de tickets de Formas. El primer tramo también cubre cierres sin importe.
// La referencia de la tabla solo se usa para elegir el festejo, nunca para contabilizar la venta.
const PESOS_POR_USD = 1_465;
const ESCALA = [
  { desde:          0, escena: 'salto',    titulo: '¡Bien ahí!',      ms: 1300, papelitos:  7, lluvia: 0 },
  { desde:    293_000, escena: 'doble',    titulo: '¡Vamos!',         ms: 1700, papelitos: 13, lluvia: 0 },
  { desde:    439_500, escena: 'giro',     titulo: '¡Qué vuelta!',    ms: 2100, papelitos: 20, lluvia: 0 },
  { desde:    732_500, escena: 'estrella', titulo: '¡Brillaste!',     ms: 2600, papelitos: 26, lluvia: .22 },
  { desde:  1_465_000, escena: 'facha',    titulo: 'Con estilo',      ms: 3100, papelitos: 28, lluvia: .36 },
  { desde:  2_197_500, escena: 'foto',     titulo: '¡Esa sonrisa!',   ms: 3500, papelitos: 32, lluvia: .5 },
  { desde:  2_930_000, escena: 'baile',    titulo: '¡Se picó!',       ms: 3800, papelitos: 32, lluvia: .65, grito: ['¡Se picó', 'la pista!'] },
  { desde:  4_395_000, escena: 'disco',    titulo: '¡Sale fiesta!',   ms: 4200, papelitos: 36, lluvia: .8,  grito: ['¡Que siga', 'el baile!'] },
  { desde:  8_790_000, escena: 'regalo',   titulo: '¡Sorpresa!',      ms: 4600, papelitos: 40, lluvia: .9,  grito: ['¡Tremendo', 'regalo!'] },
  { desde: 14_650_000, escena: 'globo',    titulo: '¡Qué altura!',    ms: 5300, lluvia: 1,    grito: ['¡Por las', 'nubes!'] },
  { desde: 43_950_000, escena: 'ovni',     titulo: '¡Increíble!',     ms: 6200, lluvia: 1.15, grito: ['¡De otro', 'planeta!'] },
  { desde: 87_900_000, escena: 'cohete',   titulo: '¡Histórico!',     ms: 8600, lluvia: 1.35, grito: ['¡Más allá', 'de la Luna!'] },
] as const;

export type Victoria = typeof ESCALA[number];

export function conEscenario(v: Victoria): v is Extract<Victoria, { grito: readonly string[] }> {
  return 'grito' in v;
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
