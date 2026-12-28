// Los rótulos de las cajas de una entrega (pedido de Rodrigo del 23/12/2026; docs/ROTULOS.md): los datos para armarlos y la
// hoja para imprimir. El dibujo es el de web/src/rotulo.ts, el mismo de la ventana «Rótulos» de Depósito y del Cronograma.
//
// Nada se guarda: el destinatario, la dirección (la misma que resuelve la ruta del día), quién recibe, el expreso, los
// productos y los bultos salen de lo que ya está cargado. Lo que falta o no está confirmado va en `avisos`, y sin
// destinatario, dirección o cantidad de bultos no se imprime.
import type { Env, User } from './env';
import { HttpError } from './env';
import { nombreParaImpresor } from './articuloCorto';
import { rutaDelDia, type Parada } from './cronograma';
import { tarjetaConBultos, type TarjetaDeposito } from './deposito';
import { armarBultos, faltaRotulo, htmlRotulos, medidaRotulo, partirDireccion, totalRenglones, type DatosRotulo, type ProductoRotulo } from '../../web/src/rotulo';
import { totalBultos } from '../../web/src/bultos';

export interface DestinoRotulo extends Pick<DatosRotulo, 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso'> { nombre: string; productos: ProductoRotulo[]; avisos: string[] }

export const limpio = (s: unknown, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const UNIDADES: Record<string, string> = { 'FORMAS SHOP': 'Formas Shop', CORPORATE: 'Corporate', 'NO ESTRES': 'NoEstrés', NOESTRES: 'NoEstrés' };
export const unidadRotulo = (u: string | null) => UNIDADES[limpio(u).toUpperCase().replace('É', 'E')] ?? limpio(u);
export const pdvRotulo = (n: string | null) => limpio(n).replace(/^0+(?=\d)/, '');
// De dónde salió una dirección que nadie cargó en el pedido: hay que mirarla antes de pegarla en una caja.
const DE_DONDE: Partial<Record<NonNullable<Parada['origen']>, string>> = { finnegans: 'es la de Finnegans', ultima_entrega: 'es la de la última entrega a este cliente', empresa: 'es la de la ficha de la empresa', libreta: 'es la de la libreta de direcciones' };

// El importador no va en la caja: la ve el cliente (pedido de Rodrigo del 28/12/2026). En Finnegans el nombre del artículo termina
// con él («… - Nylon - Zecat»). `proveedores`: los de Producción, para sacar también a los que no son de catálogo.
export const proveedoresDe = async (db: D1Database) => (await db.prepare("SELECT nombre FROM produccion_opciones WHERE campo = 'proveedor'").all<{ nombre: string }>()).results.map((r) => r.nombre);

export function productosDe(t: TarjetaDeposito, proveedores: string[], ids?: Set<string>): ProductoRotulo[] {
  return t.productos.filter((p) => !ids || p.ids.some((id) => ids.has(id)))
    .map((p) => ({ id: p.id, cantidad: p.cantidad, nombre: nombreParaImpresor(limpio(p.nombre), proveedores) + (p.talles && p.talles.length > 1 ? ` (${p.talles.map((x) => `${x.talle} ${x.cantidad ?? '–'}`).join(' · ')})` : '') }));
}

export function destinoDe(t: TarjetaDeposito, p: Parada, proveedores: string[]): DestinoRotulo {
  const texto = p.expreso ? p.destino ?? null : p.direccion;
  const { calle, localidad } = partirDireccion(texto, p.expreso ? null : p.detalle);
  const cliente = limpio(p.expreso?.cliente ?? t.cliente ?? p.nombre);
  const contacto = limpio(p.recibe?.contacto || (p.expreso ? '' : [p.lugar?.contacto, p.lugar?.telefono].filter(Boolean).join(' · ')));
  const avisos: string[] = [];
  if (!calle) avisos.push('Falta la dirección de entrega.');
  else if (p.expreso) avisos.push('Va por expreso: revisá que la dirección sea la del cliente.');
  else if (p.origen && DE_DONDE[p.origen]) avisos.push(`La dirección no está confirmada en el pedido: ${DE_DONDE[p.origen]}.`);
  if (calle && !localidad) avisos.push('Falta la localidad.');
  else if (p.expreso && localidad && !/\d{4}/.test(localidad)) avisos.push('Falta el código postal: los expresos lo piden.');
  if (!contacto) avisos.push('No está cargado quién recibe.');
  return { nombre: limpio(p.sitio) || limpio(texto) || cliente, destinatario: [cliente, limpio(p.sitio)].filter(Boolean).join(' · '), contacto, calle, localidad,
    expreso: limpio(p.expreso?.nombre), productos: productosDe(t, proveedores, new Set(p.movimientos.map((m) => m.id))), avisos };
}

// Lo que no es una parada: lo retira el cliente en Formas (el rótulo dice para quién es) o no hay ninguna dirección.
export const sinParada = (t: TarjetaDeposito, retira: boolean, proveedores: string[]): DestinoRotulo => ({ nombre: retira ? 'Lo retira el cliente' : 'Sin dirección', destinatario: limpio(t.cliente), contacto: '',
  calle: retira ? 'Lo retira el cliente en Formas' : '', localidad: '', expreso: '', productos: productosDe(t, proveedores), avisos: retira ? [] : ['Falta la dirección de entrega.'] });

export async function datosRotulos(env: Env, user: User, clave: unknown) {
  const t = await tarjetaConBultos(env.DB, user, clave);
  if (t.tipo !== 'entrega') throw new HttpError(400, 'Los rótulos son de las entregas a clientes.');
  const ids = new Set(t.productos.flatMap((p) => p.ids));
  const [ruta, proveedores] = await Promise.all([rutaDelDia(env, user, t.fecha, { buscar: false }), proveedoresDe(env.DB)]);
  const paradas = ruta.paradas.filter((p) => p.movimientos.some((m) => ids.has(m.id)));
  const destinos = paradas.map((p) => destinoDe(t, p, proveedores));
  if (!destinos.length) destinos.push(sinParada(t, t.retira_en_formas, proveedores));
  const renglones = (t.renglones ?? []).map((r) => ({ cantidad: r.cantidad, productos: r.productos }));
  // Con varios lugares en la misma tarjeta, los bultos anotados son de todos juntos: hay que decir cuántos van a cada uno.
  const varios = destinos.length > 1;
  const anotados = varios ? null : totalBultos(t.bultos) || totalRenglones(renglones) || null;
  return { tarjeta: t.clave, pdv: pdvRotulo(t.pdv), unidad: unidadRotulo(t.unidad), destinos, renglones: varios ? [] : renglones, bultos: anotados,
    avisos: anotados ? [] : [varios ? 'Esta entrega va a varios lugares: elegí uno y poné cuántos bultos van ahí.' : 'Todavía no se anotaron los bultos: poné cuántos son.'] };
}

// La hoja con todos los rótulos, para abrir e imprimir (la que da Claude). Lo que viene en la dirección le gana a lo cargado.
export async function hojaRotulos(env: Env, user: User, q: Record<string, string>) {
  const r = await datosRotulos(env, user, q.tarjeta);
  const d = r.destinos[Number(q.destino ?? 0)];
  if (!d) throw new HttpError(400, `Ese destino no existe: la entrega tiene ${r.destinos.length}.`);
  const campo = (k: 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso') => (q[k] === undefined ? d[k] : limpio(q[k]));
  const datos: DatosRotulo = { destinatario: campo('destinatario'), contacto: campo('contacto'), calle: campo('calle'), localidad: campo('localidad'), expreso: campo('expreso'), pdv: r.pdv, unidad: r.unidad, fragil: q.fragil === '1' };
  const n = q.bultos === undefined ? r.bultos ?? 0 : Number(q.bultos);
  const falta = faltaRotulo(datos, n);
  if (falta) throw new HttpError(400, falta);
  return htmlRotulos(datos, armarBultos(d.productos, r.renglones, n), medidaRotulo(q.medida).id, { barra: true });
}
