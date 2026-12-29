// El boceto de cada artículo de Producción, sin importar nada: lo usan el servidor (bocetoProduccion.ts) y las pantallas.
// Pedido de Producción del 23/12/2026: el producto avanza aunque falte el boceto (se manda al impresor y espera ahí). El
// estado dice dónde está; el boceto va aparte y acompaña al producto en cualquier estado.

// sin_dato: ya está en el impresor y nadie cargó ni dijo nada del boceto (se pregunta, no se afirma que falta).
// esperando_cliente: se le mandó al cliente para que lo apruebe y todavía no contestó (bocetosCliente.ts; Ro, 24/12/2026).
export type Boceto = 'falta' | 'para_aprobar' | 'esperando_cliente' | 'aprobado' | 'no_lleva' | 'sin_dato';
export type MarcaBoceto = 'falta' | 'aprobado' | 'no_lleva';
// Lo que se elige en la ventana: una marca o, si hay un archivo cargado que está mal, pasarlo a «para aprobar».
// sin_logo: se entrega liso (sinLogo.ts); se guarda en el producto del pedido, no como marca del boceto.
export type EligeBoceto = MarcaBoceto | 'para_aprobar' | 'sin_logo';
export const VA_SIN_LOGO = 'Va sin logo';
export const MARCAS_BOCETO: readonly MarcaBoceto[] = ['aprobado', 'falta', 'no_lleva'];
export const NOMBRE_BOCETO: Record<Boceto, string> = { falta: 'Falta boceto', para_aprobar: 'Boceto para aprobar', esperando_cliente: 'Esperando al cliente', aprobado: 'Boceto aprobado', no_lleva: 'No lleva boceto', sin_dato: '¿Boceto?' };

export const ESPERA_BOCETO = 'boceto pendiente';
export const EN_IMPRESOR = 'en el impresor';
const IMPRESO = ['impresión aprobada', 'articulo con logo'];
// Los primeros son los de un producto sin arrancar, como los ve la pantalla (estadoVentas.ts); en la base es «ingreso de pedido» o «pdv».
const ANTES_DE_IMPRIMIR = ['pedido confirmado', 'pendiente de anticipo', 'pendiente boceto digital', 'pendiente de boceto u oc', 'listo para producción', 'ingreso de pedido', 'pdv', 'en espera de confirmación', 'personales', ESPERA_BOCETO, 'pedido al proveedor', 'ingreso proveedor/ stock',
  'en control de depósito', EN_IMPRESOR];

// Los que cuentan en «Sin boceto»: todo lo que todavía no tiene un boceto aprobado, según lo que se sabe.
export const sinBoceto = (b: Boceto | null | undefined) => b === 'falta' || b === 'para_aprobar' || b === 'esperando_cliente' || b === 'sin_dato';
export const bocetoResuelto = (b: Boceto | null | undefined) => b === 'aprobado' || b === 'no_lleva';

// Pasar de `de` a `a` da por aprobada la impresión: con el boceto sin resolver, hay que confirmarlo.
export const apruebaImpresion = (de: string, a: string) => IMPRESO.includes(a) && ANTES_DE_IMPRIMIR.includes(de);
// Sale de «boceto pendiente» y sigue adelante (al proveedor, al depósito, al impresor): si no se dice nada, queda que falta.
export const sigueSinBoceto = (de: string, a: string) => de === ESPERA_BOCETO && ANTES_DE_IMPRIMIR.indexOf(a) > ANTES_DE_IMPRIMIR.indexOf(ESPERA_BOCETO);
// Qué hay que preguntar antes de cambiar el estado: «imprimir», «avanza» o nada.
export function preguntaBoceto(de: string, a: string, b: Boceto | null | undefined): 'imprimir' | 'avanza' | null {
  if (bocetoResuelto(b)) return null;
  return apruebaImpresion(de, a) ? 'imprimir' : sigueSinBoceto(de, a) ? 'avanza' : null;
}

// Los bocetos cargados de cada producto de un pedido, para las pantallas y el conector. Van por el código (en una prenda, el de
// cualquiera de sus talles). Dos productos distintos pueden compartir un SKU genérico: ahí decide el nombre, como en Producción
// (archivosDe de bocetoProduccion.ts); si no alcanza, no es de ninguno.
const llano = (s: string | null | undefined) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function bocetosPorProducto<B extends { producto: string | null; producto_nombre?: string | null }>(bocetos: B[], productos: Array<{ nombre: string; claves: string[] }>): B[][] {
  return productos.map((p) => bocetos.filter((b) => {
    if (b.producto == null || !p.claves.includes(b.producto)) return false;
    const comparten = productos.some((q) => q !== p && q.claves.includes(b.producto!) && llano(q.nombre) !== llano(p.nombre));
    return !comparten || (!!b.producto_nombre && llano(p.nombre).startsWith(llano(b.producto_nombre)));
  }));
}
// El que vale: el último cargado.
export const ultimoBoceto = <B extends { id: number }>(bs: B[]): B | null => bs.reduce<B | null>((u, b) => (u && u.id > b.id ? u : b), null);

// ---------- El iconito de bocetos de Producción (28 y 29/12/2026) ----------
// Dice si falta esa información, no si el boceto está aprobado (eso es la marca de arriba). Está siempre, salvo en lo que ya se
// produjo sin boceto. Verde, «asignado»: no le falta nada, porque tiene un boceto cargado o porque alguien ya dijo que va sin logo,
// que no lleva boceto o que está aprobado. Naranja, «sin_asignar»: el producto no tiene, pero el PDV tiene bocetos que nadie
// asignó: los del pedido sin producto y los que se mandaron por la conversación con «boceto» en el nombre, como en Depósito.
// Rojo, «falta»: no hay ninguno, ni asignado ni cargado.
export interface BocetosSueltos { total: number; bocetos: number[]; conversacion: Array<{ id: number; nombre: string; mime: string; quien: string | null; at: string }> }
export type IconoBoceto = 'asignado' | 'sin_asignar' | 'falta';
export interface ParaIcono { estado: string; boceto?: Boceto | null; boceto_id?: number | null; sin_logo?: boolean; piezas?: number; grupo?: string | null }
const ANULADOS = ['anulado', 'anulada', 'cancelado'];
const YA_PRODUCIDO = ['listo para entergar', 'listo para entregar', 'parcial entregado', 'entregados', ...ANULADOS];
export const tieneBoceto = (a: ParaIcono) => !!a.boceto_id || !!a.sin_logo || bocetoResuelto(a.boceto);
// `piezas`: un artículo desglosado; el boceto es de cada pieza y su iconito las resume (iconoBocetoPdv con las piezas).
export const leFaltaBoceto = (a: ParaIcono) => !a.piezas && !tieneBoceto(a) && !YA_PRODUCIDO.includes(a.estado);
export function iconoBoceto(a: ParaIcono, sueltos: BocetosSueltos | null | undefined): IconoBoceto | null {
  if (a.piezas) return null;
  return tieneBoceto(a) ? 'asignado' : !leFaltaBoceto(a) ? null : sueltos?.total ? 'sin_asignar' : 'falta';
}
// El de la fila del PDV, y el de un artículo desglosado con sus piezas: verde si a ninguno le falta; naranja con la cuenta («2/3»)
// si a alguno le falta; naranja sin cuenta si les falta a todos y hay sin asignar; rojo si no hay ninguno. Los talles de una prenda
// son un solo producto. No cuentan los anulados ni los que ya se produjeron sin boceto.
export interface IconoPdv { icono: IconoBoceto; con: number; de: number }
export function iconoBocetoPdv(arts: ParaIcono[], sueltos: BocetosSueltos | null | undefined): IconoPdv | null {
  const productos = new Map<unknown, { con: boolean; falta: boolean }>();
  for (const a of arts) {
    if (a.piezas || ANULADOS.includes(a.estado)) continue;
    const x = productos.get(a.grupo ?? a) ?? { con: false, falta: false };
    if (tieneBoceto(a)) x.con = true;
    else if (leFaltaBoceto(a)) x.falta = true;
    productos.set(a.grupo ?? a, x);
  }
  const con = [...productos.values()].filter((x) => x.con).length;
  const falta = [...productos.values()].filter((x) => !x.con && x.falta).length;
  if (!con && !falta) return null;
  return { icono: !falta ? 'asignado' : con || sueltos?.total ? 'sin_asignar' : 'falta', con, de: con + falta };
}
export const esNombreDeBoceto = (nombre: string | null | undefined) => /\bboceto/.test(llano(nombre));

// Cómo está un archivo cargado. `cliente` (la columna de bocetos): con espera o mandar, el cliente todavía no aprobó esa versión.
export type EstadoArchivo = 'aprobado' | 'para_aprobar' | 'esperando_cliente';
export const estadoArchivo = (b: { estado: string; cliente?: string | null }): EstadoArchivo =>
  b.estado !== 'aprobado' ? 'para_aprobar' : b.cliente === 'espera' || b.cliente === 'mandar' ? 'esperando_cliente' : 'aprobado';

// El boceto de un artículo. Con archivos cargados manda el último: arranca aprobado, y si Producción lo pasó a «para aprobar» no
// alcanza con que haya uno anterior aprobado. Lo único que le gana a uno sin aprobar es un «no lleva» marcado después.
export function bocetoDe(x: { estado: string; archivo: { estado: EstadoArchivo; nuevo: string } | null; marca: { marca: MarcaBoceto; at: string } | null; sinLogo: boolean }): Boceto | null {
  if (x.archivo?.estado === 'aprobado') return 'aprobado';
  if (x.archivo) return x.marca?.marca === 'no_lleva' && x.marca.at >= x.archivo.nuevo ? 'no_lleva' : x.archivo.estado;
  if (x.sinLogo) return 'no_lleva';
  if (x.marca) return x.marca.marca;
  return x.estado === ESPERA_BOCETO ? 'falta' : x.estado === EN_IMPRESOR ? 'sin_dato' : null;
}
