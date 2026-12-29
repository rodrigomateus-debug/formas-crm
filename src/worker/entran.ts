import { nombreParaImpresor } from './articuloCorto';
import { now } from './env';
import { cajaPlana, type EntranAntes } from '../../web/src/porBulto';

// Recordar cuántos entran por bulto (Rodrigo 29/12/2026; docs/DEPOSITO.md). Se guarda lo que la mesa dijo en cada entrega y se
// sugiere en la próxima del mismo producto y la misma caja. Nunca se carga solo: la persona lo toca, y lo puede cambiar.
export type { EntranAntes };
interface Prod { id: string; ids: string[]; nombre: string; cantidad: number | null; entran_antes?: EntranAntes[] }
interface Renglon { cantidad: number; medida: EntranAntes['medida']; detalle: string | null; productos: string[]; por_caja?: number }

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// El mismo producto en otro pedido: por el nombre, sin el importador. Un genérico sin describir no dice qué producto es.
export const claveProducto = (nombre: string) => { const k = plano(nombreParaImpresor(nombre)); return k.length < 4 || /\bgeneric/.test(k) ? null : k; };
const cajaDe = (r: Pick<Renglon, 'medida' | 'detalle'>) => {
  if (r.medida !== 'otra') return r.medida;
  const d = cajaPlana(r.detalle);
  return d ? `otra:${d}` : null;
};
const tareaDe = (p: Prod) => [...p.ids].sort()[0].split(':')[0];

// Vale para recordar si al menos una caja quedó llena y siguió otra: si todo entró en una sola, no dice cuántos más entraban. Y si
// los bultos no cierran con esa cantidad, algo está mal cargado.
const sirve = (p: Prod, r: Renglon) => !!r.por_caja && p.cantidad != null && p.cantidad > r.por_caja && (r.cantidad - 1) * r.por_caja < p.cantidad;

// Lo que dijo la mesa en una tarjeta, entero: lo que se sacó o se corrigió no queda.
export function recordarEntran(db: D1Database, userId: number, productos: Prod[], renglones: Renglon[]) {
  const at = now();
  return productos.flatMap((p) => {
    const k = claveProducto(p.nombre);
    if (!k) return [];
    const tarea = tareaDe(p);
    return [db.prepare('DELETE FROM deposito_entran WHERE producto = ? AND tarea = ?').bind(k, tarea),
      ...renglones.filter((r) => r.productos.length === 1 && r.productos[0] === p.id && sirve(p, r) && cajaDe(r)).map((r) =>
        db.prepare('INSERT OR REPLACE INTO deposito_entran (producto, caja, tarea, por_caja, user_id, at) VALUES (?, ?, ?, ?, ?, ?)').bind(k, cajaDe(r), tarea, r.por_caja!, userId, at))];
  });
}

// De las últimas 5 entregas, el número que más se repite; si empatan, el más nuevo. Así una carga rara no tapa a las demás.
export function elegir(usos: Array<{ por_caja: number; at: string }>) {
  const ultimos = [...usos].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5), veces = new Map<number, number>();
  for (const u of ultimos) veces.set(u.por_caja, (veces.get(u.por_caja) ?? 0) + 1);
  return [...veces].reduce((a, b) => (b[1] > a[1] ? b : a));
}

// A cada producto, lo que entró otras veces en cada caja: primero la caja más usada.
export async function conEntranAntes(db: D1Database, productos: Prod[]) {
  const claves = [...new Set(productos.map((p) => claveProducto(p.nombre)).filter(Boolean))];
  if (!claves.length) return;
  const { results } = await db.prepare('SELECT producto, caja, por_caja, at FROM deposito_entran WHERE producto IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(claves)).all<{ producto: string; caja: string; por_caja: number; at: string }>();
  const por = new Map<string, Map<string, typeof results>>();
  for (const r of results) { const cs = por.get(r.producto) ?? new Map(); cs.set(r.caja, [...(cs.get(r.caja) ?? []), r]); por.set(r.producto, cs); }
  for (const p of productos) {
    const cajas = por.get(claveProducto(p.nombre) ?? '');
    if (cajas) p.entran_antes = [...cajas].sort((a, b) => b[1].length - a[1].length).map(([caja, usos]) => {
      const [por_caja, veces] = elegir(usos), otra = caja.startsWith('otra:');
      return { medida: otra ? 'otra' : caja as EntranAntes['medida'], detalle: otra ? caja.slice(5) : null, por_caja, veces };
    });
  }
}
