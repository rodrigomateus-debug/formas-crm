// Cuántos entran por bulto (pedido de Rodrigo del 29/12/2026; docs/DEPOSITO.md): se dice cuántos entran y el Hub calcula los
// bultos; el último lleva lo que sobra (5.000 de a 300: 16 de 300 y 1 de 200). Es la misma cuenta en Depósito, el Rotulador, los
// rótulos y el conector.
const num = new Intl.NumberFormat('es-AR');
const redondo = (n: number) => Math.round(n * 1000) / 1000;
const bultos = (n: number) => `${num.format(n)} bulto${n === 1 ? '' : 's'}`;

// Lo que entró otras veces de un producto en una caja (entran.ts del servidor), para sugerirlo.
export interface EntranAntes { medida: '40x30' | '60x40' | 'otra'; detalle: string | null; por_caja: number; veces: number }
export const cajaTexto = (r: { medida: string; detalle: string | null }) => (r.medida === 'otra' ? r.detalle ?? 'otra medida' : r.medida).replace(/x/gi, '×');
// La caja escrita a mano, siempre igual: «30 × 50» y «30x50» son la misma.
export const cajaPlana = (d: string | null | undefined) => String(d ?? '').toLowerCase().replace(/[×*]|\s+por\s+/g, 'x').replace(/\s+/g, '');
export const textoAntes = (a: EntranAntes) => `${a.veces > 1 ? 'Otras veces entraron' : 'La última vez entraron'} ${num.format(a.por_caja)}`;

export const MAX_BULTOS = 9999;
export const bultosPara = (cantidad: number, porCaja: number) => Math.ceil(redondo(cantidad / porCaja));
export const partes = (q: number, k: number) => Array.from({ length: k }, (_, i) => Math.floor(q / k) + (i < q % k ? 1 : 0));

// Cuánto va en cada caja de un producto. `topes`: lo que entra en cada una; null, no se dijo (esas se reparten en partes
// iguales lo que quede). null: no cierra (sobra producto, sobran cajas o no se puede repartir).
export function llenar(cantidad: number, topes: Array<number | null>): number[] | null {
  let queda = cantidad;
  const van = topes.map((t) => { if (t == null) return null; const x = Math.min(t, queda); queda = redondo(queda - x); return x; });
  const libres = topes.filter((t) => t == null).length;
  if (libres ? !Number.isInteger(queda) || queda < libres : queda > 0) return null;
  const resto = partes(queda, libres);
  const xs = van.map((x) => x ?? resto.shift()!);
  return xs.every((x) => x > 0) ? xs : null;
}

// «16 bultos de 300 y 1 de 200».
export function textoPorBulto(xs: number[]) {
  const veces = new Map<number, number>();
  for (const x of xs) veces.set(x, (veces.get(x) ?? 0) + 1);
  const ts = [...veces].map(([x, k], i) => `${i ? num.format(k) : bultos(k)} de ${num.format(x)}`);
  return ts.length > 1 ? `${ts.slice(0, -1).join(', ')} y ${ts.at(-1)}` : ts[0] ?? '';
}

// Los renglones de bultos de un producto, mientras se cargan.
export interface CajasDe { cantidad: number | null; por_caja?: number | null }
const topesDe = (rs: CajasDe[]) => rs.flatMap((r) => Array.from({ length: Math.min(r.cantidad ?? 0, MAX_BULTOS) }, () => r.por_caja ?? null));
// Lo que queda para el renglón `i`, sacando lo que ya entra en los otros.
const quedaPara = (total: number, rs: CajasDe[], i: number) => redondo(total - rs.reduce((n, r, k) => (k !== i && r.por_caja && r.cantidad ? n + r.por_caja * r.cantidad : n), 0));

// Se escribió cuántos entran: los bultos salen solos.
export function conEntran(total: number | null, rs: CajasDe[], i: number, porCaja: number | null): CajasDe {
  if (!porCaja) return { cantidad: rs[i].cantidad, por_caja: null };
  if (total == null) return { cantidad: rs[i].cantidad, por_caja: porCaja };
  const queda = quedaPara(total, rs, i), n = queda > 0 ? bultosPara(queda, porCaja) : 0;
  return { cantidad: n && n <= MAX_BULTOS ? n : null, por_caja: porCaja };
}
// Se escribieron los bultos: «cuántos entran» sigue valiendo si son los justos o menos (el resto va en otra medida).
export function conBultos(total: number | null, rs: CajasDe[], i: number, cantidad: number | null): CajasDe {
  const por = rs[i].por_caja ?? null;
  const vale = por && (!cantidad || (total != null && cantidad <= bultosPara(Math.max(0, quedaPara(total, rs, i)), por)));
  return { cantidad: cantidad || null, por_caja: vale ? por : null };
}

// Lo que se ve al lado: cómo queda, o qué no cierra.
export function resumenBultos(total: number | null, rs: CajasDe[]): { texto: string; mal: boolean } {
  const topes = topesDe(rs);
  if (!topes.length) {
    if (total != null && rs.some((r) => r.por_caja)) return { texto: quedaPara(total, rs, -1) > 0 ? `Son más de ${num.format(MAX_BULTOS)} bultos: revisá cuántos entran.` : 'Ya entra todo en la otra medida.', mal: true };
    return { texto: total == null ? 'Poné los bultos.' : 'Poné cuántos entran, o directo los bultos.', mal: false };
  }
  if (total == null) return { texto: bultos(topes.length), mal: false };
  const xs = llenar(total, topes);
  if (xs) return { texto: textoPorBulto(xs), mal: false };
  if (topes.some((t) => t == null)) return { texto: topes.length > total ? 'Hay más bultos que unidades.' : bultos(topes.length), mal: topes.length > total };
  const entran = redondo(topes.reduce<number>((n, t) => n + t!, 0));
  return entran < total ? { texto: `Faltan ${num.format(redondo(total - entran))}: cambiá cuántos entran o sumá otra medida.`, mal: true }
    : { texto: 'Sobran bultos: revisá las cantidades.', mal: true };
}
