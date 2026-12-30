import { aReparto, type RepartoTexto } from '../../src/rotuloReparto';
import { nombreParaImpresor } from '../../../src/worker/articuloCorto';
import { bultosPara, type EntranAntes } from '../../src/porBulto';
import type { DatosCliente } from '../../src/rotuloCliente';
import { armarBultos, faltaReparto, totalRenglones, type DatosRotulo, type ProductoRotulo, type RenglonRotulo } from '../../src/rotulo';

// Las entregas del Rotulador: lo que llega del Hub (src/worker/rotulador.ts) y lo que la persona cambia encima. Los cambios se
// recuerdan solo en este navegador, por PDV; no tocan el pedido ni el Cronograma.
export type Campos = Pick<DatosRotulo, 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso'>;
export interface EntregaHub extends Campos { nombre: string; fecha: string | null; hecha: boolean; bultos: number | null; renglones: RenglonRotulo[]; productos: ProductoRotulo[]; avisos: string[]; propuesto?: string }
export interface DatosPdv { pdv: string; cliente: string; unidad: string; hoy: string; entregas: EntregaHub[]; del_cliente?: DatosCliente }
export interface Producto { id: string; nombre: string; cantidad: string }
export interface Entrega extends Campos {
  grupo?: string;      // de qué entrega salió: las que se dividieron de la misma lo comparten, y al borrar una lo suyo vuelve a otra
  repartir?: boolean;  // la cantidad se reparte entre los bultos (si no dice nada, sí)
  reparto?: RepartoTexto | null;   // cuánto va en cada bulto, dicho a mano
  entran?: Record<string, string>;   // cuántos entran por bulto, por producto: con todos, los bultos se calculan
  id: string; fecha: string | null; hecha: boolean; imprime: boolean; fragil: boolean; bultos: string; productos: Producto[]; renglones: RenglonRotulo[]; avisos: string[];
  propuesto?: string;   // el expreso que propone el Hub si va al interior
  calleHub: string;   // la dirección que trajo el Hub: si se cambió, el aviso de «no está confirmada» ya no va
}

// Con «n» adelante: los que empiezan con «h» son los de las entregas que vienen del Hub.
export const nuevoId = () => `n${Math.random().toString(36).slice(2, 10)}`;
export const aNumero = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null; };
export const aTexto = (n: number | null) => (n == null ? '' : String(n).replace('.', ','));

// Si la mesa ya dijo cuántos entran de cada producto (cada uno en una sola medida), viene puesto.
function entranDe(ps: Array<{ id: string }>, rs: RenglonRotulo[]): Record<string, string> {
  const suyos = ps.map((p) => rs.filter((r) => r.productos.includes(p.id)));
  return suyos.every((x) => x.length === 1 && x[0].productos.length === 1 && x[0].por_caja) ? Object.fromEntries(ps.map((p, i) => [p.id, aTexto(suyos[i][0].por_caja!)])) : {};
}
// Los bultos de cada producto según cuántos entran, o null si falta decirlo de alguno.
export function calculados(e: Pick<Entrega, 'productos' | 'entran'>): RenglonRotulo[] | null {
  const ps = e.productos.filter((p) => p.nombre.trim());
  const rs = ps.map((p) => { const q = aNumero(p.cantidad), k = aNumero(e.entran?.[p.id] ?? ''); return q && k ? { cantidad: bultosPara(q, k), productos: [p.id], por_caja: k } : null; });
  return rs.length && rs.every((r) => r != null) ? rs as RenglonRotulo[] : null;
}
const recalcular = (e: Entrega): Entrega => { const rs = calculados(e); return rs ? { ...e, renglones: rs, bultos: String(totalRenglones(rs)), reparto: null } : e; };

export const delHub = (d: DatosPdv): Entrega[] => d.entregas.map((e, i) => ({
  id: `h${i}`, grupo: `h${i}`, destinatario: e.destinatario, contacto: e.contacto, calle: e.calle, localidad: e.localidad, expreso: e.expreso, calleHub: e.calle, fecha: e.fecha, hecha: e.hecha, imprime: !e.hecha,
  fragil: false, bultos: e.bultos ? String(e.bultos) : '', renglones: e.renglones, avisos: e.avisos, propuesto: e.propuesto, entran: entranDe(e.productos, e.renglones), productos: e.productos.map((p) => ({ id: p.id, nombre: p.nombre, cantidad: aTexto(p.cantidad) })),
}));
export const enBlanco = (): Entrega => ({ id: nuevoId(), grupo: nuevoId(), destinatario: '', contacto: '', calle: '', localidad: '', expreso: '', calleHub: '', fecha: null, hecha: false, imprime: true, fragil: false, bultos: '', renglones: [], avisos: [],
  productos: [{ id: nuevoId(), nombre: '', cantidad: '' }] });

// Lo que lleva el PDV entero de cada producto. Sale siempre del Hub, no de lo guardado en el navegador.
export type Totales = Map<string, number>;
export const totalesDe = (d: DatosPdv): Totales => new Map(d.entregas.flatMap((e) => e.productos.flatMap((p) => (p.total == null ? [] : [[p.id, p.total] as const]))));
// Cuántos entraron por bulto otras veces, en la caja que más se usó (entran.ts del servidor). Tampoco se guarda en el navegador.
export type Antes = Map<string, EntranAntes>;
export const antesDe = (d: DatosPdv): Antes => new Map(d.entregas.flatMap((e) => e.productos.flatMap((p) => (p.entran_antes?.[0] ? [[p.id, p.entran_antes[0]] as const] : []))));
export const productosDe = (e: Entrega, totales: Totales): ProductoRotulo[] => e.productos.filter((p) => p.nombre.trim()).map((p) => ({ id: p.id, nombre: p.nombre.trim(), cantidad: aNumero(p.cantidad), total: totales.get(p.id) ?? null }));
// `vestir`: les pone el código y el nombre del cliente (rotuloCliente.tsx).
export const bultosDe = (e: Entrega, totales: Totales, vestir: (ps: ProductoRotulo[]) => ProductoRotulo[] = (ps) => ps) => armarBultos(vestir(productosDe(e, totales)), e.renglones, Number(e.bultos) || 0, { repartir: e.repartir !== false, manual: e.reparto && aReparto(e.reparto) });
export const faltaEnBultos = (e: Entrega) => (e.reparto ? faltaReparto(productosDe(e, new Map()), Number(e.bultos) || 0, aReparto(e.reparto)) : '');

// Con cuántos entran por bulto de todos los productos, los bultos salen solos; si se escriben otros bultos, valen esos.
// Si cambian los bultos o las cantidades, lo dicho a mano para cada bulto ya no vale: se vuelve a repartir solo.
const cantidades = (ps: Producto[]) => ps.map((p) => `${p.id}:${p.cantidad}`).join();
export function conCambio(e: Entrega, c: Partial<Entrega>): Entrega {
  const bultos = c.bultos !== undefined && c.bultos !== e.bultos, productos = !!c.productos && cantidades(c.productos) !== cantidades(e.productos);
  const x: Entrega = { ...e, ...c, ...(bultos || productos ? { reparto: null } : {}) };
  if (bultos) return calculados(e) ? { ...x, entran: {}, renglones: [] } : x;
  if (!c.entran && !productos) return x;
  // Dejó de estar completo: los bultos calculados ya no valen.
  return calculados(x) ? recalcular(x) : calculados(e) ? { ...x, bultos: '', renglones: [], reparto: null } : x;
}

// Dividir: `pasa` dice cuánto de cada producto va a la entrega nueva (o todo, si no tiene cantidad). Las dos quedan sin bultos:
// las cajas ya no son las mismas (salvo que se haya dicho cuántos entran: se vuelven a calcular).
export function dividir(e: Entrega, pasa: Record<string, number | true>): [Entrega, Entrega] {
  const queda: Producto[] = [], va: Producto[] = [];
  for (const p of e.productos) {
    const q = pasa[p.id], n = aNumero(p.cantidad);
    if (q === undefined || q === 0) { queda.push(p); continue; }
    if (q === true || n == null || q >= n) { va.push(p); continue; }
    queda.push({ ...p, cantidad: aTexto(Math.round((n - q) * 100) / 100) });
    va.push({ ...p, cantidad: aTexto(q) });
  }
  return [recalcular({ ...e, productos: queda, bultos: '', renglones: [], reparto: null }), recalcular({ ...e, id: nuevoId(), productos: va, bultos: '', renglones: [], reparto: null, hecha: false, imprime: true })];
}

// Borrar una entrega. Si se había dividido de otra, lo que llevaba vuelve a la otra (`a`): así el PDV sigue sumando lo mismo
// (pedido de Rodrigo del 29/12/2026). Si queda igual que en el Hub, vuelven también sus bultos. Una que vino separada del Hub solo se saca.
export function borrar(entregas: Entrega[], e: Entrega, hub: Entrega[]): { quedan: Entrega[]; a: string | null } {
  const quedan = entregas.filter((x) => x.id !== e.id);
  const otra = e.grupo ? quedan.find((x) => x.grupo === e.grupo) : undefined;
  if (!otra) return { quedan, a: null };
  const productos = otra.productos.map((p) => {
    const q = aNumero(p.cantidad), suma = aNumero(e.productos.find((y) => y.id === p.id)?.cantidad ?? '');
    return q == null || suma == null ? p : { ...p, cantidad: aTexto(Math.round((q + suma) * 100) / 100) };
  });
  productos.push(...e.productos.filter((p) => !productos.some((y) => y.id === p.id)));
  const original = hub.find((x) => x.id === e.grupo);
  // En el orden del Hub: un producto que se había ido entero no queda al final.
  const orden = (p: Producto) => { const i = original?.productos.findIndex((y) => y.id === p.id) ?? -1; return i < 0 ? 999 : i; };
  productos.sort((x, y) => orden(x) - orden(y));
  const igual = !!original && cantidades(productos) === cantidades(original.productos);
  return { quedan: quedan.map((x) => (x.id !== otra.id ? x : igual ? { ...x, productos, reparto: null, bultos: original.bultos, renglones: original.renglones, entran: original.entran }
    : recalcular({ ...x, productos, reparto: null, bultos: '', renglones: [], entran: { ...e.entran, ...x.entran } }))), a: otra.id };
}

// Lo que cambió cada uno, en este navegador. `base`: cómo estaba en el Hub, para avisar si después cambió. Se borra solo a los 30 días.
const CLAVE = 'rotulador:pdv:';
const DIAS = 30;
export interface Borrador { at: number; base: string; entregas: Entrega[] }
export const firma = (d: DatosPdv) => JSON.stringify(sinTotal(d.entregas));
// Lo guardado antes del 28/12/2026 a la tarde tenía el importador en el nombre de los productos («… - Zecat»): se saca al leerlo.
const sinImportador = <T extends { productos: Array<{ nombre: string }> }>(es: T[]): T[] => es.map((e) => ({ ...e, productos: e.productos.map((p) => ({ ...p, nombre: nombreParaImpresor(p.nombre) })) }));
// Lo guardado antes del 29/12/2026 no dice de qué entrega salió cada una: se sabe por los productos, que conservan su id al dividir.
const conGrupo = (es: Entrega[], base: EntregaHub[]) => es.map((e) => {
  if (e.grupo) return e;
  const i = base.findIndex((b) => b.productos.some((p) => e.productos.some((y) => y.id === p.id)));
  return { ...e, grupo: i < 0 ? e.id : `h${i}` };
});
// La firma de antes no tenía el total de cada producto: se compara sin él, para no avisar que el pedido cambió.
const sinTotal = (es: EntregaHub[]) => es.map((e) => ({ ...e, productos: e.productos.map((p) => ({ ...p, total: undefined, entran_antes: undefined, base: undefined, codigo: undefined, en_cliente: undefined, recordado: undefined })) }));
export function leerBorrador(pdv: string): Borrador | null {
  try {
    const b = JSON.parse(localStorage.getItem(CLAVE + pdv) ?? 'null') as Borrador | null;
    if (!b || !Array.isArray(b.entregas) || b.at <= Date.now() - DIAS * 86_400_000) return null;
    const base = sinImportador(JSON.parse(b.base) as EntregaHub[]);
    return { ...b, base: JSON.stringify(sinTotal(base)), entregas: conGrupo(sinImportador(b.entregas), base) };
  } catch { return null; }
}
export function guardarBorrador(pdv: string, b: Borrador | null) {
  try {
    if (b) localStorage.setItem(CLAVE + pdv, JSON.stringify(b)); else localStorage.removeItem(CLAVE + pdv);
  } catch { /* sin lugar o sin permiso: se trabaja igual, pero no se recuerda */ }
}
export function limpiarBorradores() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(CLAVE) && !leerBorrador(k.slice(CLAVE.length))) localStorage.removeItem(k);
  } catch { /* nada que limpiar */ }
}
