// Qué productos se cotizaron en un negocio y cuáles se vendieron, sin tocar la base (cotizados.ts). Solo importa talles.ts,
// que tampoco usa nada del Worker, para que la prueba lo pueda cargar directo.
import { claveNombre, esGenerico, esPrenda, nombreSinTalle, raicesSku, raizTalle, skuLimpio, talleCanonico, talleDeNombre, talleDeSku } from './talles.ts';

export interface CotDelNegocio { id: number; numero: string; productos: Array<{ sku: string | null; nombre: string; opciones: Array<{ cantidad: number }> }> }
export interface Renglon { sku: string | null; nombre: string; talle?: string | null; grupo?: string | null }
// cotizado: todavía no hay pedido. dudoso: en el pedido hay algo parecido y lo confirma la comercial. esperando: el pedido
// está, pero todavía no llegaron todos sus productos.
export type Estado = 'cotizado' | 'ganado' | 'perdido' | 'dudoso' | 'esperando';
export interface Cotizado {
  clave: string; sku: string | null; nombre: string; cantidades: number[]; cotizaciones: Array<{ id: number; numero: string }>;
  estado: Estado; parecidos: string[]; a_mano: boolean;
}
export interface Situacion { pedidos: number; sinLeer: number; perdido: boolean; renglones: Renglon[]; resultados: Map<string, 'ganado' | 'perdido'> }

const propio = (sku: string | null) => { const s = skuLimpio(sku); return s && !esGenerico(s) ? s : ''; };

// El SKU sin el talle, si es una prenda: los talles de una misma prenda son un producto.
function raices(sku: string | null, nombre: string): string[] {
  const s = propio(sku);
  if (!s || !esPrenda([nombre], s)) return [];
  const talle = talleDeNombre(nombre)?.talle ?? talleDeSku(s)?.talle;
  const r = talle ? raicesSku(s, talle) : null;
  return r?.confirmado ? r.raices : [];
}
// De un renglón del pedido ya se sabe el talle: vale el que reconoció el Hub al leerlo.
const raicesDeRenglon = (r: Renglon) => {
  const s = propio(r.sku), t = talleCanonico(r.talle ?? '');
  const una = raizTalle(r.sku, r.talle, r.grupo);
  return [...new Set([...(s && t ? raicesSku(s, t).raices.filter((x) => x !== s) : raices(r.sku, r.nombre)), ...(una ? [una] : [])])];
};

// Los productos de las cotizaciones, cada uno una vez: por SKU (o la prenda sin su talle); si no tiene o es genérico, por nombre.
export function productosCotizados(cots: CotDelNegocio[]) {
  const out = new Map<string, Cotizado & { raices: string[] }>();
  for (const c of cots) for (const p of c.productos) {
    const s = propio(p.sku), rs = raices(p.sku, p.nombre);
    const clave = rs[0] ? `r:${rs[0]}` : s ? `s:${s}` : `n:${claveNombre(p.nombre) || p.nombre}`;
    const ya = out.get(clave);
    const cantidades = p.opciones.map((o) => o.cantidad);
    if (!ya) {
      out.set(clave, { clave, sku: p.sku, nombre: p.nombre, cantidades: [...new Set(cantidades)], cotizaciones: [{ id: c.id, numero: c.numero }], estado: 'cotizado', parecidos: [], a_mano: false, raices: rs });
      continue;
    }
    ya.cantidades = [...new Set([...ya.cantidades, ...cantidades])];
    if (!ya.cotizaciones.some((x) => x.id === c.id)) ya.cotizaciones.push({ id: c.id, numero: c.numero });
    if (rs[0] && ya.sku !== p.sku) ya.nombre = nombreSinTalle(ya.nombre);
  }
  for (const x of out.values()) x.cantidades.sort((a, b) => a - b);
  return [...out.values()];
}

// ¿Podría ser el mismo? Con dos SKU distintos, solo si se llaman igual salvo el color. Si a uno le falta el SKU, si comparten
// al menos la mitad de las palabras.
function parecido(a: Cotizado, r: Renglon, palabras: (s: string) => Set<string>) {
  const pa = palabras(a.nombre), pr = palabras(r.nombre);
  if (!pa.size || !pr.size) return false;
  const juntas = [...pa].filter((w) => pr.has(w)).length;
  return propio(a.sku) && propio(r.sku) ? juntas === pa.size && juntas === pr.size : juntas * 2 >= Math.min(pa.size, pr.size);
}

export function cruzar(cots: CotDelNegocio[], s: Situacion, palabras: (s: string) => Set<string>) {
  const lista = productosCotizados(cots);
  const limpio = () => lista.map(({ raices: _r, ...x }) => x);
  if (!s.pedidos) {
    if (s.perdido) for (const p of lista) p.estado = 'perdido';
    return { productos: limpio(), sin_cotizar: [] as string[] };
  }
  const tomados = new Set<Renglon>();
  // 1. Seguro: el mismo SKU, la misma prenda en otro talle o, si a uno le falta el SKU, el mismo nombre. El pedido manda.
  for (const p of lista) {
    const sku = propio(p.sku), nombre = claveNombre(p.nombre);
    for (const r of s.renglones) {
      const suyo = propio(r.sku);
      const igual = (sku && sku === suyo) || (p.raices.length > 0 && raicesDeRenglon(r).some((x) => p.raices.includes(x)))
        || ((!sku || !suyo) && !!nombre && nombre === claveNombre(r.nombre));
      if (igual) { p.estado = 'ganado'; tomados.add(r); }
    }
  }
  // 2. Lo demás se compara con los productos del pedido que quedaron sin dueño.
  const libres = s.renglones.filter((r) => !tomados.has(r));
  for (const p of lista) {
    if (p.estado === 'ganado') continue;
    const suyos = libres.filter((r) => parecido(p, r, palabras));
    p.parecidos = [...new Set(suyos.map((r) => r.nombre))];
    const dicho = s.resultados.get(p.clave);
    if (dicho) {
      p.estado = dicho; p.a_mano = true;
      if (dicho === 'ganado') for (const r of suyos) tomados.add(r);
    } else p.estado = suyos.length ? 'dudoso' : s.sinLeer ? 'esperando' : 'perdido';
  }
  return { productos: limpio(), sin_cotizar: [...new Set(s.renglones.filter((r) => !tomados.has(r)).map((r) => r.nombre))] };
}
