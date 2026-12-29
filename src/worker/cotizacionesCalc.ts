// Lo que se calcula de una cotización de STP, sin tocar la base (cotizaciones.ts y stp.ts).
// Este archivo no importa nada del Worker para que la prueba lo pueda cargar directo.

export interface Opcion { cantidad: number; precio_unitario: number }
export interface ProductoCot { sku: string | null; nombre: string; opciones: Opcion[] }
export interface CotizacionStp {
  id: string; numero: string; comercial: string; negocio: number | null; cliente: string | null; link: string; link_pdf: string | null;
  moneda: 'ARS' | 'USD'; estado: 'vigente' | 'anulada'; actualizada: string | null; productos: ProductoCot[];
}

export class DatoMalo extends Error {
  campo: string;
  constructor(campo: string, mensaje: string) { super(mensaje); this.campo = campo; }
}

const MAX_PRODUCTOS = 100;
const MAX_OPCIONES = 10;

// Las tiendas de STP: los dominios propios (Formas Shop y NoEstrés) y las que van en un subdominio de STP (Soutex Shop).
const TIENDAS = ['formas.shop', 'noestres.com.ar', 'stpo.com.ar'];
// Solo a la tienda: un link que llega de afuera se muestra en el Hub para que lo abra una persona.
// Con la clave de prueba (`prueba`) entra también el DEV de STP, que es de otro dominio y va sin https: esos links no se le muestran a nadie.
export function linkDeStp(v: unknown, campo: string, prueba = false): string {
  let u: URL;
  try { u = new URL(String(v ?? '')); } catch { throw new DatoMalo(campo, `«${campo}» tiene que ser un link completo (https://…).`); }
  const host = u.hostname.toLowerCase();
  const es = (...ds: string[]) => ds.some((d) => host === d || host.endsWith(`.${d}`));
  const vale = (u.protocol === 'https:' && es(...TIENDAS)) || (prueba && /^https?:$/.test(u.protocol) && es('braintive.com'));
  if (!vale || u.username || u.password || u.port || u.href.length > 1000) {
    throw new DatoMalo(campo, `«${campo}» tiene que ser un link https de formas.shop, noestres.com.ar o stpo.com.ar.`);
  }
  return u.href;
}

function texto(v: unknown, campo: string, max: number, obligatorio: true): string;
function texto(v: unknown, campo: string, max: number, obligatorio?: false): string | null;
function texto(v: unknown, campo: string, max: number, obligatorio = false) {
  if (v != null && typeof v !== 'string' && typeof v !== 'number') throw new DatoMalo(campo, `«${campo}» tiene que ser un texto.`);
  // eslint-disable-next-line no-control-regex
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s && obligatorio) throw new DatoMalo(campo, `Falta «${campo}».`);
  if (s.length > max) throw new DatoMalo(campo, `«${campo}» va hasta ${max} caracteres.`);
  return s || null;
}

function numero(v: unknown, campo: string, min: number, max: number) {
  // Número de JSON, no texto: «1.500» se podría leer como uno y medio.
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new DatoMalo(campo, `«${campo}» tiene que ser un número (sin comillas), mayor o igual a ${min}.`);
  return v;
}

export function leerCotizacion(b: unknown, prueba = false): CotizacionStp {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new DatoMalo('cuerpo', 'El cuerpo tiene que ser un objeto JSON.');
  const c = b as Record<string, unknown>;
  const mail = texto(c.comercial, 'comercial', 200, true).toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(mail)) throw new DatoMalo('comercial', '«comercial» tiene que ser el mail de la comercial.');
  let negocio: number | null = null;
  if (c.negocio != null && c.negocio !== '') {
    negocio = Number(c.negocio);
    if (!Number.isSafeInteger(negocio) || negocio <= 0) throw new DatoMalo('negocio', '«negocio» tiene que ser el número que devolvió la búsqueda de negocios, o null.');
  }
  const moneda = String(c.moneda ?? 'ARS').toUpperCase();
  if (moneda !== 'ARS' && moneda !== 'USD') throw new DatoMalo('moneda', '«moneda» puede ser ARS o USD.');
  const estado = String(c.estado ?? 'vigente');
  if (estado !== 'vigente' && estado !== 'anulada') throw new DatoMalo('estado', '«estado» puede ser vigente o anulada.');
  let actualizada: string | null = null;
  if (c.actualizada != null) {
    const s = String(c.actualizada);
    const t = /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:?\d\d)$/.test(s) ? Date.parse(s) : NaN;
    if (Number.isNaN(t)) throw new DatoMalo('actualizada', '«actualizada» va con zona horaria, por ejemplo 2026-12-23T15:04:05-03:00.');
    actualizada = new Date(t).toISOString();
  }
  if (!Array.isArray(c.productos) || !c.productos.length) throw new DatoMalo('productos', 'Falta «productos» (una lista con al menos uno).');
  if (c.productos.length > MAX_PRODUCTOS) throw new DatoMalo('productos', `«productos» va hasta ${MAX_PRODUCTOS}.`);
  const productos = c.productos.map((x, i): ProductoCot => {
    const campo = `productos[${i}]`;
    if (!x || typeof x !== 'object') throw new DatoMalo(campo, `«${campo}» tiene que ser un objeto.`);
    const p = x as Record<string, unknown>;
    if (!Array.isArray(p.opciones) || !p.opciones.length || p.opciones.length > MAX_OPCIONES) throw new DatoMalo(`${campo}.opciones`, `«${campo}.opciones» lleva entre 1 y ${MAX_OPCIONES} cantidades con su precio.`);
    return {
      sku: texto(p.sku, `${campo}.sku`, 100), nombre: texto(p.nombre, `${campo}.nombre`, 300, true),
      opciones: p.opciones.map((o, j) => ({
        cantidad: numero((o as Opcion)?.cantidad, `${campo}.opciones[${j}].cantidad`, 1, 10_000_000),
        precio_unitario: numero((o as Opcion)?.precio_unitario, `${campo}.opciones[${j}].precio_unitario`, 0, 1_000_000_000),
      })).sort((a, z) => a.cantidad - z.cantidad || a.precio_unitario - z.precio_unitario)
        // La misma cantidad al mismo precio es la misma opción; a otro precio (con uno o dos logos) es otra.
        .filter((o, j, todas) => !j || o.cantidad !== todas[j - 1].cantidad || o.precio_unitario !== todas[j - 1].precio_unitario),
    };
  });
  return {
    id: texto(c.id, 'id', 100, true), numero: texto(c.numero, 'numero', 40) ?? texto(c.id, 'id', 40, true), comercial: mail, negocio,
    cliente: texto(c.cliente, 'cliente', 200), link: linkDeStp(c.link, 'link', prueba), link_pdf: c.link_pdf ? linkDeStp(c.link_pdf, 'link_pdf', prueba) : null,
    moneda, estado, actualizada, productos,
  };
}

// Una cotización suele llevar alternativas (30, 100 y 200 del mismo producto, o varios productos para que el cliente elija):
// sumarlas no dice cuánto vale el negocio. Se muestra entre cuánto y cuánto va cada opción, y el monto sale de lo que la
// comercial marca (`montoElegido`).
const redondo = (n: number) => Math.round(n * 100) / 100;
export function rangoDe(productos: ProductoCot[]) {
  const t = productos.flatMap((p) => p.opciones.map((o) => redondo(o.cantidad * o.precio_unitario)));
  return { opciones: t.length, desde: Math.min(...t), hasta: Math.max(...t) };
}

export interface Elegido { producto: number; cantidad: number; precio_unitario?: number }
// Lo marcado: de cada producto (por su lugar en la lista), una sola de las opciones cotizadas. El precio hace falta solo si esa
// cantidad está cotizada a más de uno.
export function montoElegido(productos: ProductoCot[], v: unknown): { elegido: Elegido[]; monto: number } {
  if (!Array.isArray(v) || !v.length) throw new DatoMalo('elegido', 'Marcá al menos un producto con su cantidad.');
  const vistos = new Set<number>();
  let monto = 0;
  const elegido = v.map((x): Elegido => {
    const { producto, cantidad, precio_unitario: precio } = (x ?? {}) as Elegido;
    const os = Number.isInteger(producto) ? productos[producto]?.opciones.filter((y) => y.cantidad === cantidad && (precio == null || y.precio_unitario === precio)) ?? [] : [];
    if (os.length > 1) throw new DatoMalo('elegido', 'Esa cantidad está cotizada a más de un precio: decí cuál con «precio_unitario».');
    const [o] = os;
    if (!o) throw new DatoMalo('elegido', 'Esa cantidad no está en la cotización.');
    if (vistos.has(producto)) throw new DatoMalo('elegido', 'De cada producto va una sola cantidad.');
    vistos.add(producto);
    monto += o.cantidad * o.precio_unitario;
    return { producto, cantidad, precio_unitario: o.precio_unitario };
  });
  return { elegido, monto: redondo(monto) };
}

// Lo que se compara para saber si cambió: todo menos la fecha y el negocio (elegir otro negocio no es una versión nueva).
export const paraHuella = (c: CotizacionStp) => JSON.stringify([c.numero, c.comercial, c.cliente, c.link, c.link_pdf, c.moneda, c.estado, c.productos]);

// Nombres para STP: a un negocio que entró por WhatsApp le puede quedar un teléfono o un mail de nombre. Eso no sale.
export function sinContacto(v: unknown): string {
  const s = String(v ?? '').replace(/[^\s@<>()]+@[^\s@<>()]+/g, '···').replace(/\+?\d[\d\s().-]{5,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '···' : m));
  return s.replace(/\s+/g, ' ').trim();
}
