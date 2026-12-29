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

// «16 bultos de 300 y 1 de 200». Con muchos distintos, solo de cuánto a cuánto.
export function textoPorBulto(xs: number[]) {
  const veces = new Map<number, number>();
  for (const x of xs) veces.set(x, (veces.get(x) ?? 0) + 1);
  if (veces.size > 3) return `${bultos(xs.length)}, de ${num.format(Math.min(...xs))} a ${num.format(Math.max(...xs))}`;
  const ts = [...veces].map(([x, k], i) => `${i ? num.format(k) : bultos(k)} de ${num.format(x)}`);
  return ts.length > 1 ? `${ts.slice(0, -1).join(', ')} y ${ts.at(-1)}` : ts[0] ?? '';
}

// Los renglones de bultos de un producto, mientras se cargan. Un dato manda y el otro sale de la cuenta (Rodrigo 29/12/2026): se
// dice cuántos entran (`por_caja`) y los bultos se calculan, o se dicen los bultos y se reparte parejo. `por_bulto`: cuánto va en
// cada uno, corregido a mano. `modo` es lo que eligió la persona; solo vive en la pantalla.
export type Modo = 'entran' | 'bultos';
export interface CajasDe { cantidad: number | null; por_caja?: number | null; por_bulto?: number[] | null; modo?: Modo }
export const modoDe = (r: CajasDe): Modo => r.modo ?? (r.cantidad && !r.por_caja ? 'bultos' : 'entran');
const suma = (xs: number[]) => redondo(xs.reduce((a, b) => a + b, 0));
export const topesDe = (r: CajasDe): Array<number | null> => (r.por_bulto && r.por_bulto.length === r.cantidad ? r.por_bulto
  : Array.from({ length: Math.min(r.cantidad ?? 0, MAX_BULTOS) }, () => r.por_caja ?? null));
// Lo que queda para el renglón `i`, sacando lo que ya entra en los otros.
const quedaPara = (total: number, rs: CajasDe[], i: number) => redondo(total - suma(rs.flatMap((r, k) => (k === i ? [] : topesDe(r).map((t) => t ?? 0)))));

// Se escribió cuántos entran. En la última medida los bultos salen solos; en las otras se dicen, porque el resto va en la que sigue.
export function conEntran(total: number | null, rs: CajasDe[], i: number, porCaja: number | null): CajasDe {
  const base = { por_caja: porCaja, por_bulto: null, modo: 'entran' as const };
  if (i < rs.length - 1 || total == null) return { ...base, cantidad: rs[i].cantidad };
  if (!porCaja) return { ...base, cantidad: null };
  const queda = quedaPara(total, rs, i), n = queda > 0 ? bultosPara(queda, porCaja) : 0;
  return { ...base, cantidad: n && n <= MAX_BULTOS ? n : null };
}
// Se escribieron los bultos: en la única medida (o la última) se reparte parejo; en las otras sigue valiendo cuántos entran.
export const conBultos = (rs: CajasDe[], i: number, cantidad: number | null): CajasDe => ({ cantidad: cantidad || null, por_bulto: null,
  ...(i < rs.length - 1 ? { por_caja: rs[i].por_caja ?? null } : { por_caja: null, modo: 'bultos' }) });
// Al cambiar una medida, la última se vuelve a calcular si se cargó por cuántos entran.
export function recalcular<T extends CajasDe>(total: number | null, rs: T[]): T[] {
  const u = rs.length - 1;
  return u > 0 && rs[u].por_caja && modoDe(rs[u]) === 'entran' ? rs.map((r, k) => (k === u ? { ...r, ...conEntran(total, rs, u, r.por_caja!) } : r)) : rs;
}

// Corregir cada bulto a mano: hasta 100, para que se pueda recorrer.
export const MAX_A_MANO = 100;
export const cadaBulto = (total: number, rs: CajasDe[]) => { const ts = rs.flatMap(topesDe); return llenar(total, ts) ?? ts.map((t) => t ?? 0); };
export function conCadaBulto<T extends CajasDe>(rs: T[], xs: number[]): T[] {
  let i = 0;
  return rs.map((r) => { const n = r.cantidad ?? 0, suyos = xs.slice(i, i + n); i += n; return { ...r, por_caja: null, por_bulto: n ? suyos : null, modo: 'bultos' as const }; });
}

// Lo que se ve al lado: cómo queda, o qué no cierra.
export function resumenBultos(total: number | null, rs: CajasDe[]): { texto: string; mal: boolean } {
  const topes = rs.flatMap(topesDe);
  if (!topes.length) {
    if (total != null && rs.some((r) => r.por_caja)) return rs.length > 1 ? { texto: 'Poné cuántos bultos de la primera medida.', mal: true } : { texto: `Son más de ${num.format(MAX_BULTOS)} bultos: revisá cuántos entran.`, mal: true };
    return { texto: total == null || modoDe(rs[0]) === 'bultos' ? 'Poné los bultos.' : 'Poné cuántos entran por bulto.', mal: false };
  }
  if (total == null) return { texto: bultos(topes.length), mal: false };
  const u = rs[rs.length - 1];
  if (rs.length > 1 && !u.cantidad && u.por_caja) return { texto: 'Ya entra todo en la otra medida: poné menos bultos ahí.', mal: true };
  const xs = llenar(total, topes);
  if (xs) return { texto: textoPorBulto(xs), mal: false };
  if (topes.length > total) return { texto: 'Hay más bultos que unidades.', mal: true };
  if (topes.some((t) => t == null)) return rs.length > 1 ? { texto: 'Falta decir cuántos van en cada bulto.', mal: true } : { texto: bultos(topes.length), mal: false };
  const dif = redondo(total - suma(topes as number[])), como = rs.some((r) => r.por_bulto) ? 'corregí cada bulto' : 'cambiá cuántos entran o sumá otra medida';
  return dif > 0 ? { texto: `Faltan ${num.format(dif)}: ${como}.`, mal: true } : { texto: 'Sobran bultos: revisá las cantidades.', mal: true };
}
