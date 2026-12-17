import type { Victoria } from './victorias';

// Se elige la función sobre el mismo corte que Chispín. Los últimos tres viajes
// incluyen la respuesta completa de los silbatos después del tirón de la cuerda.
export const TRAVESIAS = {
  salto:    { escena: 'silbido',  titulo: '¡Buen viento!',        ms: 3200 },
  doble:    { escena: 'gaviotas', titulo: '¡A toda vela!',        ms: 3700 },
  giro:     { escena: 'peces',    titulo: '¡Qué pique!',          ms: 4200 },
  estrella: { escena: 'faro',     titulo: '¡Brillaste!',          ms: 4650 },
  facha:    { escena: 'regata',   titulo: '¡Primera en llegar!',  ms: 5100 },
  foto:     { escena: 'tren',     titulo: '¡A todo vapor!',       ms: 5700 },
  baile:    { escena: 'ballena',  titulo: '¡Tremendo salto!',     ms: 6300 },
  disco:    { escena: 'avion',    titulo: '¡Alto vuelo!',         ms: 6900 },
  regalo:   { escena: 'tormenta', titulo: '¡Imparable!',          ms: 7560 },
  globo:    { escena: 'globos',   titulo: '¡Por las nubes!',      ms: 12400 },
  ovni:     { escena: 'saturno',  titulo: '¡De otro planeta!',    ms: 12600 },
  cohete:   { escena: 'luna',     titulo: '¡Hiciste historia!',   ms: 12900 },
} as const satisfies Record<Victoria['escena'], { escena: string; titulo: string; ms: number }>;

export type Travesia = (typeof TRAVESIAS)[keyof typeof TRAVESIAS];
