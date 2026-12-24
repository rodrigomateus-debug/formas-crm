import { estadoArchivo, type EstadoArchivo } from './bocetoRegla';
import { nombreSinTalle } from './talles';

// Archivos de la conversación ya cargados en un producto (pedido de Rodrigo del 18/12/2026: «cuando una imagen o boceto o
// logo ya está asignado a algún producto, ponerle una marquita de color para que se identifique dentro de la conversación»).
// «Cargar en un producto» (CargarAdjunto.tsx) sube una copia del archivo como boceto o logo del producto, con el mismo nombre
// y los mismos bytes. Un adjunto cuenta como asignado si en el pedido o negocio hay un boceto vigente, o un logo elegido para
// un producto, con el mismo nombre (sin importar mayúsculas ni tildes, como Depósito) y el mismo tamaño. Así vale también para
// lo cargado antes de esta marca, y para el archivo que alguien subió directo al producto y además mandó por la conversación.

export interface Asignacion { como: 'boceto' | 'logo'; producto: string; producto_nombre: string; estado?: EstadoArchivo }
export type AdjuntoBase = { id: number; nombre: string; size: number | null };
export type BocetoBase = { nombre: string; size: number | null; producto: string | null; producto_nombre: string | null; estado: string; cliente?: string | null };
export type LogoElegidoBase = { nombre: string; size: number | null; producto: string };
export type RenglonBase = { code: string | null; name: string | null; grupo_talle?: string | null };

export const normArchivo = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const mismo = (a: AdjuntoBase, b: { nombre: string; size: number | null }) =>
  normArchivo(a.nombre) === normArchivo(b.nombre) && (a.size == null || b.size == null || Number(a.size) === Number(b.size));

// Por adjunto (id), los productos donde está: un renglón por producto y forma (boceto o logo). El boceto aprobado le gana al
// que está para aprobar. Sin producto (un boceto general del pedido) también cuenta: «General».
export function asignacionesDe(adjuntos: AdjuntoBase[], bocetos: BocetoBase[], logos: LogoElegidoBase[], renglones: RenglonBase[] = []) {
  const nombreDe = new Map<string, string>();
  for (const r of renglones) {
    const k = r.code || r.name;
    if (k && r.name && !nombreDe.has(k)) nombreDe.set(k, r.grupo_talle ? nombreSinTalle(r.name) : r.name);
  }
  for (const b of bocetos) if (b.producto && b.producto_nombre) nombreDe.set(b.producto, b.producto_nombre);
  const out: Record<string, Asignacion[]> = {};
  for (const a of adjuntos) {
    const lista: Asignacion[] = [];
    const poner = (x: Asignacion) => {
      const ya = lista.find((y) => y.como === x.como && y.producto === x.producto);
      if (!ya) lista.push(x);
      else if (x.estado === 'aprobado') ya.estado = 'aprobado';
    };
    for (const b of bocetos) {
      if (!mismo(a, b)) continue;
      const producto = b.producto ?? '';
      poner({ como: 'boceto', producto, producto_nombre: b.producto_nombre || nombreDe.get(producto) || producto || 'General',
        estado: estadoArchivo(b) });
    }
    for (const l of logos) if (mismo(a, l)) poner({ como: 'logo', producto: l.producto, producto_nombre: nombreDe.get(l.producto) || l.producto });
    if (lista.length) out[String(a.id)] = lista;
  }
  return out;
}

// Cuántos productos distintos (un archivo puede ser boceto y logo del mismo).
export const productosDistintos = (l: Asignacion[]) => new Set(l.map((x) => x.producto)).size;
