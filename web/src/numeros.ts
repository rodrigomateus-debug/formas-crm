// Números escritos como se escriben en la Argentina: «430.510», «1.731.021,50», «$ 2.300», «1500000».
//
// Antes los montos se cargaban en un <input type="number">: el navegador toma siempre el punto como decimal y tira las
// comas y los puntos que sobran, sin avisar. «430.510» quedaba en 430,51 y «1.731.021,5» en 1,7310215 (aviso
// del 21/12/2026: 53 negocios con el monto en miles o en millones, casi todos cargados en el Hub). Ahora los campos de
// números son de texto y se leen con esta función, y al lado se ve cómo quedó el número antes de guardar.
//
// Reglas (formato es-AR):
// - Con coma: la coma es el decimal y los puntos son de miles («1.234,5» = 1234,5).
// - Sin coma y con más de un punto: son todos de miles («2.647.846»).
// - Un solo punto seguido de exactamente tres cifras, con una a tres cifras adelante: es de miles («430.510», «1.500»).
// - Un solo punto en otro caso: es el decimal («430.5», «1234.56»), por si alguien lo escribe a la inglesa.
// Devuelve null si está vacío y NaN si no se entiende (dos comas, letras, un punto después de la coma).
export function leerNumero(texto: string): number | null {
  let t = String(texto ?? '').replace(/\s|\u00a0/g, '');
  if (t === '') return null;
  const negativo = t.startsWith('-');
  if (negativo) t = t.slice(1);
  t = t.replace(/^(US\$|U\$S|\$)/i, '');
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return NaN;
  const comas = (t.match(/,/g) ?? []).length;
  const puntos = (t.match(/\./g) ?? []).length;
  if (comas > 1) return NaN;
  if (comas === 1) {
    const [ent, dec] = t.split(',');
    if (dec.includes('.')) return NaN;
    t = `${ent.replace(/\./g, '')}.${dec}`;
  } else if (puntos > 1 || (/^\d{1,3}\.\d{3}$/.test(t) && !/^0\./.test(t))) {
    t = t.replace(/\./g, '');
  }
  if (t === '' || t === '.') return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? (negativo ? -n : n) : NaN;
}

const conDecimales = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const exacto = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 20 });

// Cómo se escribe un número para que leerNumero lo lea igual («430.510», «1.731.021,5»).
export const escribirNumero = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : exacto.format(n));

// El número como se va a guardar, para mostrarlo al lado del campo («$ 430.510», «US$ 1.200,5»).
export const verNumero = (n: number, moneda?: 'ARS' | 'USD' | null) =>
  `${moneda === 'USD' ? 'US$ ' : moneda ? '$ ' : ''}${conDecimales.format(n)}`;
