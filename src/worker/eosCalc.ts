// Cuentas de los KPIs EOS (eos.ts, eosProduccion.ts) sin dependencias, para probarlas solas (test/eos-kpis.test.mjs).

const MIN_ATIPICOS = 8;

// Cuartil con interpolación lineal (como el =CUARTIL de una planilla).
export function cuartil(xs: number[], q: number) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
// Tope de atípicos: regla de Tukey (Q3 + 1,5 × IQR) sobre el logaritmo de los montos. Los montos de venta son muy
// asimétricos (muchos tickets chicos y pocos grandes): sobre los montos crudos la regla dejaba afuera ~15 % de los ganados
// normales de Formas Shop; en escala logarítmica queda afuera solo lo que está muy lejos (en Shop, el tope da unas 8 veces
// el ticket del tercer cuartil). null si hay menos de 8 montos (no se filtra nada).
export function topeAtipicos(montos: number[]) {
  const xs = montos.filter((x) => x > 0).map(Math.log);
  if (xs.length < MIN_ATIPICOS) return null;
  const q1 = cuartil(xs, 0.25)!, q3 = cuartil(xs, 0.75)!;
  return Math.exp(q3 + 1.5 * (q3 - q1));
}

// Días hábiles entre dos fechas AAAA-MM-DD: los lunes a viernes después de `desde` hasta `hasta` inclusive, sin feriados.
export function diasHabiles(desde: string, hasta: string, feriados: Set<string>) {
  let n = 0;
  for (let t = Date.parse(`${desde}T12:00:00Z`) + 86_400_000, fin = Date.parse(`${hasta}T12:00:00Z`); t <= fin; t += 86_400_000) {
    const d = new Date(t), f = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !feriados.has(f)) n++;
  }
  return n;
}
