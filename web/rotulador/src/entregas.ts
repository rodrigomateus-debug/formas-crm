import { nombreParaImpresor } from '../../../src/worker/articuloCorto';
import { armarBultos, type DatosRotulo, type ProductoRotulo, type RenglonRotulo } from '../../src/rotulo';

// Las entregas del Rotulador: lo que llega del Hub (src/worker/rotulador.ts) y lo que la persona cambia encima. Los cambios se
// recuerdan solo en este navegador, por PDV; no tocan el pedido ni el Cronograma.
export type Campos = Pick<DatosRotulo, 'destinatario' | 'contacto' | 'calle' | 'localidad' | 'expreso'>;
export interface EntregaHub extends Campos { nombre: string; fecha: string | null; hecha: boolean; bultos: number | null; renglones: RenglonRotulo[]; productos: ProductoRotulo[]; avisos: string[]; propuesto?: string }
export interface DatosPdv { pdv: string; cliente: string; unidad: string; hoy: string; entregas: EntregaHub[] }
export interface Producto { id: string; nombre: string; cantidad: string }
export interface Entrega extends Campos {
  id: string; fecha: string | null; hecha: boolean; imprime: boolean; fragil: boolean; bultos: string; productos: Producto[]; renglones: RenglonRotulo[]; avisos: string[];
  propuesto?: string;   // el expreso que propone el Hub si va al interior
  calleHub: string;   // la dirección que trajo el Hub: si se cambió, el aviso de «no está confirmada» ya no va
}

export const nuevoId = () => Math.random().toString(36).slice(2, 10);
export const aNumero = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null; };
export const aTexto = (n: number | null) => (n == null ? '' : String(n).replace('.', ','));

export const delHub = (d: DatosPdv): Entrega[] => d.entregas.map((e, i) => ({
  id: `h${i}`, destinatario: e.destinatario, contacto: e.contacto, calle: e.calle, localidad: e.localidad, expreso: e.expreso, calleHub: e.calle, fecha: e.fecha, hecha: e.hecha, imprime: !e.hecha,
  fragil: false, bultos: e.bultos ? String(e.bultos) : '', renglones: e.renglones, avisos: e.avisos, propuesto: e.propuesto, productos: e.productos.map((p) => ({ id: p.id, nombre: p.nombre, cantidad: aTexto(p.cantidad) })),
}));
export const enBlanco = (): Entrega => ({ id: nuevoId(), destinatario: '', contacto: '', calle: '', localidad: '', expreso: '', calleHub: '', fecha: null, hecha: false, imprime: true, fragil: false, bultos: '', renglones: [], avisos: [],
  productos: [{ id: nuevoId(), nombre: '', cantidad: '' }] });

export const bultosDe = (e: Entrega) => armarBultos(e.productos.filter((p) => p.nombre.trim()).map((p) => ({ id: p.id, nombre: p.nombre.trim(), cantidad: aNumero(p.cantidad) })), e.renglones, Number(e.bultos) || 0);

// Dividir: `pasa` dice cuánto de cada producto va a la entrega nueva (o todo, si no tiene cantidad). Las dos quedan sin bultos:
// las cajas ya no son las mismas.
export function dividir(e: Entrega, pasa: Record<string, number | true>): [Entrega, Entrega] {
  const queda: Producto[] = [], va: Producto[] = [];
  for (const p of e.productos) {
    const q = pasa[p.id], n = aNumero(p.cantidad);
    if (q === undefined || q === 0) { queda.push(p); continue; }
    if (q === true || n == null || q >= n) { va.push(p); continue; }
    queda.push({ ...p, cantidad: aTexto(Math.round((n - q) * 100) / 100) });
    va.push({ ...p, cantidad: aTexto(q) });
  }
  return [{ ...e, productos: queda, bultos: '', renglones: [] }, { ...e, id: nuevoId(), productos: va, bultos: '', renglones: [], hecha: false, imprime: true }];
}

// Lo que cambió cada uno, en este navegador. `base`: cómo estaba en el Hub, para avisar si después cambió. Se borra solo a los 30 días.
const CLAVE = 'rotulador:pdv:';
const DIAS = 30;
export interface Borrador { at: number; base: string; entregas: Entrega[] }
export const firma = (d: DatosPdv) => JSON.stringify(d.entregas);
// Lo guardado antes del 28/12/2026 a la tarde tenía el importador en el nombre de los productos («… - Zecat»): se saca al leerlo.
const sinImportador = <T extends { productos: Array<{ nombre: string }> }>(es: T[]): T[] => es.map((e) => ({ ...e, productos: e.productos.map((p) => ({ ...p, nombre: nombreParaImpresor(p.nombre) })) }));
export function leerBorrador(pdv: string): Borrador | null {
  try {
    const b = JSON.parse(localStorage.getItem(CLAVE + pdv) ?? 'null') as Borrador | null;
    if (!b || !Array.isArray(b.entregas) || b.at <= Date.now() - DIAS * 86_400_000) return null;
    return { ...b, base: JSON.stringify(sinImportador(JSON.parse(b.base) as EntregaHub[])), entregas: sinImportador(b.entregas) };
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
