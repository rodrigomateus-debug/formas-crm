// Los rótulos de las cajas de una entrega (pedido de Rodrigo del 23/12/2026; docs/ROTULOS.md): los datos para armarlos y la
// hoja para imprimir. El dibujo es el de web/src/rotulo.ts, el mismo de la ventana «Rótulos» de Depósito y del Cronograma.
//
// Nada se guarda: el destinatario, la dirección (la misma que resuelve la ruta del día), quién recibe, el expreso, los
// productos y los bultos salen de lo que ya está cargado. Lo que falta o no está confirmado va en `avisos`, y sin
// destinatario, dirección o cantidad de bultos no se imprime.
import type { Env, User } from './env';
import { HttpError } from './env';
import { nombreParaImpresor } from './articuloCorto';
import { clienteParaRotular } from './clienteAprende';
import { exigirPide } from './clientePide';
import { rutaDelDia, sumaRenglones, type Parada } from './cronograma';
import { tarjetaConBultos, type TarjetaDeposito } from './deposito';
import { armarBultos, faltaReparto, faltaRotulo, htmlRotulos, medidaRotulo, partirDireccion, totalRenglones, type DatosRotulo, type ProductoRotulo, type Reparto } from '../../web/src/rotulo';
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

// Lo que lleva el PDV entero de cada producto, aunque salga en varias entregas (pedido de Rodrigo del 29/12/2026).
export async function totalesDe(db: D1Database, ts: TarjetaDeposito[]) {
  const tareas = [...new Set(ts.flatMap((t) => t.productos.flatMap((p) => p.ids.map(tareaDe))))];
  const { results } = await db.prepare('SELECT task_id, cantidad FROM produccion WHERE task_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(tareas)).all<{ task_id: string; cantidad: number | null }>();
  return new Map(results.map((r) => [r.task_id, r.cantidad]));
}
const tareaDe = (id: string) => id.split(':')[0];   // el movimiento es «tarea:entrega» o «tarea:entrega@lugar»
const totalDe = (ids: string[], totales: Totales) => { const xs = ids.map((id) => totales.get(tareaDe(id)) ?? null); return xs.some((x) => x == null) ? null : xs.reduce<number>((n, x) => n + x!, 0); };
type Totales = Map<string, number | null>;

export function productosDe(t: TarjetaDeposito, proveedores: string[], totales: Totales, ids?: Set<string>): ProductoRotulo[] {
  return t.productos.filter((p) => !ids || p.ids.some((id) => ids.has(id)))
    .map((p) => {
      const base = nombreParaImpresor(limpio(p.nombre), proveedores), talles = p.talles && p.talles.length > 1 ? ` (${p.talles.map((x) => `${x.talle} ${x.cantidad ?? '–'}`).join(' · ')})` : '';
      return { id: p.id, cantidad: p.cantidad, total: totalDe(p.ids, totales), ...(p.entran_antes ? { entran_antes: p.entran_antes } : {}), nombre: base + talles, ...(talles ? { base } : {}) };
    });
}

export function destinoDe(t: TarjetaDeposito, p: Parada, proveedores: string[], totales: Totales): DestinoRotulo {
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
    expreso: limpio(p.expreso?.nombre), productos: productosDe(t, proveedores, totales, new Set(p.movimientos.map((m) => m.id))), avisos };
}

// Lo que no es una parada: lo retira el cliente en Formas (el rótulo dice para quién es) o no hay ninguna dirección.
export const sinParada = (t: TarjetaDeposito, retira: boolean, proveedores: string[], totales: Totales): DestinoRotulo => ({ nombre: retira ? 'Lo retira el cliente' : 'Sin dirección', destinatario: limpio(t.cliente), contacto: '',
  calle: retira ? 'Lo retira el cliente en Formas' : '', localidad: '', expreso: '', productos: productosDe(t, proveedores, totales), avisos: retira ? [] : ['Falta la dirección de entrega.'] });

// Los bultos que anotó la mesa. `por_caja` va solo si se dijo: el Rotulador compara lo que llega con lo guardado.
const renglonesRotulo = (t: TarjetaDeposito) => (t.renglones ?? []).map((r) => ({ cantidad: r.cantidad, productos: r.productos, ...(r.por_caja ? { por_caja: r.por_caja } : {}), ...(r.por_bulto ? { por_bulto: r.por_bulto } : {}) }));

// La ventana, el Rotulador y sus hojas usan el mismo reparto. El id del producto incluye el lugar (@dir),
// aun si el nombre y la cantidad coinciden. Un total manual o un detalle incompleto no prueba cuántas cajas van ahí.
export function bultosPorDestino(t: TarjetaDeposito, destinos: DestinoRotulo[]) {
  const rs = renglonesRotulo(t);
  if (destinos.length === 1) return [{ renglones: rs, bultos: totalBultos(t.bultos) || totalRenglones(rs) || null }];
  const suma = sumaRenglones(t.renglones ?? []);
  const ids = destinos.flatMap((d) => d.productos.map((p) => p.id));
  const unicos = new Set(ids);
  const seguro = t.bultos && suma.c40 === t.bultos.c40 && suma.c60 === t.bultos.c60 && suma.otros === t.bultos.otros
    && unicos.size === ids.length && rs.every((r) => r.productos.length === 1 && unicos.has(r.productos[0]));
  return destinos.map((d) => {
    const productos = new Set(d.productos.map((p) => p.id));
    const propios = seguro ? rs.filter((r) => productos.has(r.productos[0])) : [];
    const completos = new Set(propios.map((r) => r.productos[0])).size === productos.size;
    const renglones = completos ? propios : [];
    return { renglones, bultos: totalRenglones(renglones) || null };
  });
}

export async function datosRotulos(env: Env, user: User, clave: unknown) {
  const t = await tarjetaConBultos(env.DB, user, clave);
  if (t.tipo !== 'entrega') throw new HttpError(400, 'Los rótulos son de las entregas a clientes.');
  const ids = new Set(t.productos.flatMap((p) => p.ids));
  const [ruta, proveedores, totales] = await Promise.all([rutaDelDia(env, user, t.fecha, { buscar: false }), proveedoresDe(env.DB), totalesDe(env.DB, [t])]);
  const paradas = ruta.paradas.filter((p) => p.movimientos.some((m) => ids.has(m.id)));
  const destinos = paradas.map((p) => destinoDe(t, p, proveedores, totales));
  if (!destinos.length) destinos.push(sinParada(t, t.retira_en_formas, proveedores, totales));
  const unidad = unidadRotulo(t.unidad);
  const cliente = await clienteParaRotular(env, user, t.pedido_id, limpio(t.cliente), destinos, unidad === 'Corporate');
  const reparto = bultosPorDestino(t, destinos);
  // La pantalla anterior lee el total de la tarjeta. Con varios lugares queda vacío para no imprimirlo dos veces.
  const varios = destinos.length > 1;
  const comunes = varios ? { renglones: [], bultos: null } : reparto[0];
  return { tarjeta: t.clave, pdv: pdvRotulo(t.pdv), unidad, cliente, ...comunes,
    destinos: destinos.map((d, i) => ({ ...d, ...reparto[i] })),
    avisos: reparto.every((r) => r.bultos) ? [] : [varios ? 'Revisá cuántos bultos van a cada destino.' : 'Todavía no se anotaron los bultos: poné cuántos son.'] };
}

// Cuánto va en cada bulto, dicho a mano: { id del producto: [cantidad del bulto 1, del 2…] }.
function leerReparto(productos: ProductoRotulo[], v: string | undefined): Reparto | null {
  if (!v) return null;
  let x: unknown;
  try { x = JSON.parse(v); } catch { throw new HttpError(400, 'El reparto no se entiende.'); }
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'El reparto no se entiende.');
  const r = x as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!productos.some((p) => p.id === k)) throw new HttpError(400, `El producto ${k} no está en la entrega.`);
  // Con uno a mano van todos: si falta alguno, no se sabría en qué bultos está.
  const falta = productos.find((p) => p.cantidad != null && !Array.isArray(r[p.id]));
  if (falta) throw new HttpError(400, `Falta decir cuánto de ${falta.nombre} va en cada bulto.`);
  return Object.fromEntries(productos.filter((p) => p.cantidad != null).map((p) => [p.id, (r[p.id] as unknown[]).map(Number)]));
}

// La hoja con todos los rótulos, para abrir e imprimir (la que da Claude). Lo que viene en la dirección le gana a lo cargado.
export async function hojaRotulos(env: Env, user: User, q: Record<string, string>) {
  const r = await datosRotulos(env, user, q.tarjeta);
  const d = r.destinos[Number(q.destino ?? 0)];
  if (!d) throw new HttpError(400, `Ese destino no existe: la entrega tiene ${r.destinos.length}.`);
  const campo = (k: 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso') => (q[k] === undefined ? d[k] : limpio(q[k]));
  const datos: DatosRotulo = { destinatario: campo('destinatario'), contacto: campo('contacto'), calle: campo('calle'), localidad: campo('localidad'), expreso: campo('expreso'), pdv: r.pdv, unidad: r.unidad, fragil: q.fragil === '1', oc: r.cliente.oc.numero ?? '' };
  const n = q.bultos === undefined ? d.bultos ?? 0 : Number(q.bultos);
  const manual = leerReparto(d.productos, q.reparto);
  const falta = faltaRotulo(datos, n) || faltaReparto(d.productos, n, manual);
  if (falta) throw new HttpError(400, falta);
  await exigirPide(env.DB, r.cliente, [{ calle: datos.calle, productos: d.productos }], q.etiqueta === '1');
  return htmlRotulos(datos, armarBultos(d.productos, d.renglones, n, { repartir: q.repartir !== '0', manual }), medidaRotulo(q.medida).id, { barra: true });
}
