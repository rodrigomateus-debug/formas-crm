import { compararTalles, nombreSinTalle, talleCanonico } from './talles';

// Qué producto cambió de día en un aviso de entrega y cómo quedaron los demás (pedido de Ro del 22/12/2026: «dice que cambió el
// PDV y lo que cambió es un ítem»). La fecha del pedido es la más lejana de sus artículos: mover uno solo mueve la del pedido,
// y el aviso decía que había pasado la entrega entera. Se compara cómo estaba cada artículo antes y después del cambio.

export interface ItemEntrega {
  clave: string;             // el artículo y, si el pedido va a varios lugares, el lugar («tarea@dirección»)
  task: string; nombre: string; cantidad: number | null;
  grupo: string | null; talle: string | null;
  sitio: string | null;      // a qué lugar va, si el pedido va a varios
  fecha: string | null;
  entregado: boolean; colgado: boolean;
  kit?: string | null;       // la pieza de un kit: el artículo del kit
}
// Cómo estaba cada artículo de esos pedidos antes de un cambio y, después, cómo quedó (itemsPedido.ts, itemsAntesDe).
export interface ItemsAntes { antes: Map<number, ItemEntrega[]>; ahora: (recordId: number) => Promise<ItemEntrega[]> }
export interface ItemCambio extends Omit<ItemEntrega, 'fecha'> { antes: string | null; ahora: string | null; foto?: string | null; sin_logo?: boolean }

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const dia = (d: string) => `${DIAS[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const cuantos = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Cada artículo con el día que tenía y el que tiene. Uno que antes no estaba no cambió de día.
export const compararItems = (antes: ItemEntrega[], ahora: ItemEntrega[]): ItemCambio[] => {
  const de = new Map(antes.map((x) => [x.clave, x.fecha]));
  return ahora.map(({ fecha, ...x }) => ({ ...x, antes: de.has(x.clave) ? de.get(x.clave)! : fecha, ahora: fecha }));
};
export const seMovio = (x: ItemCambio) => !x.entregado && x.antes !== x.ahora;

// En los avisos se nombran los primeros cinco productos y se cuenta el resto (Ro, 28/12/2026).
export const MAX_PRODUCTOS = 5;
export const primeros = <T>(xs: T[]) => ({ ver: xs.slice(0, MAX_PRODUCTOS), mas: Math.max(xs.length - MAX_PRODUCTOS, 0) });
export const masProductos = (n: number) => `y ${n} ${n === 1 ? 'producto' : 'productos'} más`;
export const enLinea = (xs: string[]) => { const { ver, mas } = primeros(xs); return `${ver.join(', ')}${mas ? ` ${masProductos(mas)}` : ''}`; };

// Las piezas de un kit que hicieron lo mismo que el kit no se cuentan aparte.
const mismoPaso = (x: ItemCambio) => [x.sitio, x.antes, x.ahora, x.entregado, x.colgado].join('|');
export function sinPiezas(items: ItemCambio[]): ItemCambio[] {
  if (!items.some((x) => x.kit)) return items;
  const hay = new Set(items.map((x) => `${x.task}|${mismoPaso(x)}`));
  return items.filter((x) => !x.kit || !hay.has(`${x.kit}|${mismoPaso(x)}`));
}

// Los talles de una prenda, y un artículo repartido, que hicieron lo mismo: un solo renglón.
export function agruparItems(items: ItemCambio[]): ItemCambio[] {
  const grupos = new Map<string, ItemCambio[]>();
  for (const x of sinPiezas(items)) {
    const k = [x.grupo || x.task, x.sitio, x.antes, x.ahora, x.entregado, x.colgado].join('|');
    grupos.set(k, [...(grupos.get(k) ?? []), x]);
  }
  return [...grupos.values()].map((xs) => {
    if (xs.length === 1) return xs[0];
    const talles = [...new Set(xs.map((x) => x.talle).filter((t): t is string => !!t))].sort((a, b) => compararTalles(talleCanonico(a), talleCanonico(b)));
    return { ...xs[0], nombre: talles.length > 1 ? `${nombreSinTalle(xs[0].nombre)} (${talles.join(', ')})` : xs[0].nombre, talle: null,
      cantidad: xs.every((x) => x.cantidad == null) ? null : xs.reduce((n, x) => n + (x.cantidad ?? 0), 0), foto: xs.find((x) => x.foto)?.foto ?? null };
  });
}

// «pasó del miércoles 23/12 al martes 5/1».
export const pasoDe = (antes: string | null, ahora: string | null, varios = false) => (ahora && antes ? `${varios ? 'pasaron' : 'pasó'} del ${dia(antes)} al ${dia(ahora)}`
  : ahora ? `${varios ? 'quedaron' : 'quedó'} para el ${dia(ahora)}` : `${varios ? 'quedaron' : 'quedó'} sin fecha${antes ? ` (${varios ? 'eran' : 'era'} el ${dia(antes)})` : ''}`);
export const estadoItem = (x: ItemCambio) => (x.entregado ? 'ya entregado' : x.colgado ? 'colgado, sin día' : x.ahora ? dia(x.ahora) : 'sin fecha');

// «Chomba Cutralco Large, Gorro TAHG»: para nombrarlos en una frase.
export const nombresCortos = (items: ItemCambio[]) => { const ns = [...new Set(agruparItems(items).map((x) => x.nombre.split(' - ')[0].trim()))]; return [...ns.slice(0, 3), ...(ns.length > 3 ? [`${ns.length - 3} más`] : [])].join(', '); };

export interface ResumenCambio {
  movidos: ItemCambio[]; resto: ItemCambio[];   // agrupados
  parcial: boolean;       // queda algo sin entregar que no se movió
  juntos: boolean;        // todos los que se movieron, del mismo día al mismo día
  titulo: string; restoTitulo: string;
  productos: number;      // cuántos productos se movieron
}
// null: ningún artículo cambió de día (o el aviso es de antes de este cambio): se avisa como antes, por el pedido.
export function resumirCambio(items: ItemCambio[] | null | undefined): ResumenCambio | null {
  if (!items?.some(seMovio)) return null;
  items = sinPiezas(items);
  const movidos = agruparItems(items.filter(seMovio)), resto = agruparItems(items.filter((x) => !seMovio(x)));
  const parcial = resto.some((x) => !x.entregado);
  const [m] = movidos;
  const juntos = movidos.every((x) => x.antes === m.antes && x.ahora === m.ahora), alMismo = movidos.every((x) => x.ahora === m.ahora);
  const producto = (x: ItemCambio) => x.grupo || x.task;
  const productos = new Set(movidos.map(producto)).size, total = new Set(items.map(producto)).size;
  let titulo: string;
  if (!parcial) {
    const que = resto.length ? 'Lo que falta entregar' : 'La entrega';
    titulo = juntos ? `${que} ${pasoDe(m.antes, m.ahora)}` : alMismo && m.ahora ? `${resto.length ? que : 'Toda la entrega'} quedó para el ${dia(m.ahora)}` : `Cambió la fecha de ${productos === 1 ? 'la entrega' : `${productos} productos`}`;
  } else if (productos === 1) {
    // El nombre corto («Chomba Cutralco Large»), salvo que haya otro que empiece igual. Si se movió una parte, cuánto.
    const corto = m.nombre.split(' - ')[0].trim(), unico = !resto.some((x) => producto(x) !== producto(m) && x.nombre.split(' - ')[0].trim() === corto);
    const enParte = resto.some((x) => producto(x) === producto(m) && !x.entregado) && movidos.length === 1;
    const nombre = `${enParte && m.cantidad != null ? `${cuantos(m.cantidad)} de ` : ''}${unico ? corto : m.nombre}`;
    titulo = juntos ? `${nombre} ${pasoDe(m.antes, m.ahora)}` : `Cambió la fecha de ${nombre}`;
  } else {
    const n = productos === total ? `${productos} productos` : `${productos} de los ${total} productos`;
    titulo = juntos ? `${n} ${pasoDe(m.antes, m.ahora, true)}` : `Cambió la fecha de ${n}`;
  }
  return { movidos, resto, parcial, juntos, titulo, productos, restoTitulo: parcial ? 'El resto del pedido sigue igual' : 'Lo que ya se entregó' };
}
const nombrado = (x: ItemCambio) => `${x.cantidad == null ? '' : `${cuantos(x.cantidad)} `}${x.nombre}${x.sitio ? ` (${x.sitio})` : ''}`;
export const lineaItem = (x: ItemCambio) => `${nombrado(x)}${x.sin_logo ? ' (va sin logo)' : ''}: ${estadoItem(x)}`;
export const lineaMovido = (x: ItemCambio) => `${nombrado(x)}: ${pasoDe(x.antes, x.ahora)}`;
// Lo mismo en una frase, para la campanita: qué cambió y cómo quedó lo demás.
export function textoResumen(r: ResumenCambio): string {
  const MAX = 3, hasta = (ls: string[]) => [...ls.slice(0, MAX), ...(ls.length > MAX ? [`${ls.length - MAX} más`] : [])].join('; ');
  return [r.titulo, r.parcial && (r.productos > 1 || !r.juntos) ? hasta(r.movidos.map(r.juntos ? nombrado : lineaMovido)) : null,
    r.parcial ? `Sigue igual: ${hasta(r.resto.map(lineaItem))}` : null].filter(Boolean).join(' · ');
}
