// El diagrama de Responsables (docs/EOS.md): dónde va cada función, por dónde pasan las líneas y de quién puede depender cada una.
// Lo usan igual la pantalla y el servidor. Sin imports, para probarlo solo.

export const ANCHO = 188, ALTO = 58;
const AIRE_X = 36, AIRE_Y = 44, ENTRE = 14, SANGRIA = 20;
export interface Nodo { id: number; padre_id: number | null; x?: number | null; y?: number | null }
export type Lugar = [number, number];
export type Lugares = Map<number, Lugar>;

const delEquipo = (ns: Nodo[], id: number | null) => ns.some((n) => n.id === id);
// Las de arriba de todo: no dependen de nadie, o de una que ya no está.
export const raices = <N extends Nodo>(ns: N[]) => ns.filter((n) => !delEquipo(ns, n.padre_id));
export const hijas = <N extends Nodo>(ns: N[], id: number) => ns.filter((n) => n.padre_id === id);
// Todas las que están debajo de una, a cualquier altura.
export function debajo(ns: Nodo[], id: number, vistas = new Set<number>([id])): number[] {
  return hijas(ns, id).flatMap((h) => (vistas.has(h.id) ? [] : (vistas.add(h.id), [h.id, ...debajo(ns, h.id, vistas)])));
}
// Sin vueltas: una función no depende de sí misma ni de una que está debajo.
export const puedeDepender = (ns: Nodo[], id: number, de: number | null) => de == null || (de !== id && !debajo(ns, id).includes(de));

// La de arriba, centrada; las que dependen de ella, una al lado de la otra; y las de más abajo, apiladas con sangría, que así
// entra un equipo entero en una pantalla de notebook. La que alguien movió queda donde la dejó.
export function acomodar(ns: Nodo[]): Lugares {
  const p: Lugares = new Map();
  const niveles = (n: Nodo): number => Math.max(0, ...hijas(ns, n.id).map((h) => 1 + niveles(h)));
  const apilar = (n: Nodo, x: number, y: number, nivel: number): number => {
    p.set(n.id, [x + nivel * SANGRIA, y]);
    return hijas(ns, n.id).reduce((abajo, h) => apilar(h, x, abajo, nivel + 1), y + ALTO + ENTRE);
  };
  let x = 0;
  for (const r of raices(ns)) {
    const desde = x, hs = hijas(ns, r.id);
    for (const h of hs) { apilar(h, x, ALTO + AIRE_Y, 0); x += ANCHO + SANGRIA * niveles(h) + AIRE_X; }
    p.set(r.id, [hs.length ? (desde + x - AIRE_X - ANCHO) / 2 : desde, 0]);
    if (!hs.length) x += ANCHO + AIRE_X;
  }
  for (const n of ns) if (n.x != null && n.y != null) p.set(n.id, [n.x, n.y]);
  return p;
}

// La línea de «depende de»: con codos si está debajo, y una curva si quedó a un costado.
export function lineaDepende(a: Lugar | undefined, b: Lugar | undefined) {
  if (!a || !b) return '';
  const ax = a[0] + ANCHO / 2, bx = b[0] + ANCHO / 2, dx = b[0] - a[0];
  if (b[1] >= a[1] + ALTO && dx >= 14 && dx <= 60) return `M${a[0] + 10} ${a[1] + ALTO}V${b[1] + ALTO / 2}H${b[0]}`;
  if (b[1] > a[1] + ALTO + 10) { const m = b[1] - Math.min(AIRE_Y, b[1] - a[1] - ALTO) / 2; return `M${ax} ${a[1] + ALTO}V${m}H${bx}V${b[1]}`; }
  const s = bx < ax ? -1 : 1, x1 = ax + (s * ANCHO) / 2, x2 = bx - (s * ANCHO) / 2;
  return `M${x1} ${a[1] + ALTO / 2}C${x1 + s * 30} ${a[1] + ALTO / 2} ${x2 - s * 30} ${b[1] + ALTO / 2} ${x2} ${b[1] + ALTO / 2}`;
}
// La flecha entre dos que trabajan juntas, y dónde va lo que dice. Si están lejos, pasa por debajo de todo lo que hay en el medio.
export function lineaFlecha(p: Lugares, de: number, hasta: number): { d: string; x: number; y: number } | null {
  const a = p.get(de), b = p.get(hasta);
  if (!a || !b) return null;
  const ax = a[0] + ANCHO / 2, bx = b[0] + ANCHO / 2, ay = a[1] + ALTO / 2, by = b[1] + ALTO / 2, dx = bx - ax, s = dx < 0 ? -1 : 1;
  if (Math.abs(dx) < ANCHO * 0.8) { const x = Math.max(a[0], b[0]) + ANCHO + 34; return { d: `M${a[0] + ANCHO} ${ay}C${x} ${ay} ${x} ${by} ${b[0] + ANCHO + 3} ${by}`, x: x - 10, y: (ay + by) / 2 }; }
  if (Math.abs(dx) < ANCHO * 2) {
    const x1 = ax + (s * ANCHO) / 2, x2 = bx - s * (ANCHO / 2 + 3), c = Math.max(22, Math.abs(x2 - x1) / 2);
    return { d: `M${x1} ${ay}C${x1 + s * c} ${ay} ${x2 - s * c} ${by} ${x2} ${by}`, x: (x1 + x2) / 2, y: (ay + by) / 2 };
  }
  const y = Math.max(...[...p.values()].filter((q) => q[0] + ANCHO > Math.min(ax, bx) && q[0] < Math.max(ax, bx)).map((q) => q[1])) + ALTO + 26;
  return { d: `M${ax - s * 30} ${a[1] + ALTO}V${y - 10}Q${ax - s * 30} ${y} ${ax - s * 20} ${y}H${bx + s * 20}Q${bx + s * 30} ${y} ${bx + s * 30} ${y - 10}V${b[1] + ALTO + 3}`, x: (ax + bx) / 2, y };
}
// Dónde escribir lo que dice una flecha sin tapar ninguna función. Si cerca no hay lugar, no va en el diagrama: se lee al costado.
export const ALTO_TEXTO = 24, anchoTexto = (texto: string) => Math.min(260, Math.ceil(texto.length * 6.6) + 20);
export function lugarTexto(p: Lugares, g: { x: number; y: number } | null, texto: string): Lugar | null {
  if (!g || !texto) return null;
  const w = anchoTexto(texto) / 2, h = ALTO_TEXTO / 2, libre = (y: number) => ![...p.values()].some((q) => g.x + w > q[0] && g.x - w < q[0] + ANCHO && y + h > q[1] && y - h < q[1] + ALTO);
  for (let dy = 0; dy <= ALTO; dy += 6) for (const y of [g.y + dy, g.y - dy]) if (libre(y)) return [g.x, y];
  return null;
}
// Cuánto ocupa todo, para que entre justo en la pantalla.
export function medida(p: Lugares) {
  const v = [...p.values()];
  if (!v.length) return { x: 0, y: 0, w: ANCHO, h: ALTO };
  const x = Math.min(...v.map((q) => q[0])), y = Math.min(...v.map((q) => q[1]));
  return { x, y, w: Math.max(...v.map((q) => q[0])) + ANCHO - x, h: Math.max(...v.map((q) => q[1])) + ALTO - y };
}
